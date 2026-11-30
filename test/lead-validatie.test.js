'use strict';

// Lege en onvolledige POSTs naar /api/leads en /api/lead/notify zijn 400.
// Er wordt niets opgeslagen en Resend noch de webhook wordt aangeroepen.
// Een volledige lead blijft 200. Ook daarbij gaat in deze test geen melding
// uit: na de afwijzingen halen we de mailer uit.

var assert = require('assert');
var http = require('http');
var https = require('https');

process.env.SPAM_HMAC_SECRET = 'lead-validatie-test-secret';
process.env.JWT_SECRET = 'lead-validatie-jwt-secret';
process.env.RESEND_API_KEY = 'test-resend-key';
process.env.LEAD_WEBHOOK_URL = 'https://hooks.example.test/lead';
process.env.WHK_CAPTURE_LEADS = '1';
delete process.env.DATABASE_URL;
delete process.env.ADMIN_PASSWORD;

var spamGuard = require('../lib/spam-guard');
var mark = require('../lib/mark-test-lead');
var app = require('../server');

var mailCalls = [];
var webhookCalls = [];
var origRequest = https.request;
https.request = function (opts, cb) {
  var host = opts && (opts.hostname || opts.host);
  if (host === 'api.resend.com') {
    mailCalls.push(host);
    return {
      on: function () { return this; },
      write: function () { return this; },
      end: function () {
        var res = {
          statusCode: 200,
          on: function (ev, fn) {
            if (ev === 'data' || ev === 'end') process.nextTick(function () { fn(''); });
            return res;
          }
        };
        if (typeof cb === 'function') cb(res);
      }
    };
  }
  return origRequest.apply(https, arguments);
};
global.fetch = function (url, opts) {
  webhookCalls.push(String(url));
  return Promise.resolve({ ok: true, status: 200 });
};

