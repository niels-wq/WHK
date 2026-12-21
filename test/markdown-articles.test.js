'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var dir = path.join(__dirname, '..', 'content', 'articles');
var NEW_SLUGS = [
  'no-riskpolis-7-checkpunten-voor-whk-beschikking',
  'whk-beschikking-lezen-in-10-minuten',
  'erd-2027-aanvragen-voor-2-oktober',
  'lkv-deadlines-kalender-werkgever',
  'zw-eigenrisicodrager-checklist',
  'kleine-middelgrote-grote-werkgever-whk-2027',
  'wia-herstelactie-en-60-plusmaatregel-werkgevers',
  'ziektewet-flexpremie-2027-negatief-vermogen',
  'loondoorbetaling-bij-ziekte-scenarios-mkb',
  'correctiefactor-whk-onvolledige-periode',
  'jaareinde-checklist-whk-voor-31-december',
  'sectorale-whk-premie-2027',
  'bezwaar-wia-besluit-werkgever',
  'kabinetsplannen-re-integratiemarkt',
  'loonsanctie-spoor-2-rechtspraak',
  'spoor-2-en-bezwaar-werkgever',
  'herbeoordeling-wia-wachttijd-dwangsom'
];
var ROUND_SLUGS = [
  'kleine-middelgrote-grote-werkgever-whk-2027',
  'wia-herstelactie-en-60-plusmaatregel-werkgevers',
  'ziektewet-flexpremie-2027-negatief-vermogen'
];
var OCT12_SLUGS = [
  'loondoorbetaling-bij-ziekte-scenarios-mkb'
];
var OCT19_SLUGS = [
  'correctiefactor-whk-onvolledige-periode'
];
var JAAR_SLUGS = [
  'jaareinde-checklist-whk-voor-31-december'
];
var PILLAR_SLUGS = [
  'compensatie-transitievergoeding-na-2-jaar-ziekte'
];
var BACKLINKS = {
  'kleine-middelgrote-grote-werkgever-whk-2027': [
    'whk-beschikking-lezen-in-10-minuten.md'
  ],
  'wia-herstelactie-en-60-plusmaatregel-werkgevers': [
    'sectorale-whk-premie-2027.md',
    'uwv-herbeoordeling-2026.md'
  ],
  'ziektewet-flexpremie-2027-negatief-vermogen': [
    'sectorale-whk-premie-2027.md',
    'zw-eigenrisicodrager-checklist.md'
  ],
  'loondoorbetaling-bij-ziekte-scenarios-mkb': [
    'uwv-herbeoordeling-2026.md'
  ],
  'correctiefactor-whk-onvolledige-periode': [
    'sectorale-whk-premie-2027.md',
    'whk-premieverhoging-na-een-wga-instroom-rekenvoorbeeld-mkb.md'
  ],
  'jaareinde-checklist-whk-voor-31-december': [
    'lkv-deadlines-kalender-werkgever.md',
    'no-riskpolis-7-checkpunten-voor-whk-beschikking.md',
    'whk-beschikking-lezen-in-10-minuten.md'
  ],
  'sectorale-whk-premie-2027': [
    'kleine-middelgrote-grote-werkgever-whk-2027.md'
  ],
  'wga-lasten-herbeoordeling-urenbeperking': [
    'uwv-herbeoordeling-2026.md',
    'bezwaar-maken-bij-het-uwv.md'
  ],
  'bezwaar-wia-besluit-werkgever': [
    'bezwaar-maken-bij-het-uwv.md'
  ],
  'kabinetsplannen-re-integratiemarkt': [
    'loondoorbetaling-bij-ziekte-scenarios-mkb.md'
  ],
  'loonsanctie-spoor-2-rechtspraak': [
    'wia-herstelactie-en-60-plusmaatregel-werkgevers.md'
  ],
  'spoor-2-en-bezwaar-werkgever': [
    'bezwaar-maken-bij-het-uwv.md'
  ],
  'herbeoordeling-wia-wachttijd-dwangsom': [
    'uwv-herbeoordeling-2026.md'
  ]
};
var REQUIRED_LINKS = [
  'https://werkhervattingskas.nl/tools/wia-calculator',
  'https://werkhervattingskas.nl/tools/premiehistorie',
  'https://werkhervattingskas.nl/beschikking-uitleg',
  'https://werkhervattingskas.nl/faq'
];

