// werkhervattingskas.nl — Railway backend server v3.0
// Met echte URL's, SEO meta-tag injectie, e-mailnotificaties en llms.txt

const express    = require('express');
const { Pool }   = require('pg');
const jwt        = require('jsonwebtoken');
const cors       = require('cors');
const path       = require('path');
const fs         = require('fs');
const https      = require('https');

const app  = express();
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : null;

const ADMIN_PASSWORD    = process.env.ADMIN_PASSWORD    || 'verander-dit';
const JWT_SECRET        = process.env.JWT_SECRET        || 'verander-dit-secret';
// Primary host is the apex domain. www is redirected here; www currently has a
// separate DNS/cert issue outside this repo. Canonicals, hreflang, sitemap and
// robots all use SITE_URL (apex).
const SITE_URL          = (process.env.SITE_URL         || 'https://werkhervattingskas.nl').replace(/\/$/, '').replace('https://www.', 'https://');
const PORT              = process.env.PORT              || 3000;
const FROM_EMAIL        = process.env.FROM_EMAIL        || 'noreply@werkhervattingskas.nl';
const ARTICLES_DIR      = path.join(__dirname, 'content', 'articles');
const leadGuard         = require('./lib/lead-guard');
const spamGuard         = require('./lib/spam-guard');
const airtable          = require('./lib/airtable');
const routeHtml         = require('./lib/route-html');
const blogImages        = require('./lib/blog-images');
const securityHeaders   = require('./lib/security-headers');
const MAIL_FAIL_MSG     = 'Uw aanvraag is niet aangekomen. Mail ons direct op info@matchvermogen.nl of bel 085-0870307.';
const LEAD_STORE_GONE   = 'Leads en contractaanvragen worden niet lokaal opgeslagen. Nieuwe inzendingen gaan direct per e-mail naar info@matchvermogen.nl.';
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

app.disable('x-powered-by');
app.use(securityHeaders.securityHeaders);
app.use(cors());
app.use(express.json({ limit: '10mb' }));
// Railway / GSC send Host or X-Forwarded-Host; needed to see www behind the proxy.
app.set('trust proxy', 1);

function requestHost(req) {
  const raw = String(req.get('x-forwarded-host') || req.get('host') || req.hostname || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return raw.replace(/:\d+$/, '');
}

// Host www → 301 apex (https://werkhervattingskas.nl + path).
// GSC's 11× 404s are all www — DNS/TLS on www is still required outside this repo.
// This 301 only fires after a request reaches the app; it does not paper over a broken www cert.
app.use((req, res, next) => {
  const host = requestHost(req);
  if (host === 'www.werkhervattingskas.nl' || host.startsWith('www.')) {
    return res.redirect(301, SITE_URL + (req.originalUrl || '/'));
  }
  next();
});

// Collapse trailing slashes so /over-ons/ and /over-ons share one URL.
// /diensten/ is the services index itself: serve 200 (canonical remains /diensten).
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path.length > 1 && req.path.endsWith('/')) {
    if (req.path === '/diensten/') return next();
    const rest = req.url.slice(req.path.length);
    return res.redirect(301, req.path.slice(0, -1) + rest);
  }
  next();
});

// ================================================================
// E-MAIL VIA RESEND API
// Ontvanger is altijd info@matchvermogen.nl, tenzij NOTIFICATION_EMAIL
// expliciet is gezet. Lege waarde valt terug op het vaste adres.
// ================================================================
function notificationEmail() {
  const configured = String(process.env.NOTIFICATION_EMAIL || '').trim();
  return configured || 'info@matchvermogen.nl';
}

function resendApiKey() {
  return process.env.RESEND_API_KEY || '';
}

function emailReady() {
  return !!resendApiKey();
}

console.log(emailReady() ? 'E-mail geconfigureerd via Resend' : 'E-mail niet geconfigureerd. Stel RESEND_API_KEY in als Railway-variabele.');

