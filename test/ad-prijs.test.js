'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var flow = require('../lib/chat-flow');
var root = path.join(__dirname, '..');

var FILES = [
  'whk_verzuim.html',
  'whk_checklist.html',
  'lib/chat-flow.js',
  'lib/vergelijkingstool.js',
  'lib/whk-advies.js',
  'scripts/chat-preview-server.js',
  'data/vergelijkingstool.json',
  'server.js'
];

var INGETROKKEN = /1\.191[,.]40|1191[,.]40|1\.099[,.]40|1099[,.]40/;
var AD_PRIJS = /1\.295|\b1295\b/g;
var AD_CONTEXT = /arbeidsdeskundig onderzoek|AD-onderzoek|ad_mkb|ad_standaard|ad_geregistreerd|tarief_ad_/i;
var LOONWAARDE = /loonwaarde|preventief onderzoek/i;
var VOORDEEL = /spoor 2-trajectprijs|van de AD-prijs af|spoor 2-combinatievoordeel/gi;

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function windows(text, re, span) {
  var out = [];
  var flags = re.flags.indexOf('g') === -1 ? re.flags + 'g' : re.flags;
  var scan = new RegExp(re.source, flags);
  var m;
  while ((m = scan.exec(text))) {
    out.push(text.slice(Math.max(0, m.index - span), Math.min(text.length, m.index + m[0].length + span)));
    if (m.index === scan.lastIndex) scan.lastIndex += 1;
  }
  return out;
}

FILES.forEach(function (rel) {
  var text = read(rel);
  assert.ok(!INGETROKKEN.test(text), rel + ' noemt een ingetrokken bedrag 1.191,40 of 1.099,40');
  windows(text, AD_PRIJS, 220).forEach(function (win) {
    if (AD_CONTEXT.test(win) && !LOONWAARDE.test(win)) {
      assert.fail(rel + ' noemt 1.295 of 1295 als AD-prijs: ' + win.replace(/\s+/g, ' ').slice(0, 280));
    }
  });
  windows(text, VOORDEEL, 420).forEach(function (win) {
    assert.ok(win.indexOf('afhankelijk van trajectprijs') !== -1, rel + ' noemt het spoor 2-voordeel zonder afhankelijk van trajectprijs: ' + win.replace(/\s+/g, ' ').slice(0, 280));
    assert.ok(/\btot\b/i.test(win), rel + ' noemt het spoor 2-voordeel zonder tot: ' + win.replace(/\s+/g, ' ').slice(0, 280));
  });
});

var html = read('whk_verzuim.html');
[
  'tools-view',
  'interventie-check-view',
  'vergelijk-interventies-view',
  'preventie-calculator-view',
  'wia-calc-view',
  'poortwachter-view',
  'subsidie-scan-view',
  'kalender-view',
  'premiehistorie-view',
  'whk-advies-view',
  'pricing-view'
].forEach(function (id) {
  var start = html.indexOf('id="' + id + '"');
  assert.ok(start !== -1, 'sectie ontbreekt: ' + id);
  var slice = html.slice(start, start + 40000);
  assert.ok(slice.indexOf('vanaf €1.095') !== -1, id + ' mist vanaf €1.095');
  assert.ok(slice.indexOf('afhankelijk van trajectprijs') !== -1, id + ' mist afhankelijk van trajectprijs');
  assert.ok(slice.indexOf('€ 1.195') !== -1, id + ' mist MKB groot');
});
assert.ok(html.indexOf('id="schadelast-form"') !== -1 && html.indexOf('schadelast-jump-target') !== -1, 'schadelasttool ontbreekt');
var schadelast = html.slice(html.indexOf('id="schadelast-jump-target"'), html.indexOf('id="schadelast-form"') + 2500);
assert.ok(schadelast.indexOf('vanaf €1.095') !== -1, 'schadelasttool mist de hoofdprijs');
assert.ok(html.indexOf('vanaf €1.095') !== -1, 'hoofdprijs vanaf €1.095 ontbreekt');
assert.ok(html.indexOf('Loonwaarde- of preventief onderzoek') !== -1 && html.indexOf('€ 1.295') !== -1, 'loonwaardeprijs ontbreekt');
assert.ok(html.indexOf('€ 1.599') !== -1 && html.indexOf('€ 899') !== -1 && html.indexOf('+€ 225') !== -1 && html.indexOf('+€ 195') !== -1, 'overige tarieven ontbreken op de kostenpagina');
assert.ok(html.indexOf('kosten-whk-bezwaar') === -1, 'onverwachte route kosten-whk-bezwaar');

var adHistory = [
  { role: 'user', content: 'Wat kost een arbeidsdeskundig onderzoek?' },
  { role: 'assistant', content: 'Eerst een vraag.' },
  { role: 'user', content: 'Het gaat om een arbeidsdeskundig onderzoek, MKB klein.' }
];
var adReply = flow.priceReply(adHistory, true);
assert.ok(adReply.indexOf('vanaf €1.095') !== -1, adReply);
assert.ok(adReply.indexOf('afhankelijk van trajectprijs') !== -1, adReply);
assert.ok(/\btot\b/.test(adReply), adReply);
assert.ok(!/1\.295|\b1295\b|1\.191|1\.099|1191[,.]40|1099[,.]40/.test(adReply), adReply);

var overig = flow.priceReply([{ role: 'user', content: 'Wat kost bezwaar?' }], false);
assert.ok(/loonwaarde- of preventief onderzoek/.test(overig) && /1\.295/.test(overig), overig);
assert.ok(/1\.599/.test(overig) && /\b599\b/.test(overig), overig);

console.log('ad-prijs tests ok');
