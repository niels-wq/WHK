'use strict';

// Formulierinzendingen gaan direct naar info@matchvermogen.nl.
// Er wordt niets lokaal bewaard, ook niet bij een mailfout.
// Logs bevatten geen persoonsgegevens.

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var path = require('path');

process.env.SPAM_HMAC_SECRET = 'lead-mail-test-secret';
process.env.JWT_SECRET = 'lead-mail-jwt-secret';
process.env.RESEND_API_KEY = 'test-resend-key';
delete process.env.DATABASE_URL;
delete process.env.LEAD_WEBHOOK_URL;
delete process.env.NOTIFICATION_EMAIL;
delete process.env.ADMIN_PASSWORD;

var spamGuard = require('../lib/spam-guard');
var mockResend = require('./mock-resend');
var mailCalls = mockResend.install();
var app = require('../server');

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
  return request('POST', urlPath, body, { 'X-Forwarded-For': ip || '203.0.113.80' });
}

function lead(extra) {
  return Object.assign({
    name: 'Sanne de Wit',
    phone: '0611122233',
    email: 'sanne.leadmail@acme-holding.nl',
    source: 'footer-form',
    message: 'Graag contact over de beschikking van Acme Holding',
    page: '/',
    whk_ts: spamGuard.issue(Date.now() - 5000)
  }, extra || {});
}

function geenPiiInLogs(label) {
  var joined = logs.join('\n');
  [
    'Sanne de Wit',
    'sanne.leadmail@acme-holding.nl',
    '0611122233',
    'Acme Holding',
    'Graag contact over de beschikking',
    'beschikking-geheim.pdf'
  ].forEach(function (stuk) {
    assert.strictEqual(joined.indexOf(stuk), -1, label + ' log bevat persoonsgegeven: ' + stuk);
  });
}

function geenLeadBestanden() {
  var root = path.join(__dirname, '..');
  ['leads.json', 'newsletter.json', 'data/leads.json', 'uploads'].forEach(function (rel) {
    assert.strictEqual(fs.existsSync(path.join(root, rel)), false, 'onverwacht leadbestand: ' + rel);
  });
}

var bron = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
assert.strictEqual(bron.indexOf("kvSet('leads'"), -1, 'server schrijft leads nog naar de database');
assert.strictEqual(bron.indexOf("kvSet('newsletter'"), -1, 'server schrijft nieuwsbrief nog naar de database');
assert.strictEqual(bron.indexOf('capturedLeads'), -1, 'server houdt nog een leadbuffer bij');
assert.ok(bron.indexOf('info@matchvermogen.nl') !== -1, 'vast mailadres ontbreekt');

var html = fs.readFileSync(path.join(__dirname, '..', 'whk_verzuim.html'), 'utf8');
assert.ok(html.indexOf("fetch(BACKEND_URL + '/api/lead/notify'") !== -1, 'formulieren posten niet meer naar notify');
assert.ok(html.indexOf('await saveLeads()') === -1, 'browser slaat leads nog op');
assert.ok(html.indexOf('info@matchvermogen.nl') !== -1, 'foutmelding noemt het mailboxadres niet');
assert.ok(html.indexOf('id="terugbel-form"') !== -1);
assert.ok(html.indexOf('id="newsletter-form"') !== -1);
assert.ok(html.indexOf('id="vgl-offerte"') !== -1);
assert.ok(html.indexOf('id="file-input"') !== -1);

var server = app.listen(0, '127.0.0.1', function () {
  Promise.resolve()
    .then(function () { return request('GET', '/'); })
    .then(function (res) {
      assert.strictEqual(res.status, 200);
      assert.ok(res.text.indexOf('id="terugbel-form"') !== -1, 'footerformulier ontbreekt');
      assert.ok(res.text.indexOf('niet lokaal opgeslagen') !== -1, 'privacy noemt geen lokale opslagstop');
      return post('/api/lead/notify', lead());
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.notified, true);
      assert.strictEqual(mailCalls.length, 1);
      assert.deepStrictEqual(mailCalls[0].to, ['info@matchvermogen.nl']);
      assert.ok(String(mailCalls[0].html).indexOf('sanne.leadmail@acme-holding.nl') !== -1);
      geenPiiInLogs('geslaagde lead');
      geenLeadBestanden();
      assert.strictEqual(app.capturedLeads, undefined);
      return post('/api/lead/notify', lead({
        source: 'beschikking-upload',
        message: 'Bestand: beschikking-geheim.pdf',
        attachmentFilename: 'beschikking-geheim.pdf',
        attachmentContent: Buffer.from('%PDF-1.4 test').toString('base64')
      }), '203.0.113.81');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200, res.text);
      var last = mailCalls[mailCalls.length - 1];
      assert.ok(last.attachments && last.attachments[0], 'bijlage ontbreekt in de mail');
      assert.strictEqual(last.attachments[0].filename, 'beschikking-geheim.pdf');
      geenLeadBestanden();
      geenPiiInLogs('upload');
      mailCalls.setFail(true);
      var beforeFail = mailCalls.length;
      return post('/api/leads', lead({
        email: 'sanne.fout@acme-holding.nl',
        message: 'Deze inzending mag nergens blijven staan'
      }), '203.0.113.82');
    })
    .then(function (res) {
      mailCalls.setFail(false);
      assert.strictEqual(res.status, 503, res.text);
      assert.strictEqual(res.json.ok, false);
      assert.ok(/info@matchvermogen\.nl/.test(res.json.error), res.json.error);
      geenLeadBestanden();
      geenPiiInLogs('mailfout');
      delete process.env.RESEND_API_KEY;
      return post('/api/newsletter', {
        email: 'nieuws.leadmail@acme-holding.nl',
        whk_ts: spamGuard.issue(Date.now() - 5000)
      }, '203.0.113.83');
    })
    .then(function (res) {
      process.env.RESEND_API_KEY = 'test-resend-key';
      assert.strictEqual(res.status, 503, res.text);
      assert.ok(/info@matchvermogen\.nl/.test(res.json.error), res.json.error);
      geenPiiInLogs('nieuwsbrief zonder mailconfig');
      return request('POST', '/api/auth/login', { password: 'verander-dit' });
    })
    .then(function (login) {
      assert.strictEqual(login.status, 200, login.text);
      var token = login.json.token;
      return request('GET', '/api/leads', null, { Authorization: 'Bearer ' + token }).then(function (res) {
        assert.strictEqual(res.status, 200, res.text);
        assert.deepStrictEqual(res.json, []);
        return request('PUT', '/api/leads', [{ name: 'Mag niet' }], { Authorization: 'Bearer ' + token });
      });
    })
    .then(function (res) {
      assert.strictEqual(res.status, 410, res.text);
      assert.strictEqual(res.json.stored, false);
      console.log = origLog;
      console.error = origErr;
      console.log('lead-mail tests ok');
      server.close();
    })
    .catch(function (err) {
      console.log = origLog;
      console.error = origErr;
      console.error(err);
      server.close();
      process.exit(1);
    });
});