function parseFrontmatter(raw) {
  var m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  var meta = {};
  m[1].split(/\r?\n/).forEach(function (line) {
    var i = line.indexOf(':');
    if (i === -1) return;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  return { meta: meta, body: m[2].trim() };
}

var files = fs.readdirSync(dir).filter(function (f) {
  return f.endsWith('.md') && f.toLowerCase() !== 'readme.md';
});
assert.ok(files.length >= 9, 'expected existing plus new markdown articles');

var slugs = [];
var allNewBodies = '';
files.forEach(function (file) {
  var parsed = parseFrontmatter(fs.readFileSync(path.join(dir, file), 'utf8'));
  assert.ok(parsed && parsed.meta.title, file + ' missing frontmatter title');
  var slug = parsed.meta.slug || file.replace(/\.md$/, '');
  slugs.push(slug);
  assert.strictEqual(file, slug + '.md', file + ' should match slug');
  assert.ok(parsed.meta.description, file + ' missing description');
  assert.ok(parsed.meta.description.length <= 170, file + ' description too long');
  assert.ok(parsed.meta.publishedAt, file + ' missing publishedAt');
  assert.ok((parsed.body.match(/^## /gm) || []).length >= 4, file + ' needs FAQ-style H2s');
  assert.ok(parsed.body.indexOf('www.werkhervattingskas.nl') === -1, file + ' must use apex URLs');
  assert.ok(parsed.body.indexOf('calendly.com') === -1, file + ' must not hard-code Calendly');
  if (NEW_SLUGS.indexOf(slug) !== -1) {
    assert.ok(parsed.body.indexOf('\u2014') === -1, file + ' must not use em dashes');
    assert.ok(parsed.body.indexOf('\u2013') === -1, file + ' must not use en dashes');
    assert.ok(!/no cure no pay/i.test(parsed.body), file + ' must not claim no cure no pay');
    assert.ok(parsed.body.indexOf('47.000') === -1, file + ' must not claim €47.000');
    assert.ok(parsed.body.indexOf('Gratis WHK-beschikking check') !== -1, file + ' missing soft CTA');
    allNewBodies += parsed.body;
  }
  if (JAAR_SLUGS.indexOf(slug) !== -1) {
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-10-19', file + ' publishedAt');
    assert.ok(parsed.meta.updatedAt === '2026-10-19', file + ' updatedAt');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' missing FAQ heading');
    assert.ok((parsed.body.match(/^\*\*.+\?\*\*/gm) || []).length >= 3, file + ' FAQ questions');
    assert.ok(parsed.body.indexOf('https://download.belastingdienst.nl/belastingdienst/docs/handboek-loonheffingen-lh0221t61fd.pdf') !== -1, file + ' missing handboek');
    assert.ok(parsed.body.indexOf('https://zoek.officielebekendmakingen.nl/stcrt-2026-24832.html') !== -1, file + ' missing staatscourant');
    assert.ok(parsed.body.indexOf('https://www.uwv.nl/nl/no-riskpolis') !== -1, file + ' missing no-risk source');
    assert.ok(parsed.body.indexOf('https://www.uwv.nl/nl/loonkostenvoordeel/doelgroepverklaring-lkv-aanvragen') !== -1, file + ' missing LKV source');
    assert.ok(parsed.body.indexOf('6 weken') !== -1, file + ' missing bezwaartermijn');
    assert.ok(parsed.body.indexOf('3 maanden') !== -1, file + ' missing LKV-termijn');
    assert.ok(parsed.body.indexOf('31 januari 2027') !== -1, file + ' missing aangiftedatum');
    assert.ok(parsed.body.indexOf('erd-partneradvies') === -1, file + ' must not link ERD advice');
    assert.ok(parsed.body.indexOf('8 van de 10') === -1, file + ' must not claim 8 van de 10');
    [
      'https://werkhervattingskas.nl/tools/jaarkalender',
      'https://werkhervattingskas.nl/beschikking-uitleg',
      'https://werkhervattingskas.nl/diensten/whk-controle',
      'https://werkhervattingskas.nl/faq',
      '/blog/lkv-deadlines-kalender-werkgever',
      '/blog/whk-beschikking-controleren-fouten-loonsom',
      '/blog/no-risk-polis-check-stappenplan-2026',
      '/blog/sectorale-whk-premie-2027',
      '/blog/correctiefactor-whk-onvolledige-periode',
      '/blog/kleine-middelgrote-grote-werkgever-whk-2027',
      '/blog/bezwaar-maken-bij-het-uwv'
    ].forEach(function (href) {
      assert.ok(parsed.body.indexOf(href) !== -1, file + ' missing link ' + href);
    });
  }
  if (OCT19_SLUGS.indexOf(slug) !== -1) {
    assert.ok(parsed.meta.title.length >= 50 && parsed.meta.title.length <= 60, file + ' title length ' + parsed.meta.title.length);
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-10-19', file + ' publishedAt');
    assert.ok(parsed.meta.updatedAt === '2026-10-19', file + ' updatedAt');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' missing FAQ heading');
    assert.ok((parsed.body.match(/^\*\*.+\?\*\*/gm) || []).length >= 3, file + ' FAQ questions');
    assert.ok(parsed.body.indexOf('https://zoek.officielebekendmakingen.nl/stcrt-2026-24832.html') !== -1, file + ' missing staatscourant');
    assert.ok(parsed.body.indexOf('5,00') !== -1 && parsed.body.indexOf('2,00') !== -1, file + ' missing factors');
    var internal = [
      'https://werkhervattingskas.nl/tools/wia-calculator',
      'https://werkhervattingskas.nl/tools/premiehistorie',
      'https://werkhervattingskas.nl/beschikking-uitleg',
      'https://werkhervattingskas.nl/diensten/whk-controle',
      'https://werkhervattingskas.nl/faq',
      '/blog/'
    ].filter(function (href) { return parsed.body.indexOf(href) !== -1; });
    assert.ok(internal.length >= 3, file + ' needs at least 3 internal links, got ' + internal.length);
  }
  if (OCT12_SLUGS.indexOf(slug) !== -1) {
    assert.ok(parsed.meta.title.length >= 50 && parsed.meta.title.length <= 60, file + ' title length ' + parsed.meta.title.length);
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-10-12', file + ' publishedAt');
    assert.ok(parsed.meta.updatedAt === '2026-10-12', file + ' updatedAt');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' missing FAQ heading');
    assert.ok((parsed.body.match(/^\*\*.+\?\*\*/gm) || []).length >= 3, file + ' FAQ questions');
    assert.ok(parsed.body.indexOf('https://www.eerstekamer.nl/behandeling/20260908/brief_regering_inventarisatie/info') !== -1, file + ' missing kamerbrief');
    assert.ok(parsed.body.indexOf('104 weken') !== -1, file + ' missing 104 weken');
  }
  if (ROUND_SLUGS.indexOf(slug) !== -1) {
    assert.ok(parsed.meta.title.length >= 50 && parsed.meta.title.length <= 60, file + ' title length ' + parsed.meta.title.length);
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-10-05', file + ' publishedAt');
    var roundUpdated = slug === 'kleine-middelgrote-grote-werkgever-whk-2027' ? '2026-12-08' : '2026-10-05';
    assert.ok(parsed.meta.updatedAt === roundUpdated, file + ' updatedAt');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' missing FAQ heading');
    assert.ok((parsed.body.match(/^\*\*.+\?\*\*/gm) || []).length >= 3, file + ' FAQ questions');
    var internal = [
      'https://werkhervattingskas.nl/tools/wia-calculator',
      'https://werkhervattingskas.nl/tools/premiehistorie',
      'https://werkhervattingskas.nl/beschikking-uitleg',
      'https://werkhervattingskas.nl/diensten',
      'https://werkhervattingskas.nl/faq',
      '/blog/'
    ].filter(function (href) { return parsed.body.indexOf(href) !== -1; });
    assert.ok(internal.length >= 3, file + ' needs at least 3 internal links, got ' + internal.length);
  }
  if (PILLAR_SLUGS.indexOf(slug) !== -1) {
    assert.ok(parsed.meta.title.length >= 50 && parsed.meta.title.length <= 60, file + ' title length ' + parsed.meta.title.length);
    assert.ok(parsed.meta.title.indexOf('Compensatie transitievergoeding aanvragen') === 0, file + ' keyword near start');
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-10-05', file + ' publishedAt stays the original date');
    assert.ok(parsed.meta.updatedAt === '2026-11-02', file + ' updatedAt');
    assert.ok(parsed.body.indexOf('1 januari 2028') !== -1, file + ' postponement date');
    assert.ok(parsed.body.indexOf('€ 98.000') !== -1, file + ' previous maximum');
    assert.ok(parsed.body.indexOf('\u2014') === -1 && parsed.body.indexOf('\u2013') === -1, file + ' dashes');
    assert.ok(!/no cure no pay/i.test(parsed.body), file + ' no cure no pay');
    assert.ok(parsed.body.indexOf('47.000') === -1, file + ' 47.000');
    assert.ok(parsed.body.indexOf('8 van de 10') === -1, file + ' 8 van de 10');
    assert.ok(parsed.body.indexOf('erd-partneradvies') === -1, file + ' ERD sales link');
    assert.ok(parsed.body.indexOf('tel:') === -1, file + ' tel link');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' FAQ heading');
    var faqQs = parsed.body.match(/^\*\*.+\?\*\*/gm) || [];
    assert.ok(faqQs.length >= 4 && faqQs.length <= 6, file + ' FAQ count ' + faqQs.length);
    assert.ok((parsed.body.match(/^\d+\. /gm) || []).length >= 6, file + ' numbered steps');
    assert.ok(parsed.body.indexOf('| Stuk |') !== -1 && parsed.body.indexOf('| Situatie |') !== -1, file + ' tables');
    assert.ok(parsed.body.indexOf('€ 102.000') !== -1, file + ' 2026 maximum');
    assert.ok(parsed.body.indexOf('6 maanden') !== -1, file + ' deadline');
    assert.ok(parsed.body.indexOf('8 weken') !== -1, file + ' decision term');
    assert.ok(parsed.body.indexOf('5 werkdagen') !== -1, file + ' payment term');
    assert.ok(parsed.body.indexOf('6 weken') !== -1, file + ' bezwaar term');
    assert.ok(parsed.body.indexOf('13 weken') !== -1, file + ' bezwaar decision');
    assert.ok(parsed.body.indexOf('20%') !== -1, file + ' partial dismissal');
    [
      'https://www.uwv.nl/nl/ontslag/compensatie-transitievergoeding-langdurige-arbeidsongeschiktheid',
      'https://www.uwv.nl/en/employers/forms/applying-for-dismissal-pay-compensation-in-the-event-of-occupational-disability',
      'https://www.rijksoverheid.nl/themas/werk/ontslag/compensatie-transitievergoeding',
      'https://wetten.overheid.nl/BWBR0041942/2022-04-01',
      'https://wetten.overheid.nl/BWBR0005290/2026-10-08/0/Boek7/Titeldeel10/Afdeling9/Artikel673e/afdrukken',
      'https://www.rijksoverheid.nl/actueel/nieuws/2026/09/15/prinsjesdag-2026-maatregelen-op-het-gebied-van-szw',
      'https://www.rijksoverheid.nl/site/binaries/site-content/collections/documents/2026/09/15/miljoenennota-2027/00-miljoenennota-pdf.pdf',
      'https://zoek.officielebekendmakingen.nl/stcrt-2025-43567.html',
      'https://werkhervattingskas.nl/over-ons',
      'https://werkhervattingskas.nl/diensten/whk-controle',
      'https://werkhervattingskas.nl/tools/wia-calculator',
      'https://werkhervattingskas.nl/beschikking-uitleg',
      'https://werkhervattingskas.nl/faq',
      '/blog/bezwaar-maken-bij-het-uwv'
    ].forEach(function (href) {
      assert.ok(parsed.body.indexOf(href) !== -1, file + ' missing link ' + href);
    });
    var bezwaar = fs.readFileSync(path.join(dir, 'bezwaar-maken-bij-het-uwv.md'), 'utf8');
    assert.ok(bezwaar.indexOf('/blog/' + slug) !== -1, 'bezwaar article should link the pillar');
  }
  if (slug === 'sectorale-whk-premie-2027') {
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-11-16', file + ' publishedAt');
    assert.ok(parsed.meta.updatedAt === '2026-12-08', file + ' updatedAt');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' FAQ heading');
    assert.strictEqual((parsed.body.match(/^\*\*.+\?\*\*/gm) || []).length, 7, file + ' FAQ count');
    assert.ok(parsed.body.indexOf('\u2014') === -1 && parsed.body.indexOf('\u2013') === -1, file + ' dashes');
    assert.ok(!/no[\s-]*cure/i.test(parsed.body), file + ' no cure');
    assert.ok(parsed.body.indexOf('47.000') === -1, file + ' 47.000');
    assert.ok(parsed.body.indexOf('8 van de 10') === -1 && parsed.body.indexOf('8/10') === -1, file + ' 8 van de 10');
    assert.ok(parsed.body.indexOf('erd-partneradvies') === -1, file + ' ERD sales link');
    assert.ok(parsed.body.indexOf('gedifferentieerde-wga-premie-vs-sectorale-premie') === -1, file + ' dead link');
    assert.ok(parsed.body.indexOf('sectorindeling-werkhervattingskas-juiste-box') === -1, file + ' dead link');
    assert.ok(parsed.body.indexOf('whk-beschikking-ontvangen-eerste-stappen') === -1, file + ' dead link');
    [
      '1,09%', '0,97%', '0,12 procentpunt', '0,06 procentpunt', '0,17 procentpunt', '0,01 procentpunt',
      '0,55%', '3,73%', '0,10%', '3,41%', '5,96%',
      '€1.135.000', '€4.540.000', '€45.400',
      '23 juni 2026', '15 juli 2026', '1 januari 2027', '9 november 2026',
      '67 sector',
      'https://www.uwv.nl/nl/premies-bedragen/whk-premie',
      'https://www.uwv.nl/assets-kai/files/e465c57e-dd6a-447a-8feb-bee3c9a41575/gedifferentieerde-premies-wga-en-ziektewet-2027.pdf',
      'https://zoek.officielebekendmakingen.nl/stcrt-2026-24832.html',
      'https://wetten.overheid.nl/BWBR0052949/2027-01-01',
      'https://www.uwv.nl/nl/publicaties/premienota/2026/wga-premie-en-ziektewet-premie-stijgen-in-2027',
      'https://www.belastingdienst.nl/wps/wcm/connect/nl/personeel-en-loon/content/aanmelden-als-werkgever',
      'https://werkhervattingskas.nl/diensten/whk-controle',
      'https://werkhervattingskas.nl/beschikking-uitleg',
      'https://werkhervattingskas.nl/faq',
      '/blog/bezwaar-maken-bij-het-uwv',
      '/blog/wia-herstelactie-en-60-plusmaatregel-werkgevers',
      '/blog/kleine-middelgrote-grote-werkgever-whk-2027',
      '/blog/correctiefactor-whk-onvolledige-periode'
    ].forEach(function (needle) {
      assert.ok(parsed.body.indexOf(needle) !== -1, file + ' missing ' + needle);
    });
    assert.ok(parsed.body.indexOf('<tr><td>36</td>') === -1 && parsed.body.indexOf('<tr><td>37</td>') === -1, file + ' sectors 36 and 37 do not exist');
    assert.strictEqual((parsed.body.match(/<tr><td>\d+<\/td>/g) || []).length, 67, file + ' sector rows');
  }
  if (slug === 'wga-lasten-herbeoordeling-urenbeperking') {
    assert.ok(parsed.meta.title.length >= 50 && parsed.meta.title.length <= 60, file + ' title length ' + parsed.meta.title.length);
    assert.ok(parsed.meta.description.length >= 140 && parsed.meta.description.length <= 155, file + ' description length ' + parsed.meta.description.length);
    assert.ok(parsed.meta.publishedAt === '2026-12-07', file + ' publishedAt');
    assert.ok(parsed.meta.updatedAt === '2026-12-07', file + ' updatedAt');
    assert.ok(parsed.body.indexOf('## Veelgestelde vragen') !== -1, file + ' FAQ heading');
    assert.strictEqual((parsed.body.match(/^\*\*.+\?\*\*/gm) || []).length, 5, file + ' FAQ count');
    assert.ok(parsed.body.indexOf('\u2014') === -1 && parsed.body.indexOf('\u2013') === -1, file + ' dashes');
    assert.ok(!/no[\s-]*cure/i.test(parsed.body), file + ' no cure');
    assert.ok(parsed.body.indexOf('47.000') === -1, file + ' 47.000');
    assert.ok(parsed.body.indexOf('8 van de 10') === -1 && parsed.body.indexOf('8/10') === -1, file + ' 8 van de 10');
    assert.ok(parsed.body.indexOf('erd-partneradvies') === -1, file + ' ERD sales link');
    assert.ok(parsed.body.indexOf('€') === -1 && parsed.body.indexOf('1.095') === -1 && parsed.body.indexOf('1.599') === -1, file + ' prices');
    assert.ok(parsed.body.indexOf('Gratis WHK-beschikking check') !== -1, file + ' soft CTA');
    [
      '43,24%', '25 uur per week', 'vijf uur per dag', '38,9 uur', '62%',
      '24 maanden', '1 november 2026', '27 mei 2024', '10 augustus 2023',
      '20%', '11 november 2026', '18 november 2026', '14 oktober 2026', '3 november 2026',
      'ECLI:NL:CRVB:2026:1496', 'ECLI:NL:RBOBR:2026:7301',
      'Standaard Duurbelastbaarheid in Arbeid', 'artikel 117b', 'artikel 115',
      'https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:CRVB:2026:1496',
      'https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBOBR:2026:7301',
      'https://wetten.overheid.nl/BWBR0017745/2026-07-01/0',
      'https://www.uwv.nl/nl/premies-bedragen/premie-wia-wao-wga',
      'https://www.uwv.nl/nl/eigenrisicodrager/eigenrisicodrager-wga',
      'https://werkhervattingskas.nl/tools/wia-calculator',
      'https://werkhervattingskas.nl/tarieven',
      'https://werkhervattingskas.nl/diensten/whk-controle',
      'https://werkhervattingskas.nl/aanpak',
      'https://werkhervattingskas.nl/beschikking-uitleg',
      'https://werkhervattingskas.nl/faq',
      '/blog/uwv-herbeoordeling-2026',
      '/blog/bezwaar-maken-bij-het-uwv'
    ].forEach(function (needle) {
      assert.ok(parsed.body.indexOf(needle) !== -1, file + ' missing ' + needle);
    });
  }
  if (slug === 'erd-2027-aanvragen-voor-2-oktober') {
    assert.ok(/verstreken|voorbij/i.test(parsed.body), file + ' should say the January 2027 deadline has passed');
    assert.ok(parsed.body.indexOf('1 oktober 2027') !== -1, file + ' should point to 1 oktober 2027');
    assert.ok(!/moet de aanvraag \*\*vóór 2 oktober 2026\*\*/.test(parsed.body), file + ' still tells readers to file before 2 October 2026');
  }
  if (slug === 'zw-eigenrisicodrager-checklist') {
    assert.ok(parsed.body.indexOf('partneradvies') === -1, file + ' must not CTA to partneradvies');
    assert.ok(parsed.body.indexOf('erd-partneradvies') === -1, file + ' must not link ERD advice');
    assert.ok(parsed.body.indexOf('Gratis WHK-beschikking check') !== -1, file + ' must keep the WHK check CTA');
  }
});

NEW_SLUGS.forEach(function (slug) {
  assert.ok(slugs.indexOf(slug) !== -1, 'missing new article ' + slug);
});
REQUIRED_LINKS.forEach(function (href) {
  assert.ok(allNewBodies.indexOf(href) !== -1, 'new posts should link ' + href);
});
Object.keys(BACKLINKS).forEach(function (slug) {
  var linked = BACKLINKS[slug].some(function (file) {
    return fs.readFileSync(path.join(dir, file), 'utf8').indexOf('/blog/' + slug) !== -1;
  });
  assert.ok(linked, 'no existing article links to ' + slug);
});

console.log('markdown-articles tests ok (' + files.length + ' posts, ' + NEW_SLUGS.length + ' new)');