function htmlEsc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sendResendEmail(to, subject, html, attachments) {
  return new Promise(function(resolve, reject) {
    const key = resendApiKey();
    if (!key) {
      const err = new Error('mail_niet_geconfigureerd');
      err.code = 'mail_niet_geconfigureerd';
      reject(err);
      return;
    }
    const payload = {
      from: `werkhervattingskas.nl <${FROM_EMAIL}>`,
      to: [to],
      subject: subject,
      html: html
    };
    if (attachments && attachments.length) payload.attachments = attachments;
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, function(res) {
      let data = '';
      res.on('data', function(chunk){ data += chunk; });
      res.on('end', function(){
        if(res.statusCode >= 200 && res.statusCode < 300) resolve(data);
        else {
          const err = new Error('resend_status_' + res.statusCode);
          err.code = 'resend_status';
          reject(err);
        }
      });
    });
    req.on('error', function() {
      const err = new Error('resend_netwerk');
      err.code = 'resend_netwerk';
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

function leadAttachment(body) {
  const src = body && typeof body === 'object' ? body : {};
  const rawName = String(src.attachmentFilename || src.filename || '').replace(/[/\\]/g, '').trim();
  const content = String(src.attachmentContent || '').replace(/\s+/g, '');
  if (!rawName || !content) return null;
  if (!/\.(pdf|png|jpe?g|webp)$/i.test(rawName)) return null;
  if (!/^[A-Za-z0-9+/]+=*$/.test(content)) return null;
  let bytes = 0;
  try { bytes = Buffer.from(content, 'base64').length; }
  catch (e) { return null; }
  if (!bytes || bytes > MAX_ATTACHMENT_BYTES) return null;
  const contentType = airtable.inferContentType(
    rawName,
    src.attachmentContentType || src.contentType || src.attachmentType
  );
  return { filename: rawName.slice(0, 120), content: content, contentType: contentType };
}

async function sendLeadEmail(lead, attachment) {
  const bronLabels = {
    'calculator':            'WHK-calculator op de homepage',
    'terugbel-modal':        'Terugbelformulier (modal)',
    'footer-form':           'Terugbelformulier (footer)',
    'lead-magnet-checklist': 'Gratis WHK-checklist download',
    'quiz':                  'WHK-risicoscan quiz',
    'terugbel-checklist':    'Terugbelverzoek via checklist',
    'chat':                  'Chatwidget',
    'chat-bericht':          'Contactgegevens in de chat',
    'vergelijkingstool':     'Vergelijkingstool interventies',
    'whk-advies-generator':  'WHK-adviesgenerator',
    'beschikking-upload':    'Upload WHK-beschikking',
    'newsletter':            'Nieuwsbriefaanmelding',
  };
  const bron = bronLabels[lead.source] || lead.source || 'Onbekend';
  const tijdstip = new Date(lead.createdAt).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' });
  const to = notificationEmail();

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;">
      <div style="background:#A23E2C;color:white;padding:20px 24px;border-radius:8px 8px 0 0;">
        <h2 style="margin:0;font-size:1.1rem;">Nieuwe lead via werkhervattingskas.nl</h2>
      </div>
      <div style="background:#f7f3ea;padding:20px 24px;border:1px solid #D7CBB0;border-top:none;border-radius:0 0 8px 8px;">
        <table style="width:100%;border-collapse:collapse;font-size:0.9rem;">
          <tr><td style="padding:8px 0;color:#666;width:120px;"><strong>Naam</strong></td><td style="padding:8px 0;">${htmlEsc(lead.name || '')}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>Telefoon</strong></td><td style="padding:8px 0;">${htmlEsc(lead.phone || '')}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>E-mail</strong></td><td style="padding:8px 0;">${htmlEsc(lead.email || '')}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>Bericht</strong></td><td style="padding:8px 0;">${htmlEsc(lead.message || lead.summary || '')}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>Pagina</strong></td><td style="padding:8px 0;">${htmlEsc(lead.page || '')}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>Formulier</strong></td><td style="padding:8px 0;">${htmlEsc(bron)}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>Tijdstip</strong></td><td style="padding:8px 0;">${htmlEsc(tijdstip)}</td></tr>
          <tr><td style="padding:8px 0;color:#666;"><strong>Bijlage</strong></td><td style="padding:8px 0;">${htmlEsc(attachment ? attachment.filename : 'geen')}</td></tr>
        </table>
        <div style="margin-top:16px;padding:12px 16px;background:white;border-radius:6px;border-left:4px solid #A23E2C;">
          <p style="margin:0 0 8px;font-size:0.86rem;color:#666;">Deze inzending is niet lokaal opgeslagen. Beantwoord de lead vanuit deze mailbox.</p>
          <p style="margin:0;font-size:0.86rem;color:#666;">Bellen: <a href="tel:+31850870307" style="color:#A23E2C;">085-0870307</a>. WhatsApp alleen via <a href="https://wa.me/31650213593" style="color:#A23E2C;">https://wa.me/31650213593</a>.</p>
        </div>
      </div>
    </div>`;

  await sendResendEmail(
    to,
    'Nieuwe lead via ' + bron,
    html,
    attachment ? [attachment] : null
  );
  console.log('[lead] doorgestuurd naar ' + to);
}

// ================================================================
// AUTH
// ================================================================
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Niet geautoriseerd' });
  try { jwt.verify(token, JWT_SECRET); next(); }
  catch (e) { res.status(401).json({ error: 'Token verlopen' }); }
}
function requesterIsAdmin(req) {
  const token = ((req && req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  try { jwt.verify(token, JWT_SECRET); return true; }
  catch (e) { return false; }
}
app.post('/api/auth/login', (req, res) => {
  if ((req.body || {}).password !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Onjuist wachtwoord' });
  res.json({ token: jwt.sign({ admin: true }, JWT_SECRET, { expiresIn: '8h' }), ok: true });
});
app.post('/api/auth/verify', (req, res) => {
  try { jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), JWT_SECRET); res.json({ ok: true }); }
  catch (e) { res.status(401).json({ ok: false }); }
});

// ================================================================
// KV-DATABASE
// ================================================================
async function kvGet(key) {
  if (!pool) return null;
  try {
    const r = await pool.query('SELECT value FROM kv_store WHERE key=$1', [key]);
    return r.rows[0] ? r.rows[0].value : null;
  } catch (e) {
    console.error('kvGet', key, e.message);
    return null;
  }
}
async function kvSet(key, value) {
  if (!pool) throw new Error('Database niet geconfigureerd');
  const v = typeof value === 'string' ? value : JSON.stringify(value);
  await pool.query(
    'INSERT INTO kv_store(key,value,updated_at) VALUES($1,$2,NOW()) ON CONFLICT(key) DO UPDATE SET value=$2,updated_at=NOW()',
    [key, v]
  );
}
function defaultFor(key) {
  return ['posts','categories','activity_log'].includes(key) ? [] : {};
}

// Publieke instellingen. Het meet-ID en de Calendly-link mogen in de HTML.
// De webhook-URL blijft server-side en komt nooit in de pagina.
function unwrapSetting(raw) {
  if (raw == null) return '';
  let s = typeof raw === 'string' ? raw.trim() : '';
  if (!s && typeof raw === 'object') {
    if (typeof raw.value === 'string') s = raw.value.trim();
    else s = JSON.stringify(raw);
  }
  for (let i = 0; i < 2; i++) {
    if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
      try { s = String(JSON.parse(s)).trim(); }
      catch (e) { s = s.slice(1, -1).trim(); }
    }
  }
  return s;
}
function normalizeGa4Id(raw) {
  const s = unwrapSetting(raw).replace(/\s+/g, '');
  return /^G-[A-Za-z0-9]+$/.test(s) ? s : '';
}
function normalizeHttpUrl(raw) {
  const s = unwrapSetting(raw);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.toString();
  } catch (e) {
    return '';
  }
}
async function publicSurface() {
  let ga4Setting = '';
  let calendlySetting = '';
  let webhookSetting = '';
  try {
    ga4Setting = normalizeGa4Id(await kvGet('settings_ga4id'));
    calendlySetting = normalizeHttpUrl(await kvGet('settings_calendly_url'));
    webhookSetting = normalizeHttpUrl(await kvGet('settings_webhook_url'));
  } catch (e) {
    ga4Setting = '';
    calendlySetting = '';
    webhookSetting = '';
  }
  const ga4Env = normalizeGa4Id(process.env.GA4_MEASUREMENT_ID || process.env.GA4_ID || '');
  const calendlyEnv = normalizeHttpUrl(process.env.CALENDLY_URL || '');
  const webhookEnv = normalizeHttpUrl(process.env.LEAD_WEBHOOK_URL || '');
  return {
    ga4Id: ga4Setting || ga4Env,
    calendlyUrl: calendlySetting || calendlyEnv,
    webhookUrl: webhookSetting || webhookEnv
  };
}
function calendlyAnchor(url, style) {
  return '<a class="btn btn-ghost btn-sm calendly-btn" href="' + esc(url) + '" target="_blank" rel="noopener" style="' + style + '">Afspraak inplannen</a>';
}
function injectCalendly(html, url) {
  if (!url) return html;
  const beside = calendlyAnchor(url, 'margin-left:8px');
  function afterButton(source, re) {
    return source.replace(re, function (btn, offset) {
      const tail = source.slice(offset + btn.length, offset + btn.length + 120);
      if (tail.indexOf('calendly-btn') !== -1) return btn;
      return btn + beside;
    });
  }
  let out = afterButton(html, /<button\b[^>]*\bdata-cta="terugbel"[^>]*>[\s\S]*?<\/button>/gi);
  out = afterButton(out, /<button\b[^>]*\bid="open-terugbel"[^>]*>[\s\S]*?<\/button>/i);
  out = afterButton(out, /<button\b[^>]*\bid="scb-terugbel"[^>]*>[\s\S]*?<\/button>/i);
  if (out.indexOf('id="footer-calendly"') === -1) {
    out = out.replace(
      '<form class="mini-form" id="terugbel-form">',
      '<p id="footer-calendly" style="margin:0 0 12px;">' + calendlyAnchor(url, 'color:#C9C3B4;font-size:0.86rem;') + '</p>\n        <form class="mini-form" id="terugbel-form">'
    );
  }
  if (out.indexOf('id="modal-calendly"') === -1) {
    out = out.replace(
      '<h3>Bel mij terug</h3>',
      '<h3>Bel mij terug</h3>\n      <p id="modal-calendly" style="margin:0 0 14px;">' + calendlyAnchor(url, '') + '</p>'
    );
  }
  return out;
}
function injectPublicSurface(html, pub) {
  if (!html || !pub) return html;
  const ga4 = pub.ga4Id || '';
  const calendly = pub.calendlyUrl || '';
  // Alleen het meet-ID en de afspraaklink. Geen webhook, geen andere admin-instellingen.
  const boot = '<script id="whk-public-config">window.WHK_PUBLIC=' + JSON.stringify({ ga4Id: ga4, calendlyUrl: calendly }) + ';</script>';
  let out = html;
  if (ga4 && out.indexOf('id="ga4-script"') === -1) {
    const tag = [
      '<script async src="https://www.googletagmanager.com/gtag/js?id=' + ga4 + '" id="ga4-script"></script>',
      '<script id="ga4-config">',
      'window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}',
      'gtag("js", new Date());',
      'gtag("config", ' + JSON.stringify(ga4) + ', {anonymize_ip:true});',
      '</script>'
    ].join('\n');
    if (out.indexOf('</head>') !== -1) out = out.replace('</head>', tag + '\n</head>');
    else out = tag + '\n' + out;
  }
  if (out.indexOf('id="whk-public-config"') === -1) {
    if (out.indexOf('</head>') !== -1) out = out.replace('</head>', boot + '\n</head>');
    else out = boot + '\n' + out;
  }
  if (calendly) out = injectCalendly(out, calendly);
  return out;
}
function injectFormGuard(html) {
  return spamGuard.stampHtml(html, spamGuard.issue());
}
function silentLeadOk() {
  return { ok: true, id: 'lead_' + Date.now(), status: 'new', notified: true };
}

// ================================================================
// FILE-BASED ARTICLES — content/articles/*.md (frontmatter + markdown)
// Additive to the existing SEED_POSTS (in HTML) and admin CMS (/api/posts).
// On slug conflict, database/CMS posts win.
// ================================================================
// Eén doelpagina voor "Whk-premies 2027". De oude URL's redirecten 301
// en blijven uit de sitemap, llms.txt en de postlijst.
const PREMIE_2027_TARGET = '/blog/sectorale-whk-premie-2027';
const PREMIE_2027_REDIRECTS = {
  'whk-premies-2027-wga-en-zw': PREMIE_2027_TARGET,
  'whk-premie-verwachtingen-2027': PREMIE_2027_TARGET
};
function isRetiredPremieSlug(slug) {
  return Object.prototype.hasOwnProperty.call(PREMIE_2027_REDIRECTS, slug);
}
// Dubbele pro-forma-URL. De canonieke pagina is het week 53-artikel.
const PRO_FORMA_CANONICAL = '/blog/pro-forma-bezwaar-whk-beschikking';
const PRO_FORMA_REDIRECTS = {
  'pro-forma-bezwaar-wia-whk': PRO_FORMA_CANONICAL
};
function inlineMd(s) {
  return String(s || '')
    .replace(/\[([^\]]+)\]\((https?:[^)]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
function tableCells(line) {
  return String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function(cell) {
    return cell.trim();
  });
}
function isTableBlock(b) {
  const lines = b.split('\n').filter(function(line) { return line.trim(); });
  if (lines.length < 2) return false;
  return lines.every(function(line) { return /^\|.*\|$/.test(line.trim()); });
}
function isOlBlock(b) {
  const lines = b.split('\n').filter(function(line) { return line.trim(); });
  if (!lines.length) return false;
  return lines.every(function(line) { return /^\d+\.\s+/.test(line.trim()); });
}
function tableToHtml(b) {
  const rows = b.split('\n').filter(function(line) { return line.trim(); }).map(tableCells);
  let body = rows;
  let header = null;
  if (rows.length >= 2 && rows[1].every(function(cell) { return /^:?-+:?$/.test(cell); })) {
    header = rows[0];
    body = rows.slice(2);
  }
  let html = '<table>';
  if (header) {
    html += '<thead><tr>' + header.map(function(cell) {
      return '<th>' + inlineMd(cell) + '</th>';
    }).join('') + '</tr></thead>';
  }
  html += '<tbody>' + body.map(function(row) {
    return '<tr>' + row.map(function(cell) {
      return '<td>' + inlineMd(cell) + '</td>';
    }).join('') + '</tr>';
  }).join('') + '</tbody></table>';
  return html;
}
function mdToHtml(md) {
  return String(md || '').split(/\n{2,}/).map(function(block) {
    const b = block.trim();
    if (!b) return '';
    if (b.startsWith('### ')) return '<h3>' + inlineMd(b.slice(4)) + '</h3>';
    if (b.startsWith('## ')) return '<h2>' + inlineMd(b.slice(3)) + '</h2>';
    if (b.startsWith('# ')) return '<h2>' + inlineMd(b.slice(2)) + '</h2>';
    if (b.startsWith('<table') || b.startsWith('<div class="blog-table-wrap">')) return b;
    if (isTableBlock(b)) return tableToHtml(b);
    if (isOlBlock(b)) {
      const items = b.split('\n').filter(function(line) { return line.trim(); }).map(function(line) {
        return '<li>' + inlineMd(line.trim().replace(/^\d+\.\s+/, '')) + '</li>';
      }).join('');
      return '<ol>' + items + '</ol>';
    }
    if (/^[-*] /.test(b)) {
      const items = b.split('\n').map(function(line) {
        return '<li>' + inlineMd(line.replace(/^[-*] /, '')) + '</li>';
      }).join('');
      return '<ul>' + items + '</ul>';
    }
    return '<p>' + inlineMd(b).replace(/\n/g, '<br>') + '</p>';
  }).join('\n');
}
function parseFrontmatter(raw) {
  const m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  const meta = {};
  m[1].split(/\r?\n/).forEach(function(line) {
    const i = line.indexOf(':');
    if (i === -1) return;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    meta[k] = v;
  });
  return { meta: meta, body: m[2].trim() };
}
function loadMarkdownArticles() {
  const posts = [];
  if (!fs.existsSync(ARTICLES_DIR)) return posts;
  fs.readdirSync(ARTICLES_DIR).forEach(function(file) {
    if (!file.endsWith('.md') || file.toLowerCase() === 'readme.md') return;
    const parsed = parseFrontmatter(fs.readFileSync(path.join(ARTICLES_DIR, file), 'utf8'));
    if (!parsed || !parsed.meta.title) return;
    const slug = parsed.meta.slug || file.replace(/\.md$/, '');
    if (isRetiredPremieSlug(slug)) return;
    posts.push(blogImages.decoratePost({
      slug: slug,
      title: parsed.meta.title,
      metaDescription: parsed.meta.description || parsed.meta.title,
      tags: parsed.meta.tags ? parsed.meta.tags.split(',').map(function(t){ return t.trim(); }).filter(Boolean) : [],
      publishedAt: parsed.meta.publishedAt || parsed.meta.date || new Date().toISOString(),
      updatedAt: parsed.meta.updatedAt || undefined,
      archived: parsed.meta.archived === 'true',
      source: 'markdown',
      image: parsed.meta.image || '',
      imageAlt: parsed.meta.imageAlt || '',
      bodyHtml: mdToHtml(parsed.body)
    }));
  });
  return posts;
}
function mergePostSources(dbPosts) {
  const bySlug = new Map();
  loadMarkdownArticles().forEach(function(p) { if (p.slug && !isRetiredPremieSlug(p.slug)) bySlug.set(p.slug, p); });
  (Array.isArray(dbPosts) ? dbPosts : []).forEach(function(p) { if (p && p.slug && !isRetiredPremieSlug(p.slug)) bySlug.set(p.slug, p); });
  return Array.from(bySlug.values());
}
function seedChunk(html) {
  if (!html) return '';
  const start = html.indexOf('var SEED_POSTS = [');
  if (start === -1) return '';
  const end = html.indexOf('var posts =', start);
  return html.slice(start, end === -1 ? start + 800000 : end);
}
function seedHead(html, slug) {
  const chunk = seedChunk(html);
  if (!chunk || !slug) return '';
  const start = chunk.indexOf("slug: '" + slug + "'");
  if (start === -1) return '';
  const slice = chunk.slice(start, start + 1800);
  const cut = slice.indexOf('bodyHtml:');
  return cut === -1 ? slice : slice.slice(0, cut);
}
function seedDateField(head, field) {
  if (!head) return '';
  const m = head.match(new RegExp(field + ":\\s*'([^']*)'"));
  return m ? m[1] : '';
}
// Zelfde regel als de markdown-artikelen in de sitemap: lege datum telt als live,
// een datum na nu niet.
function isPublicPostDate(publishedAt, now) {
  if (!publishedAt) return true;
  const t = new Date(publishedAt);
  if (Number.isNaN(t.getTime())) return false;
  return t <= now;
}
function seedBlogLastmod(html, slug) {
  const head = seedHead(html, slug);
  if (!head) return undefined;
  const now = new Date();
  const published = seedDateField(head, 'publishedAt');
  if (!isPublicPostDate(published, now)) return undefined;
  const stamp = seedDateField(head, 'updatedAt') || published;
  const m = String(stamp).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}
function extractSeedBlogSlugs(html) {
  const slugs = [];
  const chunk = seedChunk(html);
  if (!chunk) return slugs;
  const now = new Date();
  const re = /^\s+slug:\s*'([a-z0-9-]+)'/gm;
  let m;
  while ((m = re.exec(chunk))) {
    const slug = m[1];
    const head = seedHead(html, slug);
    if (!isPublicPostDate(seedDateField(head, 'publishedAt'), now)) continue;
    slugs.push(slug);
  }
  return slugs;
}
function stripUnpublishedBlogLinks(text) {
  const html = getHtml() || '';
  const now = new Date();
  const markdownBySlug = new Map();
  loadMarkdownArticles().forEach(function (p) { if (p && p.slug) markdownBySlug.set(p.slug, p); });
  return String(text || '').split('\n').filter(function (line) {
    const m = line.match(/\/blog\/([a-z0-9-]+)/);
    if (!m) return true;
    const slug = m[1];
    const md = markdownBySlug.get(slug);
    if (md) return !md.archived && isPublicPostDate(md.publishedAt, now);
    const head = seedHead(html, slug);
    if (!head) return true;
    return isPublicPostDate(seedDateField(head, 'publishedAt'), now);
  }).join('\n');
}
function findSeedPostMeta(html, slug) {
  if (!html || !slug) return null;
  const start = html.indexOf("slug: '" + slug + "'");
  if (start === -1) return null;
  const chunk = html.slice(start, start + 2500);
  const title = chunk.match(/title:\s*'((?:\\'|[^'])*)'/);
  const desc = chunk.match(/metaDescription:\s*'((?:\\'|[^'])*)'/);
  if (!title) return null;
  return {
    title: title[1].replace(/\\'/g, "'") + ' | Werkhervattingskas.nl',
    desc: desc ? desc[1].replace(/\\'/g, "'") : title[1]
  };
}

// ================================================================
// LEAD NOTIFICATIE: naam + geldig e-mailadres of telefoonnummer.
// Geen lokale opslag. Echte inzendingen gaan direct per mail.
// Test en spam worden niet gemaild en ook niet bewaard.
// ================================================================
function leadBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}
function mailFailure(code) {
  console.error('[lead] mail mislukt: ' + (code || 'onbekend'));
  return { http: 503, body: { ok: false, error: MAIL_FAIL_MSG } };
}
async function persistLead(body) {
  const classified = leadGuard.classify(body || {});
  if (!classified.ok) {
    return { http: 400, body: { error: classified.error, reason: classified.reason } };
  }
  if (!classified.notify) {
    console.log('[lead] stil afgehandeld zonder mail');
    return { http: 200, body: { ok: true, status: classified.status, notified: false } };
  }
  const n = classified.lead;
  const lead = {
    name:    n.name,
    phone:   n.phone,
    email:   n.email,
    source:  n.source || 'onbekend',
    message: n.message,
    page:    n.page,
    createdAt: new Date().toISOString(),
    status: classified.status
  };
  const attachment = leadAttachment(body);

  try {
    await sendLeadEmail(lead, attachment);
  } catch (e) {
    return mailFailure(e && e.code ? e.code : 'mail');
  }

  await airtable.writeAfterMail(lead, attachment);

  const surface = await publicSurface();
  const webhookUrl = surface.webhookUrl;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'new_lead', lead: lead })
    }).catch(function () {
      console.error('[lead] webhook mislukt');
    });
  }

  return { http: 200, body: { ok: true, status: lead.status, notified: true } };
}
async function handleLeadPost(req, res) {
  try {
    const body = leadBody(req.body);
    // Contact vóór mail en vóór het stille spam-antwoord.
    // Een lege of onvolledige body is 400. Honeypot, tijdstempel en
    // rate limit blijven daarna gelden voor een volledige aanvraag.
    const classified = leadGuard.classify(body);
    if (!classified.ok) {
      return res.status(400).json({ error: classified.error });
    }
    const verdict = spamGuard.evaluate({ body: body, ip: spamGuard.clientIp(req) });
    if (verdict.spam) return res.status(200).json(silentLeadOk());
    const out = await persistLead(body);
    res.status(out.http).json(out.body);
  } catch (e) {
    console.error('[lead] verwerken mislukt');
    res.status(500).json({ ok: false, error: MAIL_FAIL_MSG });
  }
}
async function handleNewsletterPost(req, res) {
  try {
    const body = req.body || {};
    const verdict = spamGuard.evaluate({ body: body, ip: spamGuard.clientIp(req) });
    if (verdict.spam) return res.status(200).json({ ok: true });
    const email = String(body.email || '').trim();
    if (!email || !leadGuard.isValidEmail(email)) {
      return res.status(400).json({ error: 'E-mailadres is verplicht.' });
    }
    const newsletterLead = {
      name: '',
      phone: '',
      email: email,
      source: 'newsletter',
      message: 'Aanmelding voor de nieuwsbrief.',
      page: String(body.page || '').trim(),
      createdAt: new Date().toISOString()
    };
    try {
      await sendLeadEmail(Object.assign({}, newsletterLead, { name: 'Nieuwsbriefaanmelding' }), null);
    } catch (e) {
      const fail = mailFailure(e && e.code ? e.code : 'mail');
      return res.status(fail.http).json(fail.body);
    }
    await airtable.writeAfterMail(newsletterLead, null);
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error('[nieuwsbrief] verwerken mislukt');
    res.status(500).json({ ok: false, error: MAIL_FAIL_MSG });
  }
}
function refuseLeadStore(req, res) {
  res.status(410).json({ ok: false, stored: false, error: LEAD_STORE_GONE });
}
app.post('/api/lead/notify', handleLeadPost);
app.post('/api/leads', handleLeadPost);
app.post('/api/newsletter', handleNewsletterPost);
app.get('/api/leads', auth, function (req, res) { res.json([]); });
app.get('/api/newsletter', auth, function (req, res) { res.json([]); });
app.put('/api/leads', auth, refuseLeadStore);
app.put('/api/newsletter', auth, refuseLeadStore);

const chatApi = require('./lib/chat-api');
const whkAdvies = require('./lib/whk-advies');
chatApi.mount(app, { persistLead: persistLead });

app.get('/lib/lead-guard.js', (req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(__dirname, 'lib', 'lead-guard.js'));
});

app.get('/lib/vergelijkingstool.js', (req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.sendFile(path.join(__dirname, 'lib', 'vergelijkingstool.js'));
});

// ================================================================
// GENERIEKE API ENDPOINTS
// ================================================================
const ENDPOINTS = [
  ['/api/posts','posts',true],['/api/categories','categories',true],
  ['/api/analytics/summary','analytics_summary',false],
  ['/api/analytics/calc_log','analytics_calc_log',false],
  ['/api/analytics/ab_cta','analytics_ab_cta',false],
  ['/api/settings/calc_config','settings_calc_config',false],
  ['/api/settings/ga4id','settings_ga4id',false],
  ['/api/settings/webhook_url','settings_webhook_url',false],
  ['/api/settings/ab_cta','settings_ab_cta',false],
  ['/api/settings/newsletter_api','settings_newsletter_api',false],
  ['/api/settings/calendly_url','settings_calendly_url',false],
  ['/api/log','activity_log',false],
  ['/api/settings/siteteksten','settings_siteteksten',true],
  ['/api/settings/page_content','settings_page_content',true],
  ['/api/settings/faq_items','settings_faq_items',true],
];

ENDPOINTS.forEach(([p, key, open]) => {
  const mw = open ? [] : [auth];
  app.get(p, ...mw, async (req, res) => {
    try {
      const v = await kvGet(key);
      let data;
      if (v === null) data = defaultFor(key);
      else { try { data = JSON.parse(v); } catch (e) { return res.send(v); } }
      if (key === 'posts') {
        data = mergePostSources(data);
        if (!requesterIsAdmin(req)) {
          const now = new Date();
          data = data.filter(function (p) { return p && isPublicPostDate(p.publishedAt, now); });
        }
      }
      res.json(data);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.put(p, auth, async (req, res) => {
    try { await kvSet(key, req.body); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });
});

// ================================================================
// META-TAGS PER URL
// ================================================================
const URL_META = {
  '/':                              { title: 'WHK-beschikking laten controleren (2026) | Werkhervattingskas.nl', desc: 'Klopt uw WHK-beschikking? Laat hem gratis controleren door een erkend arbeidsdeskundige en bekijk of bezwaar loont. Resultaat binnen 5 werkdagen.' },
  '/over-ons':                      { title: 'Over Matchvermogen | Werkhervattingskas.nl', desc: 'Matchvermogen is gespecialiseerd in WHK-optimalisatie, arbeidsdeskundig onderzoek en re-integratiediensten.' },
  '/aanpak':                        { title: 'Onze aanpak | Werkhervattingskas.nl', desc: 'Zo werken wij: van vrijblijvende check tot bezwaarprocedure. Geen kosten tenzij wij besparing realiseren.' },
  '/faq':                           { title: 'Wat is de Werkhervattingskas (WHK)? Premie, WIA en bezwaar [2026]', desc: 'Wat is de Werkhervattingskas, hoe werkt de WHK-premie in 2026 en wanneer loont bezwaar? Antwoorden voor werkgevers, plus de WIA-calculator en beschikking-uitleg.' },
  '/blog':                          { title: 'WHK-kennisbank voor HR en Finance | Werkhervattingskas.nl', desc: 'Actuele artikelen over WHK-premies, re-integratie, no-riskpolissen en loonkostenvoordeel.' },
  '/tools':                         { title: 'Gratis WHK-tools: WIA-calculator, premies en beschikking', desc: 'Bereken een WIA-uitkering, bekijk de WGA-premie 2022-2026 en lees uw WHK-beschikking. Gratis tools voor werkgevers, zonder account.' },
  '/tarieven':                      { title: 'Tarieven | Werkhervattingskas.nl', desc: 'Transparante tarieven voor WHK-controle en arbeidsdeskundig onderzoek. De eerste check is gratis.' },
  '/sectoren':                      { title: 'WHK-premie per sector: wat betaalt uw branche gemiddeld? [2026]', desc: 'Zie hoe uw WHK-premie zich verhoudt tot het sectorgemiddelde. Zorg, bouw, transport, onderwijs — per sector uitgelegd inclusief typische fouten in de beschikking.' },
  '/casestudies':                   { title: 'Praktijkcasussen WHK-besparing | Werkhervattingskas.nl', desc: 'Vijf geanonimiseerde casussen: van €9.800 tot €137.000 besparing per jaar.' },
  '/beschikking-uitleg':           { title: 'WHK-beschikking lezen (2026): loonsom, premie en toerekening', desc: 'Lees de WHK-beschikking stap voor stap: dagtekening, loonsom, WGA-premie en de bijlage met personen. Bezwaartermijn is 6 weken. Laat hem gratis controleren.' },
  '/vergelijking':                  { title: 'Matchvermogen vs. controller vs. arbodienst', desc: 'Eerlijke vergelijking: wie controleert uw WHK-beschikking het beste?' },
  '/privacy':                       { title: 'Privacyverklaring | Werkhervattingskas.nl', desc: 'Hoe werkhervattingskas.nl omgaat met uw persoonsgegevens. Formulierinzendingen gaan per e-mail naar Matchvermogen en worden niet lokaal opgeslagen.' },
  '/quiz':                          { title: 'WHK-risicoscan | Werkhervattingskas.nl', desc: 'Doe de korte scan en ontdek in 2 minuten uw WHK-besparingspotentieel.' },
  '/besparingen':                   { title: 'Alle besparingsmogelijkheden | Werkhervattingskas.nl', desc: 'Compleet overzicht van alle WHK-besparingsroutes.' },
  '/lexicon':                       { title: 'WHK-lexicon | Werkhervattingskas.nl', desc: 'Begrippenlijst: WGA, IVA, no-riskpolis, LKV, loonsanctie uitgelegd in gewone taal.' },
  '/tools/poortwachter':           { title: 'Poortwachter-tijdlijnchecker 2026 | Werkhervattingskas.nl', desc: 'Vul de eerste ziektedag in en zie direct alle Wet poortwachter-deadlines, aanbevolen interventiemomenten en de relatie met uw WHK-premie.' },
  '/tools/wia-calculator':         { title: 'WIA-uitkering berekenen 2026: gratis WGA- en IVA-calculator', desc: 'Zie hoe hoog een WIA-, WGA- of IVA-uitkering uitvalt en wat dat doet met de WHK-premie. Gebruik de gratis calculator 2026.' },
  '/tools/subsidie-scan':          { title: 'Subsidie-scan LKV, LIV en WKB | Werkhervattingskas.nl', desc: 'Bereken in 3 stappen of u loonkostenvoordeel (max €6.000/jaar), lage-inkomensvoordeel of werkbonus kunt claimen. Direct resultaat, gratis tool.' },
  '/tools/jaarkalender':           { title: 'WHK Jaarkalender 2026: alle deadlines op een rij | Werkhervattingskas.nl', desc: 'Alle WHK-deadlines per maand: bezwaartermijn beschikking (6 weken!), LKV-aanvraag, WIA-aanvraag en poortwachter-verplichtingen. Nooit meer een termijn missen.' },
  '/tools/premiehistorie':         { title: 'WGA-premie 2022-2026: historisch overzicht en loonsomgrenzen', desc: 'Gemiddelde gedifferentieerde WGA-premie van 2022 tot 2026, met minimum, maximum en loonsomgrenzen. In 2026 is het gemiddelde 0,96%. Vergelijk uw WHK-beschikking.' },
  '/voor/tussenpersoon':           { title: 'WHK-expertise voor tussenpersonen & assurantieadviseurs | Werkhervattingskas.nl', desc: 'Als assurantietussenpersoon of adviseur biedt u uw klanten meer waarde met WHK-expertise. Doorverwijzingsmodel beschikbaar.' },
  '/sectoren/bouw':                { title: 'WHK-beschikking bouwsector: structureel te hoog door hoog verzuim | Werkhervattingskas.nl', desc: 'Bouwbedrijven betalen structureel te veel WHK-premie door hoog verzuim, gemist letselschaderegres en foutieve sectorindeling. Wij controleren gratis.' },
  '/sectoren/zorg':                { title: 'WHK-optimalisatie voor zorginstellingen | Werkhervattingskas.nl', desc: 'Zorginstellingen betalen vaak te veel WHK-premie door hoog verzuim en gemiste no-riskregistraties. Bezwaar- en herbeoordelingsprocedures zijn onze specialiteit.' },
  '/tools/interventie-check':      { title: 'Interventietarief checker: betaalt u te veel? | Werkhervattingskas.nl', desc: 'Vergelijk uw tarieven voor arbeidsdeskundig onderzoek, tweede spoor en coaching met de marktnorm. Direct resultaat. Fors boven de norm? Overweeg een besparingsonderzoek.' },
  '/tools/vergelijken-interventies': { title: 'Interventies vergelijken: kosten, kwaliteit en Whk | Werkhervattingskas.nl', desc: 'Vergelijk openbare tarieven van interventies bij verzuim, met bron en peildatum. Zie wat de keuze betekent voor WGA-instroom en de Whk-premie.' },
  '/tools/preventie-calculator':   { title: 'Preventieve besparingscalculator WHK | Werkhervattingskas.nl', desc: 'Bereken indicatief hoeveel WGA-instroom en WHK-premie u bespaart door eerder in te grijpen bij langdurig verzuim. Gebaseerd op actuele uitkeringsduur en dagloongemiddelden.' },
  '/voor/hr-manager':              { title: 'WHK voor HR-managers & HR-adviseurs | Werkhervattingskas.nl', desc: 'U regelt het verzuim. Wij regelen de financiële kant: WHK-check en no-riskpolissen.' },
  '/voor/controller':              { title: 'WHK-optimalisatie voor controllers & Finance | Werkhervattingskas.nl', desc: 'Verlaag de WHK-loonkostenpost structureel. Gratis check van de beschikking.' },
  '/voor/casemanager':             { title: 'WHK en re-integratie voor casemanagers | Werkhervattingskas.nl', desc: 'Wij zijn uw verlengstuk: AD-onderzoek, tweede spoor en WGA-herbeoordeling.' },
  '/voor/directeur':               { title: 'WHK-besparing voor directeuren en eigenaren | Werkhervattingskas.nl', desc: 'U betaalt de WHK-premie en hoeft hem niet zelf te controleren. Laat de beschikking gratis controleren door een erkend arbeidsdeskundige.' },
  '/diensten':                     { title: 'WHK-diensten 2026: beschikking controleren en besparen', desc: 'Overzicht van WHK-beschikking controleren, besparingsonderzoek, tweede spoor, letselschade en ERD-advies. Start met een gratis WHK-beschikking check.' },
  '/diensten/whk-controle':        { title: 'WHK-beschikking controleren: gratis check [2026]', desc: 'Erkend arbeidsdeskundige controleert uw WHK-beschikking op fouten, gemiste no-riskpolissen en onjuiste toerekening. Start gratis.' },
  '/diensten/besparingsonderzoek': { title: 'WHK-besparingsonderzoek 2026: wat u onnodig betaalt', desc: 'Doorlichting van beschikking, no-riskpolissen, interventietarieven en eigenrisicodragerschap. Gratis intake.' },
  '/diensten/letselschade':        { title: 'Letselschaderegres: WGA-kosten verhalen op aansprakelijke partij', desc: 'Heeft een derde uw medewerker letsel toegebracht? Dan kunt u de WGA-kosten en WHK-premieverhoging op hen verhalen. Wij regelen het traject.' },
  '/diensten/arbeidsdeskundig-onderzoek': { title: 'Arbeidsdeskundig onderzoek: wat het is, wanneer nodig en kosten [2026]', desc: 'Arbeidsdeskundig onderzoek door een erkende arbeidsdeskundige: belastbaarheid, spoorkeuze en dossierwaarde. Wanneer het nodig is bij poortwachter, WIA of bezwaar — en wat het inhoudt.' },
  '/diensten/tweede-spoor':        { title: 'Tweede spoor re-integratie: voorkom loonsanctie en WGA-instroom', desc: 'Tweede spoor op tijd starten voorkomt een loonsanctie van maximaal 52 weken en verlaagt de kans op WGA-instroom in uw volgende WHK-beschikking.' },
  '/diensten/consultancy':         { title: 'Verzuimconsultancy | Werkhervattingskas.nl', desc: 'Structurele verbetering van uw verzuimbeleid en re-integratiemanagement.' },
  '/diensten/erd-partneradvies':   { title: 'Eigenrisicodragerschap & partneradvies | Werkhervattingskas.nl', desc: 'Is eigenrisicodragerschap voordeliger? Wij vergelijken en begeleiden de overgang.' },
  '/whk-advies-generator':         { title: 'Gratis WHK-adviesgenerator | Werkhervattingskas.nl', desc: 'Genereer vrijblijvend een indicatief WHK-advies over premie, WGA-risico, Ziektewet en uw beschikking. Geen medisch advies. Daarna een gratis check.' },
};

const SECTOR_META = {
  'zorg':       { title: 'WHK-besparing in de zorgsector | Werkhervattingskas.nl', desc: 'De zorgsector heeft structureel hoog verzuim. Ontdek de besparingskansen voor ziekenhuizen, GGZ en VVT.' },
  'onderwijs':  { title: 'WHK-besparing in het onderwijs: de meest voorkomende fouten', desc: 'Scholen en onderwijsinstellingen betalen vaak te veel WHK-premie door psychisch verzuim, nawerking na tijdelijke contracten en gemist LKV. Zo herkent u de fouten.' },
  'bouw':       { title: 'WHK-besparing in de bouw | Werkhervattingskas.nl', desc: 'Bouwbedrijven kampen met hoog verzuim door fysieke belasting. Zo beheerst u de WHK-premie.' },
  'overheid':   { title: 'WHK-besparing bij overheid & gemeenten | Werkhervattingskas.nl', desc: 'Gemeenten en overheidsinstellingen als grote werkgever: effectieve beschikkingcontrole.' },
  'retail':     { title: 'WHK-besparing in de retail | Werkhervattingskas.nl', desc: 'Retailbedrijven met veel parttimers: no-riskpolissen en WHK-premie optimaal beheren.' },
  'industrie':  { title: 'WHK-besparing in de industrie | Werkhervattingskas.nl', desc: 'Productiebedrijven: hoe u de WHK-beschikking controleert en fouten corrigeert.' },
  'transport':  { title: 'WHK-besparing in transport & logistiek | Werkhervattingskas.nl', desc: 'Transportbedrijven: zo beperkt u de WHK-lasten via betere re-integratiekeuzes.' },
  'ict':        { title: 'WHK-besparing in de ICT-sector | Werkhervattingskas.nl', desc: 'ICT-bedrijven met burnout-gerelateerd verzuim: no-riskregistraties en WHK-premie.' },
  'financieel': { title: 'WHK-besparing in de financiële sector | Werkhervattingskas.nl', desc: 'Banken en verzekeraars: zo optimaliseert u de WHK-beschikking.' },
  'uitzend':    { title: 'WHK-besparing in de uitzendsector | Werkhervattingskas.nl', desc: 'Uitzendbureaus: hoge doorstroming en WHK-lasten beheersen.' },
  'horeca':     { title: 'WHK-besparing in de horeca | Werkhervattingskas.nl', desc: 'Horecabedrijven met seizoenswerk en hoog verloop: WHK-premie en no-riskpolissen.' },
  'schoonmaak': { title: 'WHK-besparing in de schoonmaakbranche | Werkhervattingskas.nl', desc: 'Schoonmaakbedrijven: zo beheerst u de WHK-lasten bij fysiek zwaar werk.' },
};

// ================================================================
// HTML CACHE & META-INJECTIE
// ================================================================
let cachedHtml = null;
function htmlPath() {
  // Alleen de datumtest zet dit. Productie leest altijd whk_verzuim.html.
  if (process.env.WHK_FUTURE_SEED === '1' && process.env.WHK_HTML_PATH) {
    return process.env.WHK_HTML_PATH;
  }
  return path.join(__dirname, 'whk_verzuim.html');
}
function getHtml() {
  if (!cachedHtml) {
    const p = htmlPath();
    if (!fs.existsSync(p)) return null;
    cachedHtml = fs.readFileSync(p, 'utf8');
  }
  return cachedHtml;
}
function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function innerLocalBusinessLd() {
  // Same parent as homepage: LocalBusiness + ProfessionalService owns aggregateRating.
  // OfferCatalog (Service "WHK-beschikking controleren") stays homepage-only so GSC
  // does not treat that Service as the Review parent on inner URLs like /voor/casemanager.
  return `<script type="application/ld+json" id="localbusiness-schema">
{
  "@context": "https://schema.org",
  "@type": ["LocalBusiness", "ProfessionalService"],
  "@id": "${SITE_URL}/#localbusiness",
  "name": "werkhervattingskas.nl – Matchvermogen",
  "description": "Onafhankelijke controle van WHK-beschikkingen, arbeidsdeskundig onderzoek, tweede spoor re-integratie en verzuimoptimalisatie.",
  "url": "${SITE_URL}/",
  "telephone": "+31850870307",
  "email": "info@werkhervattingskas.nl",
  "address": {
    "@type": "PostalAddress",
    "addressCountry": "NL"
  },
  "areaServed": "NL",
  "priceRange": "Gratis eerste check",
  "aggregateRating": {
    "@type": "AggregateRating",
    "ratingValue": "4.9",
    "bestRating": "5",
    "worstRating": "1",
    "ratingCount": "14",
    "reviewCount": "14"
  }
}
</script>`;
}

async function serveWithMeta(res, meta, canonPath, statusCode, page, req) {
  try {
  const html = getHtml();
  if (!html) return res.status(404).send('<h2>Site niet gevonden</h2><p>Upload whk_verzuim.html naar GitHub.</p>');
  const t = esc(meta.title), d = esc(meta.desc), c = SITE_URL + canonPath;
  const noindex = meta.robots || ((canonPath === '/admin') ? 'noindex, nofollow' : 'index, follow');
  let modified = html
    .replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
    .replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${d}"`)
    .replace(/<link rel="canonical" href="[^"]*"/, `<link rel="canonical" href="${c}"`)
    .replace(/<link rel="alternate" hreflang="nl" href="[^"]*"/, `<link rel="alternate" hreflang="nl" href="${c}"`)
    .replace(/<link rel="alternate" hreflang="x-default" href="[^"]*"/, `<link rel="alternate" hreflang="x-default" href="${c}"`)
    .replace(/<meta property="og:url" content="[^"]*"/, `<meta property="og:url" content="${c}"`)
    .replace(/<meta property="og:title" content="[^"]*"/, `<meta property="og:title" content="${t}"`)
    .replace(/<meta property="og:description" content="[^"]*"/, `<meta property="og:description" content="${d}"`)
    .replace(/<meta name="twitter:title" content="[^"]*"/, `<meta name="twitter:title" content="${t}"`)
    .replace(/<meta name="twitter:description" content="[^"]*"/, `<meta name="twitter:description" content="${d}"`)
    .replace(/<meta name="robots" content="[^"]*"/, `<meta name="robots" content="${noindex}"`);
  if (canonPath !== '/') {
    modified = modified.replace(
      /<script type="application\/ld\+json" id="localbusiness-schema">[\s\S]*?<\/script>/,
      innerLocalBusinessLd()
    );
  }
  modified = routeHtml.renderRoute(modified, canonPath, page || {});
  if (page && page.post && page.post.image) modified = applyBlogSocialImage(modified, page.post);
  const pub = await publicSurface();
  modified = injectPublicSurface(modified, pub);
  modified = injectFormGuard(modified);
  const chatOn = req && canonPath !== '/admin' && chatApi.shouldInject(req);
  if (chatOn) modified = chatApi.inject(modified, req);
  res.status(statusCode || 200);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const previewOnly = chatOn && !chatApi.isFlagOn();
  res.setHeader('Cache-Control', (canonPath === '/admin' || previewOnly) ? 'no-store' : 'public, max-age=300');
  res.send(modified);
  } catch (e) {
    console.error('HTML serveren mislukt:', e.message);
    if (!res.headersSent) res.status(500).type('text/plain').send('Pagina tijdelijk niet beschikbaar');
  }
}

async function serveNotFound(res) {
  let html = `<!DOCTYPE html>
<html lang="nl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pagina niet gevonden | Werkhervattingskas.nl</title>
  <meta name="robots" content="noindex, follow">
  <link rel="canonical" href="${SITE_URL}/">
  <style>
    body{margin:0;font-family:IBM Plex Sans,Arial,sans-serif;background:#F7F3EA;color:#11192B;}
    .wrap{max-width:640px;margin:12vh auto;padding:0 24px;}
    h1{font-family:Georgia,serif;font-size:2rem;margin:0 0 12px;}
    p{color:#5B5547;line-height:1.6;}
    a{color:#A23E2C;}
    ul{padding-left:18px;line-height:1.8;}
  </style>
</head>
<body>
  <div class="wrap">
    <p style="letter-spacing:.08em;text-transform:uppercase;font-size:.75rem;color:#A23E2C;font-weight:700;">404</p>
    <h1>Deze pagina bestaat niet</h1>
    <p>De URL die u opvroeg hoort niet bij werkhervattingskas.nl. Ga terug naar een bestaande pagina:</p>
    <ul>
      <li><a href="/">Home — WHK-check</a></li>
      <li><a href="/over-ons">Over ons</a></li>
      <li><a href="/blog">Kennisbank</a></li>
      <li><a href="/diensten">Diensten</a></li>
      <li><a href="/diensten/whk-controle">WHK-beschikking controleren</a></li>
    </ul>
  </div>
</body>
</html>`;
  try {
    html = injectPublicSurface(html, await publicSurface());
  } catch (e) { /* 404 blijft staan, ook als de publieke tag niet lukt */ }
  res.status(404);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
}

// ================================================================
// BLOG ARTIKEL — eigen meta per artikel
// ================================================================
function applyBlogSocialImage(html, post) {
  const abs = esc(post.imageAbs || blogImages.absoluteImageUrl(post.image, SITE_URL));
  const alt = esc(post.imageAlt || post.title || '');
  return html
    .replace(/<meta property="og:image" content="[^"]*"/, '<meta property="og:image" content="' + abs + '"')
    .replace(/<meta property="og:image:alt" content="[^"]*"/, '<meta property="og:image:alt" content="' + alt + '"')
    .replace(/<meta name="twitter:image" content="[^"]*"/, '<meta name="twitter:image" content="' + abs + '"')
    .replace(/<meta name="twitter:card" content="[^"]*"/, '<meta name="twitter:card" content="summary_large_image"');
}
function blogPageForSlug(slug, dbPosts) {
  const now = new Date();
  const html = getHtml() || '';
  const posts = mergePostSources(Array.isArray(dbPosts) ? dbPosts : []);
  let post = posts.find(p => p && p.slug === slug && !p.archived);
  if (!post) post = blogImages.lookupPost(slug, html);
  if (post && !isPublicPostDate(post.publishedAt, now)) return null;
  if (!post || post.archived) {
    const head = seedHead(html, slug);
    if (head && !isPublicPostDate(seedDateField(head, 'publishedAt'), now)) return null;
    const seed = findSeedPostMeta(html, slug);
    if (!seed) return null;
    post = {
      slug: slug,
      title: String(seed.title || '').replace(/ \| Werkhervattingskas\.nl$/, ''),
      metaDescription: seed.desc,
      publishedAt: seedDateField(head, 'publishedAt'),
      updatedAt: seedDateField(head, 'updatedAt') || undefined,
      bodyHtml: ''
    };
  }
  post = blogImages.decoratePost(post);
  post.imageAbs = blogImages.absoluteImageUrl(post.image, SITE_URL);
  return {
    meta: { title: post.title + ' | Werkhervattingskas.nl', desc: post.metaDescription || post.title },
    post: post
  };
}
Object.keys(PREMIE_2027_REDIRECTS).forEach(function (slug) {
  app.get('/blog/' + slug, function (req, res) {
    res.redirect(301, PREMIE_2027_REDIRECTS[slug]);
  });
});
Object.keys(PRO_FORMA_REDIRECTS).forEach(function (slug) {
  app.get('/blog/' + slug, function (req, res) {
    res.redirect(301, PRO_FORMA_REDIRECTS[slug]);
  });
});

app.get('/blog/:slug', async (req, res) => {
  const slug = req.params.slug;
  let dbPosts = [];
  try {
    const raw = await kvGet('posts');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) dbPosts = parsed;
    }
  } catch (e) {
    dbPosts = [];
  }
  const page = blogPageForSlug(slug, dbPosts);
  if (!page) return serveNotFound(res);
  serveWithMeta(res, page.meta, '/blog/' + slug, 200, { post: page.post }, req);
});

