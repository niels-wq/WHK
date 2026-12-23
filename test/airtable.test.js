'use strict';

// Airtable-koppeling na geslaagde mail. Geen lokale opslag, geen PII in logs.

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var path = require('path');

process.env.SPAM_HMAC_SECRET = 'airtable-test-secret';
process.env.JWT_SECRET = 'airtable-jwt-secret';
process.env.RESEND_API_KEY = 'test-resend-key';
delete process.env.DATABASE_URL;
delete process.env.LEAD_WEBHOOK_URL;
delete process.env.NOTIFICATION_EMAIL;
delete process.env.ADMIN_PASSWORD;
delete process.env.AIRTABLE_API_TOKEN;
delete process.env.AIRTABLE_BASE_ID;
delete process.env.AIRTABLE_TABLE_ID;
delete process.env.AIRTABLE_ENABLED;

var spamGuard = require('../lib/spam-guard');
var airtable = require('../lib/airtable');
var mockResend = require('./mock-resend');
var mailCalls = mockResend.install();
var app = require('../server');

var TOKEN = 'patTESTTOKEN1234567890';
var BASE = 'appTESTBASEID0001';
var TABLE = 'Leads werkhervattingskas.nl';
var PII = [
  'Sanne de Wit',
  'sanne.airtable@acme-holding.nl',
  '0611122233',
  'Acme Holding',
  'Graag contact over de beschikking',
  'beschikking-geheim.pdf',
  'nieuws.airtable@acme-holding.nl',
  TOKEN
];

var logs = [];
var origLog = console.log;
var origErr = console.error;
console.log = function () {
  logs.push(Array.prototype.map.call(arguments, String).join(' '));
  return origLog.apply(console, arguments);
};
console.error = function () {
  logs.push(Array.prototype.map.call(arguments, String).join(' '));
  return origErr.apply(console, arguments);
};

