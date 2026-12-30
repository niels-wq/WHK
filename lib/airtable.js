'use strict';

// Schrijft echte formulierinzendingen naar Airtable.
// Geen schijf, geen database, geen persoonsgegevens of tokens in logs.

const TIMEOUT_MS = 9000;
const WEBSITE = 'werkhervattingskas.nl';
const ATTACHMENT_FIELD = 'Bijlage';

function envValue(name) {
  return String(process.env[name] || '').trim();
}

function enabled() {
  if (envValue('AIRTABLE_ENABLED').toLowerCase() === 'false') return false;
  return !!(envValue('AIRTABLE_API_TOKEN') && envValue('AIRTABLE_BASE_ID') && envValue('AIRTABLE_TABLE_ID'));
}

function trim(value) {
  return String(value == null ? '' : value).trim();
}

function omitEmpty(fields) {
  const out = {};
  Object.keys(fields).forEach(function (key) {
    const value = trim(fields[key]);
    if (value) out[key] = value;
  });
  return out;
}

function recordFields(lead) {
  const src = lead && typeof lead === 'object' ? lead : {};
  const email = trim(src.email);
  let naam = trim(src.name);
  if (!naam && email) naam = email;
  return omitEmpty({
    Naam: naam,
    Telefoon: src.phone,
    'E-mail': email,
    Bericht: src.message || src.summary,
    Pagina: src.page,
    Formulier: src.source,
    Website: WEBSITE,
    Tijdstip: trim(src.createdAt) || new Date().toISOString(),
    Status: 'Nieuw'
  });
}

function inferContentType(filename, given) {
  const raw = trim(given).slice(0, 255);
  if (raw && /^[\w.+-]+\/[\w.+-]+$/.test(raw)) return raw;
  const name = trim(filename).toLowerCase();
  if (/\.pdf$/.test(name)) return 'application/pdf';
  if (/\.png$/.test(name)) return 'image/png';
  if (/\.jpe?g$/.test(name)) return 'image/jpeg';
  if (/\.webp$/.test(name)) return 'image/webp';
  return 'application/octet-stream';
}

function logFailure(kind, status) {
  const label = trim(kind) || 'onbekend';
  if (status) console.error('[airtable] schrijven mislukt: ' + label + ' ' + status);
  else console.error('[airtable] schrijven mislukt: ' + label);
}

function fetchImpl() {
  return typeof fetch === 'function' ? fetch : null;
}

async function postJson(url, body) {
  const doFetch = fetchImpl();
  if (!doFetch) {
    const err = new Error('fetch_ontbreekt');
    err.code = 'fetch_ontbreekt';
    throw err;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(function () {
    if (controller) controller.abort();
  }, TIMEOUT_MS);
  try {
    const opts = {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + envValue('AIRTABLE_API_TOKEN'),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    };
    if (controller) opts.signal = controller.signal;
    return await doFetch(url, opts);
  } finally {
    clearTimeout(timer);
  }
}

function errorKind(err) {
  if (!err) return 'onbekend';
  if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return 'timeout';
  if (err.code === 'fetch_ontbreekt') return 'fetch_ontbreekt';
  return 'netwerk';
}

async function createLead(lead, attachment) {
  if (!enabled()) return { ok: false, skipped: true };

  const baseId = envValue('AIRTABLE_BASE_ID');
  const tableId = envValue('AIRTABLE_TABLE_ID');
  const createUrl = 'https://api.airtable.com/v0/' + baseId + '/' + encodeURIComponent(tableId);

  try {
    const created = await postJson(createUrl, {
      fields: recordFields(lead),
      typecast: true
    });
    if (!created || !created.ok) {
      logFailure('status', created && created.status);
      return { ok: false };
    }

    let payload = {};
    try { payload = await created.json(); } catch (e) { payload = {}; }
    const recordId = payload && payload.id ? String(payload.id) : '';

    const file = attachment && typeof attachment === 'object' ? attachment : null;
    const content = file ? trim(file.content).replace(/\s+/g, '') : '';
    const filename = file ? trim(file.filename) : '';
    if (recordId && content && filename) {
      const uploadUrl = 'https://content.airtable.com/v0/' + baseId + '/' + encodeURIComponent(recordId) + '/' + encodeURIComponent(ATTACHMENT_FIELD) + '/uploadAttachment';
      const uploaded = await postJson(uploadUrl, {
        contentType: inferContentType(filename, file.contentType),
        file: content,
        filename: filename
      });
      if (!uploaded || !uploaded.ok) {
        logFailure('bijlage_status', uploaded && uploaded.status);
        return { ok: false, record: true };
      }
    }

    return { ok: true };
  } catch (err) {
    logFailure(errorKind(err));
    return { ok: false };
  }
}

async function writeAfterMail(lead, attachment) {
  try {
    return await createLead(lead, attachment);
  } catch (err) {
    logFailure(errorKind(err));
    return { ok: false };
  }
}

module.exports = {
  TIMEOUT_MS: TIMEOUT_MS,
  WEBSITE: WEBSITE,
  enabled: enabled,
  recordFields: recordFields,
  inferContentType: inferContentType,
  createLead: createLead,
  writeAfterMail: writeAfterMail
};