// ================================================================
// SECTOR ROUTE
// ================================================================
app.get('/sectoren/:sector', (req, res) => {
  const meta = SECTOR_META[req.params.sector];
  if (!meta) return serveNotFound(res);
  serveWithMeta(res, meta, '/sectoren/' + req.params.sector, 200, { sectorKey: req.params.sector }, req);
});

// ================================================================
// STATISCHE ROUTES
// ================================================================
app.get('/tools/vergelijken-interventies', async (req, res) => {
  const vergelijkingstool = require('./lib/vergelijkingstool');
  let leukBereikbaar = false;
  try {
    const data = vergelijkingstool.loadData();
    leukBereikbaar = await vergelijkingstool.bronBereikbaar(vergelijkingstool.leukUrl(data));
  } catch (e) {
    leukBereikbaar = false;
  }
  const p = '/tools/vergelijken-interventies';
  serveWithMeta(res, URL_META[p], p, 200, { leukBereikbaar: leukBereikbaar }, req);
});

Object.keys(URL_META).forEach(p => {
  if (p === '/tools/vergelijken-interventies') return;
  app.get(p, (req, res) => serveWithMeta(res, URL_META[p], p, 200, null, req));
});

// ================================================================
// LLMS.TXT (llmstxt.org): apex-URL's, alleen bestaande blogslugs
// ================================================================
app.get('/llms.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  const u = SITE_URL;
  const body = `# Werkhervattingskas.nl
> Informatie en tools over de Werkhervattingskas (WHK-premie), WIA/WGA/ZW, eigenrisicodragerschap, beschikking-uitleg en besparingsonderzoek.

## Start

- [Home](${u}/): informatie voor werkgevers over de Werkhervattingskas en de WHK-premie.
- [FAQ](${u}/faq): wat de Werkhervattingskas is, hoe de premie werkt en wanneer bezwaar speelt.
- [Beschikking uitleg](${u}/beschikking-uitleg): loonsom, premie en toerekening op de WHK-beschikking.
- [Kennisbank](${u}/blog): artikelen over premie, WIA, WGA, ZW en eigenrisicodragerschap.

## Tools

- [WHK-tools](${u}/tools): gratis rekentools voor uitkering, premie en deadlines.
- [WIA-uitkering berekenen 2026](${u}/tools/wia-calculator): indicatie van een WGA- of IVA-uitkering op dagloon en percentage, met maximumdagloon € 309,91 (UWV, per 1 juli 2026) en de WHK-impact voor werkgevers.
- [WGA-premie 2022-2026](${u}/tools/premiehistorie): gemiddelde premie, minimum, maximum en loonsomgrenzen.
- [Poortwachter-tijdlijn](${u}/tools/poortwachter): deadlines vanaf de eerste ziektedag.
- [Subsidie-scan](${u}/tools/subsidie-scan): loonkostenvoordeel, lage-inkomensvoordeel en werkbonus.
- [WHK-jaarkalender 2026](${u}/tools/jaarkalender): termijnen voor beschikking, LKV en WIA.
- [Interventietarief checker](${u}/tools/interventie-check): tarieven voor onderzoek, tweede spoor en coaching naast de marktnorm.
- [Interventies vergelijken](${u}/tools/vergelijken-interventies): openbare tarieven en kwaliteitskenmerken, en wat de keuze betekent voor WGA-instroom en de Whk-premie.
- [Preventiecalculator](${u}/tools/preventie-calculator): indicatie van het effect van eerder ingrijpen bij lang verzuim.
- [WHK-adviesgenerator](${u}/whk-advies-generator): gratis indicatief advies over premie, WGA-risico, Ziektewet na einde dienstverband en de WHK-beschikking, zonder medische gegevens.

## Diensten

- [Diensten](${u}/diensten): beschikking controleren, besparingsonderzoek, tweede spoor en ERD-advies.
- [WHK-beschikking controleren](${u}/diensten/whk-controle): controle op fouten, gemiste no-riskstatus en toerekening.
- [Besparingsonderzoek](${u}/diensten/besparingsonderzoek): doorlichting van beschikking, interventietarieven en eigenrisicodragerschap.
- [Arbeidsdeskundig onderzoek](${u}/diensten/arbeidsdeskundig-onderzoek): belastbaarheid, spoorkeuze en de waarde van het dossier.
- [Tweede spoor](${u}/diensten/tweede-spoor): re-integratie om een loonsanctie en WGA-instroom te beperken.
- [Letselschade en regres](${u}/diensten/letselschade): WGA-kosten verhalen als een derde aansprakelijk is.
- [Verzuimconsultancy](${u}/diensten/consultancy): verzuimbeleid en re-integratie structureel aanscherpen.
- [Eigenrisicodragerschap](${u}/diensten/erd-partneradvies): WGA- en ZW-eigenrisicodragerschap afzetten tegen de publieke premie.

## Blog

- [Wat is de Werkhervattingskas](${u}/blog/wat-is-de-werkhervattingskas-en-waarom-stijgt-jouw-premie): WGA, ZW en waarom de premie voor een werkgever stijgt.
- [WHK-beschikking lezen in 10 minuten](${u}/blog/whk-beschikking-lezen-in-10-minuten): bijlage, toerekening en wat het voorblad niet toont.
- [Premieverhoging na een WGA-instroom](${u}/blog/whk-premieverhoging-na-een-wga-instroom-rekenvoorbeeld-mkb): rekenvoorbeeld voor een middelgroot mkb.
- [Bezwaar maken bij het UWV](${u}/blog/bezwaar-maken-bij-het-uwv): termijn, stappen en wanneer een bezwaarschrift loont.
- [Bezwaar WIA-besluit als werkgever](${u}/blog/bezwaar-wia-besluit-werkgever): wanneer bezwaar de mate verlaagt, en waar het procesbelang ophoudt.
- [Spoor 2 en bezwaar in 2026](${u}/blog/spoor-2-en-bezwaar-werkgever): waarom een foutieve WIA-instroom lang blijft staan, en wat de rechter van spoor 2 en van bezwaar vraagt.
- [UWV herbeoordeling 2026](${u}/blog/uwv-herbeoordeling-2026): wanneer een herbeoordeling nog aan de orde is.
- [WGA-lasten beheersen: herbeoordeling en urenbeperking](${u}/blog/wga-lasten-herbeoordeling-urenbeperking): twee uitspraken uit 2026 over een herbeoordeling op verzoek van de werkgever, de urenbeperking van 25 uur en het verschil tussen uitkering en Whk-premie.
- [Loonsanctie door spoor 2](${u}/blog/loonsanctie-spoor-2-rechtspraak): acht uitspraken uit 2025 en 2026 over te laat starten, de bedrijfsarts en de no-riskpolis.
- [Herbeoordeling WIA: wachttijd en dwangsom](${u}/blog/herbeoordeling-wia-wachttijd-dwangsom): geen officieel cijfer boven twee jaar, en wat de rechter in 2026 doet als UWV niet beslist.
- [No-riskpolis: 7 checkpunten](${u}/blog/no-riskpolis-7-checkpunten-voor-whk-beschikking): no-riskstatus controleren voordat de beschikking vaststaat.
- [ERD terug naar de publieke premie](${u}/blog/erd-terug-naar-publiek-beslisboom-2026): beslisboom voor blijven of terug in 2026.
- [ERD per 1 januari 2027](${u}/blog/erd-2027-aanvragen-voor-2-oktober): de aanvraagdeadline is verstreken. Check de beschikking en plan 1 oktober 2027.
- [Kleine, middelgrote of grote werkgever](${u}/blog/kleine-middelgrote-grote-werkgever-whk-2027): loonsomgrenzen 2027 en sectorpremie, mix of individueel tarief.
- [WIA-herstelactie en 60-plusmaatregel](${u}/blog/wia-herstelactie-en-60-plusmaatregel-werkgevers): eenmalige vergoeding en 60-plus, en wat dat doet met de WGA-premie.
- [Loondoorbetaling bij ziekte](${u}/blog/loondoorbetaling-bij-ziekte-scenarios-mkb): de Kamerbrief van 8 september 2026 schetst scenario's. De plicht blijft 104 weken en minimaal 70%.
- [Hervatting eigen werk en loondoorbetaling](${u}/blog/hervatting-eigen-werk-loondoorbetaling): wanneer volledige hervatting van het eigen werk een nieuwe loondoorbetaling van 104 weken start, en wanneer passend werk dat niet doet.
- [Kabinetsplannen 2026-2030](${u}/blog/kabinetsplannen-re-integratiemarkt): wat wet is, wat wetsvoorstel is en wat alleen een scenario is voor loondoorbetaling, WIA en spoor 2.
- [Ziektewet-flexpremie 2027](${u}/blog/ziektewet-flexpremie-2027-negatief-vermogen): waarom 0,60% hoger ligt dan de lopende uitgaven.
- [Correctiebericht of beschikking](${u}/blog/uwv-correctiebericht-vs-whk-beschikking-voorrang): welke brief waarover gaat en wat je daarna doet.
- [Whk-premies 2027](${u}/blog/sectorale-whk-premie-2027): gemiddelde WGA 1,07% en Ziektewet-flex 0,60%, grenzen €1.135.000 en €4.540.000 (loonsom 2025), en de 67 sectorpercentages.
- [WIA-voorschotten en de Whk per 2027](${u}/blog/wia-voorschotten-overheveling-whk-2027): Staatsblad 2026, 399 hevelt kwijtgescholden WIA-voorschotten per 1 januari 2027 van het Aof over naar de Whk. De WGA-premie van 2027 verandert daardoor niet.
- [Correctiefactor Whk bij onvolledige periode](${u}/blog/correctiefactor-whk-onvolledige-periode): factoren voor 2027 als niet elk jaar 2021 tot en met 2025 is verloond, apart van de correctiefactor werkgeversrisico.
- [Jaareinde-checklist WHK](${u}/blog/jaareinde-checklist-whk-voor-31-december): vijf punten vóór 31 december, van loonsom 2025 en no-risk tot LKV, correcties op de loonaangifte en de brief voor 2027.
- [LKV-deadlines](${u}/blog/lkv-deadlines-kalender-werkgever): kalender voor de voorlopige berekening, correcties en de definitieve beschikking.
- [ZW-eigenrisicodrager checklist](${u}/blog/zw-eigenrisicodrager-checklist): voorwaarden, aanvraag en wat je checkt vóór je overstapt.
- [Compensatie transitievergoeding aanvragen](${u}/blog/compensatie-transitievergoeding-na-2-jaar-ziekte): aanvraag bij het UWV binnen 6 maanden na volledige betaling, met stukken, plafond en bezwaar. Het maximum is in 2026 € 102.000 bruto bij een einde op of na 1 januari 2026. Afschaffing is een kabinetsvoornemen per 1 januari 2028 en nog geen wet.
- [Wijzigingen per 1 januari 2027](${u}/blog/veranderingen-1-januari-2027-wia-zw-lkv): WIA- en ZW-uitkeringen +2,05%, arbeidskorting over een doorbetaalde uitkering, overdraagbaar LKV en transitievergoeding tot € 106.000.
- [Pro-forma bezwaar Whk-beschikking 2027](${u}/blog/pro-forma-bezwaar-whk-beschikking): binnen 6 weken na dagtekening de termijn openhouden en de gronden later aanvullen.

## Optional

- [Lexicon](${u}/lexicon): WGA, IVA, no-riskpolis, LKV en loonsanctie in gewone taal.
- [Casussen](${u}/casestudies): geanonimiseerde voorbeelden van een beschikkingcheck.
- [Voor HR](${u}/voor/hr-manager): WHK naast verzuim en re-integratie.
- [Voor controllers](${u}/voor/controller): de premie als loonkostenpost.
- [Voor casemanagers](${u}/voor/casemanager): dossier, tweede spoor en WGA.
- [Voor directeuren](${u}/voor/directeur): wat de WHK-premie voor de onderneming betekent.
- [Sectoren](${u}/sectoren): premieverschillen per branche.
- [Sitemap](${u}/sitemap.xml): alle publieke URL's van deze site.
- [Contact](${u}/over-ons): bellen op 085-0870307 (tel:+31850870307). WhatsApp alleen via https://wa.me/31650213593.
`;
  res.send(stripUnpublishedBlogLinks(body));
});