var fetchCalls = [];
var fetchMode = 'ok';
var beforeMail = 0;
var origFetch = global.fetch;
global.fetch = function (url, opts) {
  var href = String(url);
  fetchCalls.push({
    url: href,
    method: opts && opts.method,
    headers: opts && opts.headers,
    body: opts && opts.body ? JSON.parse(opts.body) : null
  });
  if (fetchMode === 'network') {
    return Promise.reject(new Error('offline'));
  }
  if (fetchMode === 'timeout') {
    var err = new Error('aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  if (fetchMode === 'http' && href.indexOf('api.airtable.com') !== -1) {
    return Promise.resolve({
      ok: false,
      status: 422,
      json: function () { return Promise.resolve({ error: { type: 'INVALID_REQUEST' } }); }
    });
  }
  if (href.indexOf('uploadAttachment') !== -1) {
    return Promise.resolve({
      ok: true,
      status: 200,
      json: function () { return Promise.resolve({ id: 'recUPLOADTEST0001' }); }
    });
  }
  return Promise.resolve({
    ok: true,
    status: 200,
    json: function () { return Promise.resolve({ id: 'recLEADTEST000001' }); }
  });
};

function configureAirtable() {
  process.env.AIRTABLE_API_TOKEN = TOKEN;
  process.env.AIRTABLE_BASE_ID = BASE;
  process.env.AIRTABLE_TABLE_ID = TABLE;
  delete process.env.AIRTABLE_ENABLED;
}

function disableAirtable() {
  delete process.env.AIRTABLE_API_TOKEN;
  delete process.env.AIRTABLE_BASE_ID;
  delete process.env.AIRTABLE_TABLE_ID;
  delete process.env.AIRTABLE_ENABLED;
}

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

function post(urlPath, body, ip) {
  return request('POST', urlPath, body, { 'X-Forwarded-For': ip || '203.0.113.90' });
}

function lead(extra) {
  return Object.assign({
    name: 'Sanne de Wit',
    phone: '0611122233',
    email: 'sanne.airtable@acme-holding.nl',
    source: 'footer-form',
    message: 'Graag contact over de beschikking van Acme Holding',
    page: '/',
    whk_ts: spamGuard.issue(Date.now() - 5000)
  }, extra || {});
}

function airtableCalls() {
  return fetchCalls.filter(function (call) {
    return call.url.indexOf('airtable.com') !== -1;
  });
}

function geenPiiInLogs(label) {
  var joined = logs.join('\n');
  PII.forEach(function (stuk) {
    assert.strictEqual(joined.indexOf(stuk), -1, label + ' log bevat gevoelige waarde: ' + stuk);
  });
}

function geenLeadBestanden() {
  var root = path.join(__dirname, '..');
  ['leads.json', 'newsletter.json', 'data/leads.json', 'uploads'].forEach(function (rel) {
    assert.strictEqual(fs.existsSync(path.join(root, rel)), false, 'onverwacht leadbestand: ' + rel);
  });
}

assert.strictEqual(airtable.enabled(), false, 'zonder env hoort Airtable uit te staan');
assert.strictEqual(airtable.recordFields({ email: 'nieuws.airtable@acme-holding.nl', source: 'newsletter' }).Naam, 'nieuws.airtable@acme-holding.nl');
assert.strictEqual(airtable.recordFields({ name: 'Sanne de Wit', phone: '', email: 'sanne.airtable@acme-holding.nl' }).Telefoon, undefined);
assert.strictEqual(airtable.TIMEOUT_MS >= 8000 && airtable.TIMEOUT_MS <= 10000, true);

var helperBron = fs.readFileSync(path.join(__dirname, '..', 'lib', 'airtable.js'), 'utf8');
assert.strictEqual(helperBron.indexOf('fs.') === -1 && helperBron.indexOf("require('fs')") === -1, true, 'helper schrijft naar schijf');
assert.ok(helperBron.indexOf('typecast: true') !== -1);
assert.ok(helperBron.indexOf('encodeURIComponent(tableId)') !== -1);

var serverBron = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
assert.strictEqual(serverBron.indexOf("kvSet('leads'"), -1);
assert.strictEqual(serverBron.indexOf("kvSet('newsletter'"), -1);

var server = app.listen(0, '127.0.0.1', function () {
  Promise.resolve()
    .then(function () { return request('GET', '/health'); })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.airtable, false);
      assert.strictEqual(JSON.stringify(res.json).indexOf(BASE), -1);
      assert.strictEqual(JSON.stringify(res.json).indexOf(TOKEN), -1);
      disableAirtable();
      fetchCalls = [];
      return post('/api/lead/notify', lead());
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(mailCalls.length, 1);
      assert.strictEqual(airtableCalls().length, 0, 'Airtable werd aangeroepen zonder configuratie');
      geenPiiInLogs('niet geconfigureerd');
      geenLeadBestanden();

      configureAirtable();
      fetchMode = 'ok';
      fetchCalls = [];
      return request('GET', '/health');
    })
    .then(function (res) {
      assert.strictEqual(res.json.airtable, true);
      assert.strictEqual(res.text.indexOf(BASE), -1);
      assert.strictEqual(res.text.indexOf(TABLE), -1);
      assert.strictEqual(res.text.indexOf(TOKEN), -1);
      return post('/api/leads', lead(), '203.0.113.91');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.notified, true);
      var created = airtableCalls()[0];
      assert.ok(created, 'record-aanroep ontbreekt');
      assert.strictEqual(created.method, 'POST');
      assert.strictEqual(created.url, 'https://api.airtable.com/v0/' + BASE + '/' + encodeURIComponent(TABLE));
      assert.strictEqual(created.body.typecast, true);
      assert.strictEqual(created.body.fields.Naam, 'Sanne de Wit');
      assert.strictEqual(created.body.fields.Telefoon, '0611122233');
      assert.strictEqual(created.body.fields['E-mail'], 'sanne.airtable@acme-holding.nl');
      assert.strictEqual(created.body.fields.Bericht, 'Graag contact over de beschikking van Acme Holding');
      assert.strictEqual(created.body.fields.Pagina, '/');
      assert.strictEqual(created.body.fields.Formulier, 'footer-form');
      assert.strictEqual(created.body.fields.Website, 'werkhervattingskas.nl');
      assert.strictEqual(created.body.fields.Status, 'Nieuw');
      assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(created.body.fields.Tijdstip), created.body.fields.Tijdstip);
      assert.strictEqual(created.headers.Authorization, 'Bearer ' + TOKEN);
      geenPiiInLogs('normale lead');
      geenLeadBestanden();

      fetchCalls = [];
      return post('/api/newsletter', {
        email: 'nieuws.airtable@acme-holding.nl',
        page: '/blog',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.92');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      var created = airtableCalls()[0];
      assert.ok(created, 'nieuwsbrief ging niet naar Airtable');
      assert.strictEqual(created.body.fields.Naam, 'nieuws.airtable@acme-holding.nl');
      assert.strictEqual(created.body.fields['E-mail'], 'nieuws.airtable@acme-holding.nl');
      assert.strictEqual(created.body.fields.Formulier, 'newsletter');
      assert.strictEqual(created.body.fields.Website, 'werkhervattingskas.nl');
      assert.strictEqual(created.body.fields.Status, 'Nieuw');
      assert.strictEqual(created.body.fields.Telefoon, undefined);
      geenPiiInLogs('nieuwsbrief');

      fetchCalls = [];
      var pdf = Buffer.from('%PDF-1.4 test').toString('base64');
      return post('/api/lead/notify', lead({
        source: 'beschikking-upload',
        message: 'Bestand: beschikking-geheim.pdf',
        attachmentFilename: 'beschikking-geheim.pdf',
        attachmentContent: pdf,
        attachmentContentType: 'application/pdf'
      }), '203.0.113.93');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      var calls = airtableCalls();
      assert.strictEqual(calls.length, 2, 'verwacht record plus bijlage-upload');
      assert.ok(calls[0].url.indexOf('https://api.airtable.com/v0/') === 0);
      assert.strictEqual(
        calls[1].url,
        'https://content.airtable.com/v0/' + BASE + '/recLEADTEST000001/' + encodeURIComponent('Bijlage') + '/uploadAttachment'
      );
      assert.strictEqual(calls[1].body.contentType, 'application/pdf');
      assert.strictEqual(calls[1].body.filename, 'beschikking-geheim.pdf');
      assert.strictEqual(calls[1].body.file, Buffer.from('%PDF-1.4 test').toString('base64'));
      geenLeadBestanden();
      geenPiiInLogs('bijlage');

      fetchCalls = [];
      beforeMail = mailCalls.length;
      return post('/api/lead/notify', lead({
        name: 'Test Persoon',
        email: 'test@example.com',
        phone: '0612345678'
      }), '203.0.113.94');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.notified, false);
      assert.strictEqual(mailCalls.length, beforeMail);
      assert.strictEqual(airtableCalls().length, 0, 'testlead ging naar Airtable');

      fetchCalls = [];
      return post('/api/lead/notify', lead({
        website: 'https://spam.example',
        email: 'spam.airtable@acme-holding.nl'
      }), '203.0.113.95');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(airtableCalls().length, 0, 'spamlead ging naar Airtable');
      assert.strictEqual(mailCalls.length, beforeMail);

      fetchCalls = [];
      return post('/api/newsletter', {
        email: 'spam-nieuws.airtable@acme-holding.nl',
        website: 'https://spam.example',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.96');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(airtableCalls().length, 0, 'spamnieuwsbrief ging naar Airtable');

      fetchMode = 'http';
      fetchCalls = [];
      logs = [];
      return post('/api/lead/notify', lead({
        email: 'sanne.fout.airtable@acme-holding.nl'
      }), '203.0.113.97');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.ok(airtableCalls().length >= 1);
      var joined = logs.join('\n');
      assert.ok(joined.indexOf('[airtable] schrijven mislukt') !== -1, joined);
      assert.ok(joined.indexOf('422') !== -1, joined);
      geenPiiInLogs('airtable 422');
      assert.strictEqual(joined.indexOf('sanne.fout.airtable@acme-holding.nl'), -1);

      fetchMode = 'network';
      fetchCalls = [];
      logs = [];
      return post('/api/leads', lead({
        email: 'sanne.net.airtable@acme-holding.nl'
      }), '203.0.113.98');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.ok(logs.join('\n').indexOf('netwerk') !== -1, logs.join('\n'));
      geenPiiInLogs('airtable netwerk');
      assert.strictEqual(logs.join('\n').indexOf('sanne.net.airtable@acme-holding.nl'), -1);

      process.env.AIRTABLE_ENABLED = 'false';
      fetchMode = 'ok';
      fetchCalls = [];
      return request('GET', '/health');
    })
    .then(function (res) {
      assert.strictEqual(res.json.airtable, false);
      return post('/api/lead/notify', lead({
        email: 'sanne.uit.airtable@acme-holding.nl'
      }), '203.0.113.99');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(airtableCalls().length, 0, 'AIRTABLE_ENABLED=false schreef toch');
      geenLeadBestanden();
      global.fetch = origFetch;
      console.log = origLog;
      console.error = origErr;
      console.log('airtable tests ok');
      server.close();
    })
    .catch(function (err) {
      global.fetch = origFetch;
      console.log = origLog;
      console.error = origErr;
      console.error(err);
      server.close();
      process.exit(1);
    });
});
