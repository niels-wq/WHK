'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var html = fs.readFileSync(path.join(__dirname, '..', 'whk_verzuim.html'), 'utf8');

var heroAt = html.indexOf('<section class="hero">');
assert.ok(heroAt !== -1, 'homepage mist de hero');
var heroEnd = html.indexOf('</section>', heroAt);
assert.ok(heroEnd > heroAt, 'hero-sectie is niet afgesloten');
var hero = html.slice(heroAt, heroEnd);

var rowAt = hero.indexOf('<div class="fout-row">');
assert.ok(rowAt !== -1, 'hero mist de rij met fout-chips');
var captionMark = hero.indexOf('fout-caption', rowAt);
assert.ok(captionMark > rowAt, 'hero mist het bijschrift onder de chips');
var row = hero.slice(rowAt, captionMark);

var chips = row.match(/<div class="fout-chip(?: bad)?"><\/div>/g) || [];
var bad = row.match(/<div class="fout-chip bad"><\/div>/g) || [];
assert.strictEqual(chips.length, 10, 'de hero-rij moet 10 chips bevatten');
assert.ok(bad.length > 0, 'de hero bevat geen enkele .fout-chip.bad, de rij oogt leeg');
assert.strictEqual(bad.length, 7, 'de oorspronkelijke verhouding is 7 chips met bad');
assert.strictEqual(chips.length - bad.length, 3, 'drie chips blijven zonder kruis');

var chipRule = html.match(/\.fout-chip\{[^}]+\}/);
assert.ok(chipRule, 'CSS voor .fout-chip ontbreekt');
assert.ok(/width:\s*18px/.test(chipRule[0]), '.fout-chip heeft geen breedte');
assert.ok(/height:\s*24px/.test(chipRule[0]), '.fout-chip heeft geen hoogte');
assert.ok(/border:[^;}]*solid/.test(chipRule[0]), '.fout-chip heeft geen rand');

var badRule = html.match(/\.fout-chip\.bad\{[^}]+\}/);
assert.ok(badRule, 'CSS voor .fout-chip.bad ontbreekt');
assert.ok(/background:\s*var\(--risk\)/.test(badRule[0]), '.fout-chip.bad is niet rood');

var crossRule = html.match(/\.fout-chip\.bad::after\{[^}]+\}/);
assert.ok(crossRule, 'CSS voor het kruis op .fout-chip.bad ontbreekt');
assert.ok(/content:\s*'×'/.test(crossRule[0]), 'het kruis op .fout-chip.bad wordt niet getoond');
assert.ok(/display:\s*flex/.test(crossRule[0]), 'het kruis wordt niet gecentreerd');

var captionAt = hero.indexOf('class="fout-caption"');
assert.ok(captionAt !== -1, 'hero mist het bijschrift');
var caption = hero.slice(captionAt, hero.indexOf('</p>', captionAt));
assert.ok(caption.indexOf('WHK-beschikkingen kunnen fouten bevatten') !== -1, 'bijschrift is gewijzigd');
assert.ok(!/\d+\s+van de\s+10/.test(caption), 'het bijschrift mag geen verhouding claimen');

console.log('hero fout-chips tests ok');