// ================================================================
// SITEMAP
// ================================================================
app.get('/sitemap.xml', async (req, res) => {
  try {
    const raw = await kvGet('posts');
    let dbPosts = [];
    try { dbPosts = raw ? JSON.parse(raw) : []; } catch (e) { dbPosts = []; }
    const posts = mergePostSources(Array.isArray(dbPosts) ? dbPosts : []);
    const seen = new Set();
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
    function addUrl(loc, changefreq, priority, lastmod) {
      if (!loc || seen.has(loc)) return;
      seen.add(loc);
      xml += `  <url><loc>${loc}</loc>`;
      if (lastmod) xml += `<lastmod>${lastmod}</lastmod>`;
      xml += `<changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>\n`;
    }
    Object.keys(URL_META).forEach(p => {
      const prio = p === '/' ? '1.0' : p.startsWith('/diensten') ? '0.9' : (p === '/whk-advies-generator' ? '0.8' : '0.7');
      addUrl(SITE_URL + p, 'monthly', prio);
    });
    addUrl(SITE_URL + '/whk_checklist.html', 'monthly', '0.8');
    Object.keys(SECTOR_META).forEach(s => {
      addUrl(SITE_URL + '/sectoren/' + s, 'monthly', '0.7');
    });
    const now = new Date();
    posts.filter(p => p && p.slug && !p.archived && (!p.publishedAt || new Date(p.publishedAt) <= now)).forEach(p => {
      const stamp = p.updatedAt || p.publishedAt;
      const lastmod = stamp ? String(stamp).slice(0, 10) : undefined;
      addUrl(SITE_URL + '/blog/' + p.slug, 'yearly', '0.6', lastmod);
    });
    const html = getHtml();
    if (html) {
      extractSeedBlogSlugs(html).forEach(slug => {
        if (isRetiredPremieSlug(slug)) return;
        addUrl(SITE_URL + '/blog/' + slug, 'yearly', '0.6', seedBlogLastmod(html, slug));
      });
    }
    xml += '</urlset>';
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(xml);
  } catch (e) {
    console.error('Sitemap fout:', e.message);
    res.status(500).type('text/plain').send('Sitemap tijdelijk niet beschikbaar');
  }
});