function request(method, urlPath, body, headers) {
  return new Promise(function (resolve, reject) {
    var payload = body == null ? '' : JSON.stringify(body);
    var addr = server.address();
    var hdrs = Object.assign({}, headers || {});
    if (body != null) {
      hdrs['Content-Type'] = 'application/json';
      hdrs['Content-Length'] = Buffer.byteLength(payload);
    }
    var req = http.request({
      hostname: '127.0.0.1',
      port: addr.port,
      path: urlPath,
      method: method,
      headers: hdrs
    }, function (res) {
      var data = '';
      res.on('data', function (c) { data += c; });
      res.on('end', function () {
        var json = null;
        try { json = JSON.parse(data); } catch (e) { json = null; }
        resolve({ status: res.statusCode, json: json, text: data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function geenMelding(before, label) {
  assert.strictEqual(mailCalls.length, before.mail, label + ': er ging een melding uit');
  assert.strictEqual(webhookCalls.length, before.webhook, label + ': er ging een webhook uit');
}

function nietOpgeslagen(before, label) {
  geenMelding(before, label);
  assert.strictEqual(app.capturedLeads.length, before.leads, label + ': er is toch een lead opgeslagen');
}

function afgewezen(res, fout, label) {
  assert.strictEqual(res.status, 400, label + ' ' + res.text);
  assert.ok(res.json && typeof res.json.error === 'string', label + ' mist een foutmelding');
  assert.strictEqual(res.json.error, fout, label);
  assert.strictEqual(res.json.id, undefined, label + ' kreeg een lead-id');
  assert.strictEqual(res.json.notified, undefined, label + ' zegt dat er gemaild is');
  assert.ok(!/lead_\d+/.test(res.text), label + ' noemt een lead-id');
}

var andere = { id: 'lead_bewaard', name: 'Echte Klant', email: 'echt@bedrijf.nl', phone: '0651987432', status: 'new' };
var doel = { id: mark.LEAD_ID, name: '', email: '', phone: '', status: 'new', source: 'onbekend' };
var lijst = [doel, andere];
var gemarkeerd = mark.markLeadInList(lijst);
assert.strictEqual(gemarkeerd.found, true);
assert.strictEqual(gemarkeerd.changed, true);
assert.strictEqual(gemarkeerd.leads.length, lijst.length);
assert.strictEqual(gemarkeerd.leads[0].status, 'test');
assert.strictEqual(gemarkeerd.leads[0].flagReason, mark.FLAG);
assert.strictEqual(gemarkeerd.leads[0].id, mark.LEAD_ID);
assert.strictEqual(gemarkeerd.leads[1], andere);
assert.strictEqual(doel.status, 'new', 'bronlijst is gemuteerd');
var alTest = mark.markLeadInList([{ id: mark.LEAD_ID, status: 'test', email: 'x@y.nl' }, andere]);
assert.strictEqual(alTest.changed, false);
assert.strictEqual(alTest.leads[1], andere);
var opgevolgd = mark.markLeadInList([{ id: mark.LEAD_ID, status: 'done', name: 'Bewaard' }, andere]);
assert.strictEqual(opgevolgd.changed, false);
assert.strictEqual(opgevolgd.leads[0].status, 'done');
var mist = mark.markLeadInList([andere]);
assert.strictEqual(mist.found, false);
assert.strictEqual(mist.changed, false);
assert.strictEqual(mist.leads.length, 1);
assert.strictEqual(mist.leads[0], andere);
assert.deepStrictEqual(mark.parseLeads(JSON.stringify([andere])), [andere]);

function post(urlPath, body, ip) {
  return request('POST', urlPath, body, { 'X-Forwarded-For': ip });
}

var server = app.listen(0, '127.0.0.1', function () {
  app.capturedLeads.length = 0;
  var before = { mail: mailCalls.length, webhook: webhookCalls.length, leads: app.capturedLeads.length };
  Promise.resolve()
    .then(function () { return post('/api/leads', {}, '203.0.113.40'); })
    .then(function (res) {
      afgewezen(res, 'Vul uw naam en een geldig e-mailadres of telefoonnummer in.', 'lege body /api/leads');
      nietOpgeslagen(before, 'lege body /api/leads');
      return post('/api/lead/notify', {}, '203.0.113.41');
    })
    .then(function (res) {
      afgewezen(res, 'Vul uw naam en een geldig e-mailadres of telefoonnummer in.', 'lege body /api/lead/notify');
      nietOpgeslagen(before, 'lege body /api/lead/notify');
      return post('/api/leads', { name: 'Jan Jansen' }, '203.0.113.42');
    })
    .then(function (res) {
      afgewezen(res, 'Vul een geldig e-mailadres of telefoonnummer in.', 'alleen naam /api/leads');
      nietOpgeslagen(before, 'alleen naam /api/leads');
      return post('/api/lead/notify', { name: 'Jan Jansen' }, '203.0.113.43');
    })
    .then(function (res) {
      afgewezen(res, 'Vul een geldig e-mailadres of telefoonnummer in.', 'alleen naam /api/lead/notify');
      nietOpgeslagen(before, 'alleen naam /api/lead/notify');
      return post('/api/leads', { name: 'Jan Jansen', email: 'geen-email' }, '203.0.113.44');
    })
    .then(function (res) {
      afgewezen(res, 'Vul een geldig e-mailadres of telefoonnummer in.', 'ongeldig e-mailadres');
      nietOpgeslagen(before, 'ongeldig e-mailadres');
      return post('/api/lead/notify', { name: 'Jan Jansen', phone: '12345' }, '203.0.113.45');
    })
    .then(function (res) {
      afgewezen(res, 'Vul een geldig e-mailadres of telefoonnummer in.', 'ongeldig telefoonnummer');
      nietOpgeslagen(before, 'ongeldig telefoonnummer');
      delete process.env.RESEND_API_KEY;
      delete process.env.LEAD_WEBHOOK_URL;
      before = { mail: mailCalls.length, webhook: webhookCalls.length, leads: app.capturedLeads.length };
      return post('/api/leads', {
        name: 'Marieke de Vries',
        phone: '06-51987432',
        email: 'marieke.validatie@acme-holding.nl',
        source: 'footer-form',
        message: 'Graag contact over de WHK-beschikking',
        page: '/',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.50');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.status, 'new');
      assert.ok(res.json.id);
      var opgeslagen = app.capturedLeads.filter(function (lead) {
        return lead.email === 'marieke.validatie@acme-holding.nl';
      });
      assert.strictEqual(opgeslagen.length, 1, 'geldige lead is niet opgeslagen');
      assert.strictEqual(opgeslagen[0].source, 'footer-form');
      assert.strictEqual(opgeslagen[0].status, 'new');
      geenMelding(before, 'geldige lead /api/leads');
      before = { mail: mailCalls.length, webhook: webhookCalls.length, leads: app.capturedLeads.length };
      return post('/api/lead/notify', {
        name: 'Petra Jansen',
        email: 'petra.validatie@acme.nl',
        phone: '0651239876',
        source: 'chat-bericht',
        page: '/',
        message: 'Vraag via de chat',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.51');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.status, 'new');
      var chat = app.capturedLeads.filter(function (lead) { return lead.source === 'chat-bericht'; });
      assert.strictEqual(chat.length, 1, 'chat-bericht is niet opgeslagen');
      assert.strictEqual(chat[0].email, 'petra.validatie@acme.nl');
      geenMelding(before, 'geldige lead /api/lead/notify');
      before = { mail: mailCalls.length, webhook: webhookCalls.length, leads: app.capturedLeads.length };
      return post('/api/leads', {
        name: 'WHK-adviesaanvrager',
        email: 'jan.validatie@bedrijf.nl',
        phone: '',
        source: 'whk-advies-generator',
        page: '/whk-advies-generator',
        message: 'Adviesaanvraag',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.52');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.status, 'new');
      var advies = app.capturedLeads.filter(function (lead) { return lead.source === 'whk-advies-generator'; });
      assert.strictEqual(advies.length, 1, 'adviesvorm is niet opgeslagen');
      assert.strictEqual(advies[0].email, 'jan.validatie@bedrijf.nl');
      geenMelding(before, 'adviesvorm');
      before = { mail: mailCalls.length, webhook: webhookCalls.length, leads: app.capturedLeads.length };
      return post('/api/leads', {
        name: 'Petra Jansen',
        email: 'petra.vergelijk@acme.nl',
        phone: '0651239876',
        source: 'vergelijkingstool',
        page: '/tools/vergelijken-interventies',
        message: 'Interventie: arbeidsdeskundig onderzoek',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.53');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.status, 'new');
      var tool = app.capturedLeads.filter(function (lead) { return lead.source === 'vergelijkingstool'; });
      assert.strictEqual(tool.length, 1, 'vergelijkingstool is niet opgeslagen');
      geenMelding(before, 'vergelijkingstool');
      assert.strictEqual(mailCalls.length, 0, 'er ging een melding uit');
      assert.strictEqual(webhookCalls.length, 0, 'er ging een webhook uit');
      console.log('lead-validatie tests ok');
      server.close();
    })
    .catch(function (err) {
      console.error(err);
      server.close();
      process.exit(1);
    });
});
