'use strict';

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var path = require('path');

var APEX = 'https://werkhervattingskas.nl';
var TARGET = '/blog/sectorale-whk-premie-2027';
var RETIRED = [
  '/blog/whk-premies-2027-wga-en-zw',
  '/blog/whk-premie-verwachtingen-2027'
];
var ANSWER = [
  'De gemiddelde WGA-premie voor 2027 is 1,07%',
  'Ziektewet-flexpremie is 0,60%',
  '€1.135.000',
  '€4.540.000',
  'loonsom van 2025',
  'https://www.uwv.nl/nl/premies-bedragen/whk-premie',
  'https://zoek.officielebekendmakingen.nl/stcrt-2026-24832.html'
];

function request(port, urlPath) {
  return new Promise(function (resolve, reject) {
    var req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: urlPath,
      method: 'GET'
    }, function (res) {
      var body = '';
      res.on('data', function (chunk) { body += chunk; });
      res.on('end', function () {
        resolve({ status: res.statusCode, headers: res.headers, body: body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function locationPath(header) {
  var value = Array.isArray(header) ? header[0] : header;
  assert.ok(value, 'location header');
  if (value.charAt(0) === '/') return value.split('?')[0];
  return new URL(value).pathname;
}

delete process.env.DATABASE_URL;
var app = require(path.join(__dirname, '..', 'server'));
var root = path.join(__dirname, '..');

var articleDir = path.join(root, 'content', 'articles');
fs.readdirSync(articleDir).forEach(function (file) {
  if (!file.endsWith('.md')) return;
  var text = fs.readFileSync(path.join(articleDir, file), 'utf8');
  RETIRED.forEach(function (href) {
    assert.ok(text.indexOf(href) === -1, file + ' still links ' + href);
  });
});

var html = fs.readFileSync(path.join(root, 'whk_verzuim.html'), 'utf8');
RETIRED.forEach(function (href) {
  assert.ok(html.indexOf(href) === -1, 'html still links ' + href);
  assert.ok(html.indexOf("slug: '" + href.slice(6) + "'") === -1, 'html still seeds ' + href);
});

var klasse = fs.readFileSync(path.join(articleDir, 'kleine-middelgrote-grote-werkgever-whk-2027.md'), 'utf8');
assert.ok(klasse.indexOf('](' + TARGET + ')') !== -1, 'grootteklasse should link to the target');
assert.ok(klasse.indexOf('1,07%') === -1, 'grootteklasse should not answer with 1,07%');
assert.ok(klasse.indexOf('0,60%') === -1, 'grootteklasse should not answer with 0,60%');
assert.ok(klasse.indexOf('updatedAt: 2026-12-08') !== -1, 'grootteklasse dateModified');

var server = app.listen(0, '127.0.0.1', function () {
  var port = server.address().port;
  Promise.all([
    request(port, RETIRED[0]),
    request(port, RETIRED[1]),
    request(port, TARGET),
    request(port, '/sitemap.xml'),
    request(port, '/llms.txt'),
    request(port, '/api/posts')
  ]).then(function (results) {
    var fromB = results[0];
    var fromC = results[1];
    var target = results[2];
    var sitemap = results[3];
    var llms = results[4];
    var posts = results[5];

    [fromB, fromC].forEach(function (res, i) {
      assert.strictEqual(res.status, 301, RETIRED[i] + ' status ' + res.status);
      assert.strictEqual(locationPath(res.headers.location), TARGET, RETIRED[i] + ' location');
    });

    assert.strictEqual(target.status, 200, 'target status');
    var bodyAt = target.body.indexOf('id="blogpost-body"');
    var h2 = target.body.indexOf('<h2>', bodyAt);
    assert.ok(bodyAt !== -1 && h2 > bodyAt, 'answer sits before the first h2');
    var intro = target.body.slice(bodyAt, h2);
    ANSWER.forEach(function (needle) {
      assert.ok(intro.indexOf(needle) !== -1, 'answer missing ' + needle);
    });
    assert.ok(target.body.indexOf('"dateModified": "2026-12-08"') !== -1, 'json-ld dateModified');
    RETIRED.forEach(function (href) {
      assert.ok(target.body.indexOf(href) === -1, 'target still links ' + href);
    });

    assert.strictEqual(sitemap.status, 200, 'sitemap');
    assert.ok(
      sitemap.body.indexOf('<loc>' + APEX + TARGET + '</loc><lastmod>2026-12-08</lastmod>') !== -1,
      'sitemap target lastmod'
    );
    RETIRED.forEach(function (href) {
      assert.ok(sitemap.body.indexOf('<loc>' + APEX + href + '</loc>') === -1, 'sitemap still lists ' + href);
    });

    assert.strictEqual(llms.status, 200, 'llms');
    assert.ok(llms.body.indexOf(APEX + TARGET) !== -1, 'llms keeps target');
    assert.ok(llms.body.indexOf('1,07%') !== -1, 'llms states the WGA average on the target');
    RETIRED.forEach(function (href) {
      assert.ok(llms.body.indexOf(href) === -1, 'llms still lists ' + href);
    });

    var live = JSON.parse(posts.body).map(function (post) { return post && post.slug; });
    RETIRED.forEach(function (href) {
      assert.ok(live.indexOf(href.slice(6)) === -1, 'api posts still lists ' + href);
    });
    assert.ok(live.indexOf('sectorale-whk-premie-2027') !== -1, 'api posts keeps target');

    console.log('premie 2027 canonical tests ok');
    server.close();
  }).catch(function (err) {
    console.error(err);
    server.close();
    process.exit(1);
  });
});