// ================================================================
// ROBOTS.TXT
// ================================================================
app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  const directives = 'Allow: /\nDisallow: /api/\nDisallow: /admin';
  // Bots with their own group ignore the * group, so each one repeats the same rules.
  const agents = [
    '*',
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'PerplexityBot',
    'Google-Extended',
    'ClaudeBot',
    'anthropic-ai',
    'CCBot',
    'Applebot-Extended',
    'Bingbot',
    'Googlebot'
  ];
  const groups = agents.map(function (agent) {
    return 'User-agent: ' + agent + '\n' + directives;
  }).join('\n\n');
  res.send(groups + '\n\nSitemap: ' + SITE_URL + '/sitemap.xml\n');
});

// ================================================================
// GEZONDHEIDSCHECK
// ================================================================
app.get('/health', async (req, res) => {
  const airtableReady = airtable.enabled();
  if (!pool) return res.json({ ok: true, db: 'not_configured', email: emailReady(), airtable: airtableReady });
  try { await pool.query('SELECT 1'); res.json({ ok: true, db: 'connected', email: emailReady(), airtable: airtableReady }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message, airtable: airtableReady }); }
});

app.get('/kennisbank', (req, res) => {
  res.redirect(301, '/blog');
});

app.get('/premiehistorie', (req, res) => {
  res.redirect(301, '/tools/premiehistorie');
});

