'use strict';

// Publieke pagina's doen zonder login geen beheer-API-calls.
// GET /api/posts en GET /api/categories blijven (publieke inhoud, 200).
// Lead en nieuwsbrief gaan via POST en mogen geen 401 geven.

var assert = require('assert');
var http = require('http');
var fs = require('fs');
var os = require('os');
var path = require('path');
var childProcess = require('child_process');
var policy = require('../lib/public-request-policy');

delete process.env.DATABASE_URL;
process.env.RESEND_API_KEY = 'test-resend-key';
delete process.env.CHAT_WIDGET_ENABLED;
delete process.env.XAI_API_KEY;
delete process.env.NOTIFICATION_EMAIL;

var mockResend = require('./mock-resend');
mockResend.install();
var app = require('../server');

function request(method, urlPath, body) {
  return new Promise(function (resolve, reject) {
    var payload = body ? JSON.stringify(body) : '';
    var addr = server.address();
    var req = http.request({
      hostname: '127.0.0.1',
      port: addr.port,
      path: urlPath,
      method: method,
      headers: body ? {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      } : {}
    }, function (res) {
      var data = '';
      res.on('data', function (c) { data += c; });
      res.on('end', function () { resolve({ status: res.statusCode, body: data }); });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function assertNoClientSecret(html, label) {
  assert.ok(!/var\s+ADMIN_PASSWORD\s*=\s*['"][^'"]+['"]/.test(html), label + ' bevat een client-wachtwoord');
  assert.ok(html.indexOf("Authorization': 'Bearer ' +") !== -1 || html.indexOf('Bearer ') !== -1, label + ' mist de dynamische bearer');
  var stripped = html.replace(/data:image\/[^"]+/g, '');
  assert.ok(!/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./.test(stripped), label + ' bevat een JWT');
  assert.ok(!/sk-ant-api\d{2}-[A-Za-z0-9]{8,}/.test(stripped), label + ' bevat een API-sleutel');
  assert.ok(html.indexOf('function adminSessionActive') !== -1, label + ' mist de sessiecheck');
  assert.ok(html.indexOf('PUBLIC_READ_KEYS') !== -1, label + ' mist de publieke leeslijst');
}

function assertLoadCalls(calls, label) {
  assert.ok(calls.length >= 1, label + ' deed geen API-call (blog/posts verwacht)');
  calls.forEach(function (c) {
    var key = c.method + ' ' + c.path;
    assert.ok(!policy.isAdminApiRequest(c.method, c.path), label + ' deed een admin-call: ' + key + ' status ' + c.status);
    assert.ok(
      c.method === 'GET' && (c.path === '/api/posts' || c.path === '/api/categories'),
      label + ' deed een onverwachte API-call bij laden: ' + key
    );
    assert.notStrictEqual(c.status, 401, label + ' kreeg 401 op ' + key);
    assert.strictEqual(c.status, 200, label + ' ' + key + ' status ' + c.status);
  });
  assert.ok(calls.some(function (c) { return c.path === '/api/posts'; }), label + ' laadde /api/posts niet');
  assert.ok(calls.some(function (c) { return c.path === '/api/categories'; }), label + ' laadde /api/categories niet');
}

function getText(url) {
  return new Promise(function (resolve, reject) {
    http.get(url, function (res) {
      var data = '';
      res.on('data', function (c) { data += c; });
      res.on('end', function () { resolve(data); });
    }).on('error', reject);
  });
}

function launchChrome(userDir) {
  var bin = process.env.CHROME_PATH || 'google-chrome';
  var proc = childProcess.spawn(bin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--no-first-run',
    '--user-data-dir=' + userDir,
    '--remote-debugging-port=0',
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise(function (resolve, reject) {
    var buf = '';
    var timer = setTimeout(function () {
      reject(new Error('Chrome gaf geen debug-poort. ' + buf.slice(0, 400)));
    }, 20000);
    proc.stderr.on('data', function (chunk) {
      buf += chunk.toString();
      var m = buf.match(/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ proc: proc, port: m[1] });
      }
    });
    proc.on('error', function (err) {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

var server = app.listen(0, '127.0.0.1', function () {
  var userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whk-chrome-'));
  var chrome = null;
  var failures = [];

  function fail(err) {
    console.error(err);
    failures.push(err);
  }

  Promise.resolve()
    .then(function () { return request('GET', '/'); })
    .then(function (res) {
      assert.strictEqual(res.status, 200);
      assertNoClientSecret(res.body, 'homepage');
      return request('GET', '/blog/bezwaar-maken-bij-het-uwv');
    })
    .then(function (res) {
      assert.strictEqual(res.status, 200);
      assertNoClientSecret(res.body, 'blog');
      assert.strictEqual(policy.isAdminApiRequest('GET', '/api/leads'), true);
      assert.strictEqual(policy.isAdminApiRequest('PUT', '/api/posts'), true);
      assert.strictEqual(policy.isAdminApiRequest('PUT', '/api/categories'), true);
      assert.strictEqual(policy.isAdminApiRequest('GET', '/api/settings/ga4id'), true);
      assert.strictEqual(policy.isAdminApiRequest('GET', '/api/analytics/summary'), true);
      assert.strictEqual(policy.isAdminApiRequest('GET', '/api/log'), true);
      assert.strictEqual(policy.isAdminApiRequest('GET', 'https://whk-production.up.railway.app/api/newsletter'), true);
      assert.strictEqual(policy.isAdminApiRequest('POST', '/api/newsletter'), false);
      assert.strictEqual(policy.isAdminApiRequest('POST', '/api/lead/notify'), false);
      assert.strictEqual(policy.isAdminApiRequest('GET', '/api/posts'), false);
      assert.strictEqual(policy.isAdminApiRequest('GET', '/api/categories'), false);
      return launchChrome(userDir);
    })
    .then(function (launched) {
      chrome = launched;
      return getText('http://127.0.0.1:' + chrome.port + '/json/version');
    })
    .then(function (raw) {
      var ver = JSON.parse(raw);
      var ws = new WebSocket(ver.webSocketDebuggerUrl);
      var pending = new Map();
      var nextId = 0;
      function send(method, params) {
        var id = ++nextId;
        return new Promise(function (resolve, reject) {
          pending.set(id, { resolve: resolve, reject: reject });
          ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
        });
      }
      ws.onmessage = function (ev) {
        var msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
          var waiter = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
          else waiter.resolve(msg.result);
        }
      };
      return new Promise(function (resolve, reject) {
        ws.onopen = function () { resolve(send); };
        ws.onerror = reject;
      }).then(function (send) {
        return send('Target.createTarget', { url: 'about:blank' }).then(function (created) {
          return getText('http://127.0.0.1:' + chrome.port + '/json/list').then(function (listRaw) {
            var list = JSON.parse(listRaw);
            var page = list.filter(function (t) { return t.id === created.targetId; })[0];
            if (!page) throw new Error('Chrome-tab niet gevonden');
            return page.webSocketDebuggerUrl;
          });
        });
      });
    })
    .then(function (pageWsUrl) {
      var pws = new WebSocket(pageWsUrl);
      var pending = new Map();
      var nextId = 0;
      var calls = [];
      var inflight = 0;
      var loaded = false;
      var pageErrors = [];
      function send(method, params) {
        var id = ++nextId;
        return new Promise(function (resolve, reject) {
          pending.set(id, { resolve: resolve, reject: reject });
          pws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
        });
      }
      pws.onmessage = function (ev) {
        var msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
          var waiter = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
          else waiter.resolve(msg.result);
          return;
        }
        if (!msg.method) return;
        if (msg.method === 'Page.loadEventFired') loaded = true;
        if (msg.method === 'Runtime.exceptionThrown') {
          var desc = msg.params && msg.params.exceptionDetails && msg.params.exceptionDetails.text;
          pageErrors.push(desc || 'exception');
        }
        if (msg.method === 'Network.requestWillBeSent') {
          var req = msg.params.request;
          var pathName = policy.pathname(req.url);
          if (pathName.indexOf('/api/') === 0) {
            inflight += 1;
            calls.push({
              id: msg.params.requestId,
              method: String(req.method || 'GET').toUpperCase(),
              path: pathName,
              status: 0
            });
          }
        }
        if (msg.method === 'Network.responseReceived') {
          var respPath = policy.pathname(msg.params.response.url);
          if (respPath.indexOf('/api/') === 0) {
            for (var i = calls.length - 1; i >= 0; i--) {
              if (calls[i].id === msg.params.requestId && calls[i].status === 0) {
                calls[i].status = msg.params.response.status;
                break;
              }
            }
          }
        }
        if (msg.method === 'Network.loadingFinished' || msg.method === 'Network.loadingFailed') {
          var known = calls.some(function (c) { return c.id === msg.params.requestId; });
          if (known && inflight > 0) inflight -= 1;
        }
      };
      function settle(quietMs, maxMs) {
        var start = Date.now();
        var quietAt = 0;
        return new Promise(function (resolve, reject) {
          (function tick() {
            if (!loaded) {
              if (Date.now() - start > maxMs) return reject(new Error('pagina laadde niet'));
              return setTimeout(tick, 50);
            }
            if (inflight === 0) {
              if (!quietAt) quietAt = Date.now();
              if (Date.now() - quietAt >= quietMs) return resolve();
            } else {
              quietAt = 0;
            }
            if (Date.now() - start > maxMs) {
              return reject(new Error('netwerk bleef bezig (' + inflight + '): ' + calls.map(function (c) {
                return c.method + ' ' + c.path + ' ' + c.status;
              }).join(', ')));
            }
            setTimeout(tick, 50);
          })();
        });
      }
      var origin = 'http://127.0.0.1:' + server.address().port;
      return new Promise(function (resolve, reject) {
        pws.onopen = function () { resolve(); };
        pws.onerror = reject;
      }).then(function () {
        return send('Network.enable').then(function () { return send('Page.enable'); }).then(function () { return send('Runtime.enable'); });
      }).then(function () {
        loaded = false;
        calls.length = 0;
        return send('Page.navigate', { url: origin + '/' }).then(function () { return settle(1200, 25000); }).then(function () {
          assertLoadCalls(calls.slice(), 'homepage');
        });
      }).then(function () {
        loaded = false;
        var from = calls.length;
        return send('Page.navigate', { url: origin + '/blog/bezwaar-maken-bij-het-uwv' }).then(function () { return settle(1200, 25000); }).then(function () {
          assertLoadCalls(calls.slice(from), 'blog');
        });
      }).then(function () {
        loaded = false;
        var from = calls.length;
        return send('Page.navigate', { url: origin + '/admin' }).then(function () { return settle(1200, 25000); }).then(function () {
          assertLoadCalls(calls.slice(from), 'admin-login');
        });
      }).then(function () {
        loaded = false;
        var from = calls.length;
        return send('Page.navigate', { url: origin + '/' }).then(function () { return settle(800, 25000); }).then(function () {
          return send('Runtime.evaluate', {
            expression: "(function(){ var email=document.getElementById('nl-email'); var form=document.getElementById('newsletter-form'); if(!email||!form) return 'missing-nl'; email.value='nieuwsbrief-check@matchvermogen.nl'; form.requestSubmit(); var naam=document.getElementById('fb-naam'); var tel=document.getElementById('fb-tel'); var lead=document.getElementById('terugbel-form'); if(!naam||!tel||!lead) return 'missing-lead'; naam.value='Ans de Boer'; tel.value='0687654321'; lead.requestSubmit(); return 'ok'; })()",
            returnByValue: true
          });
        }).then(function (evaled) {
          assert.strictEqual(evaled.result.value, 'ok', 'formulieren ontbreken op de homepage');
          return settle(800, 15000).then(function () {
            var fresh = calls.slice(from).filter(function (c) {
              return c.method === 'POST';
            });
            var paths = fresh.map(function (c) { return c.method + ' ' + c.path + ' ' + c.status; });
            var nl = fresh.filter(function (c) { return c.path === '/api/newsletter'; })[0];
            var lead = fresh.filter(function (c) { return c.path === '/api/lead/notify' || c.path === '/api/leads'; })[0];
            assert.ok(nl, 'nieuwsbrief deed geen POST. Gezien: ' + paths.join(', '));
            assert.ok(lead, 'leadformulier deed geen POST. Gezien: ' + paths.join(', '));
            assert.notStrictEqual(nl.status, 401, 'nieuwsbrief POST gaf 401');
            assert.notStrictEqual(lead.status, 401, 'lead POST gaf 401');
            assert.strictEqual(nl.status, 200, 'nieuwsbrief POST status ' + nl.status);
            assert.strictEqual(lead.status, 200, 'lead POST status ' + lead.status);
            fresh.forEach(function (c) {
              assert.ok(!policy.isAdminApiRequest(c.method, c.path), 'formulier deed een admin-call: ' + c.method + ' ' + c.path);
            });
            calls.slice(from).forEach(function (c) {
              if (c.method === 'PUT' || policy.isAdminApiRequest(c.method, c.path)) {
                throw new Error('na verzenden alsnog een admin-call: ' + c.method + ' ' + c.path + ' ' + c.status);
              }
            });
          });
        });
      }).then(function () {
        var password = process.env.ADMIN_PASSWORD || 'verander-dit';
        return request('POST', '/api/auth/login', { password: password }).then(function (res) {
          assert.strictEqual(res.status, 200, 'admin-login op de testserver faalde');
          var token = JSON.parse(res.body).token;
          assert.ok(token, 'login gaf geen token');
          loaded = false;
          var from = calls.length;
          return send('Runtime.evaluate', {
            expression: 'sessionStorage.setItem("_rwt", ' + JSON.stringify(token) + ')',
            returnByValue: true
          }).then(function () {
            return send('Page.navigate', { url: origin + '/' });
          }).then(function () {
            return settle(1200, 25000);
          }).then(function () {
            var fresh = calls.slice(from);
            function find(method, path) {
              return fresh.filter(function (c) { return c.method === method && c.path === path; })[0];
            }
            var verify = find('POST', '/api/auth/verify');
            var leads = find('GET', '/api/leads');
            var webhook = find('GET', '/api/settings/webhook_url');
            var summary = fresh.map(function (c) { return c.method + ' ' + c.path + ' ' + c.status; }).join(', ');
            assert.ok(verify, 'ingelogde beheerder verifieerde de sessie niet. ' + summary);
            assert.strictEqual(verify.status, 200, 'verify status ' + verify.status);
            assert.ok(leads, 'ingelogde beheerder laadde /api/leads niet. ' + summary);
            assert.strictEqual(leads.status, 200, 'leads status ' + leads.status);
            assert.ok(webhook, 'ingelogde beheerder laadde de webhook-instelling niet. ' + summary);
            assert.strictEqual(webhook.status, 200, 'webhook status ' + webhook.status);
            fresh.forEach(function (c) {
              assert.notStrictEqual(c.status, 401, 'ingelogde beheerder kreeg 401 op ' + c.method + ' ' + c.path);
            });
          });
        });
      }).then(function () {
        var bad = pageErrors.filter(function (t) { return /ReferenceError|SyntaxError|is not defined/.test(t); });
        assert.deepStrictEqual(bad, [], 'pagina-fouten: ' + bad.join(' | '));
      });
    })
    .then(function () {
      console.log('public-admin-calls tests ok');
      if (chrome) chrome.proc.kill('SIGKILL');
      server.close();
      fs.rmSync(userDir, { recursive: true, force: true });
    })
    .catch(function (err) {
      fail(err);
      if (chrome) chrome.proc.kill('SIGKILL');
      server.close();
      try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) {}
      process.exit(1);
    });
});