// Oude of geraden contact-URL. De contactgegevens staan op Over ons.
app.get('/contact', (req, res) => {
  res.redirect(301, '/over-ons');
});

app.get('/admin', (req, res) => {
  serveWithMeta(res, { title: 'Beheer | Werkhervattingskas.nl', desc: 'Beheerderslogin.' }, '/admin', 200, null, req);
});


// OG Social Share Image
app.get('/og-image.png', (req, res) => {
  const svg = `<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
    <rect width="1200" height="630" fill="#11192B"/>
    <rect width="1200" height="8" fill="#A23E2C"/>
    <text x="80" y="220" font-family="Georgia,serif" font-size="52" font-weight="bold" fill="white">WHK-beschikking controleren</text>
    <text x="80" y="300" font-family="Georgia,serif" font-size="40" fill="#C8B89A">en verzuimkosten verlagen</text>
    <text x="80" y="420" font-family="Arial,sans-serif" font-size="28" fill="#9B9588">Gratis controle door een erkend arbeidsdeskundige</text>
    <text x="80" y="570" font-family="Arial,sans-serif" font-size="24" fill="#A23E2C" font-weight="bold">werkhervattingskas.nl</text>
  </svg>`;
  // Convert SVG to response (browsers accept SVG as og:image if served correctly)
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

// Checklist download
// Redirect zonder .html naar canonical met .html
app.get('/whk_checklist', (req, res) => {
  res.redirect(301, `${SITE_URL}/whk_checklist.html`);
});

app.get('/whk_checklist.html', async (req, res) => {
  const p = path.join(__dirname, 'whk_checklist.html');
  if (!fs.existsSync(p)) return res.status(404).send('Checklist niet gevonden');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Link', `<${SITE_URL}/whk_checklist.html>; rel="canonical"`);
  let html = fs.readFileSync(p, 'utf8');
  try {
    html = injectPublicSurface(html, await publicSurface());
  } catch (e) { /* checklist blijft leesbaar */ }
  html = injectFormGuard(html);
  const chatOn = chatApi.shouldInject(req);
  if (chatOn) html = chatApi.inject(html, req);
  res.setHeader('Cache-Control', chatOn && !chatApi.isFlagOn() ? 'no-store' : 'public, max-age=300');
  res.send(html);
});

// Public files such as /assets/niels-foto.png. Registered before the HTML catch-all.
app.use('/assets', express.static(path.join(__dirname, 'assets'), {
  maxAge: '1d',
  fallthrough: false
}));
app.use('/chat', express.static(path.join(__dirname, 'public', 'chat'), {
  maxAge: '1h',
  fallthrough: false
}));

whkAdvies.register(app, { persistLead: persistLead, spamGuard: spamGuard });

// Catch-all
app.get('*', (req, res) => serveNotFound(res));

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`werkhervattingskas.nl v3.0 op poort ${PORT} | ${SITE_URL}`);
    console.log(`E-mail: ${emailReady() ? 'ACTIEF via Resend' : 'NIET geconfigureerd'}`);
    console.log(`Airtable: ${airtable.enabled() ? 'ACTIEF' : 'NIET geconfigureerd'}`);
  });
}

module.exports = app;
