'use strict';

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var path = require('path');

var APEX = 'https://werkhervattingskas.nl';
var TITLE_SUFFIX = ' | Werkhervattingskas.nl';
var NEW_BLOGS = [
  'lkv-deadlines-kalender-werkgever',
  'zw-eigenrisicodrager-checklist',
  'kleine-middelgrote-grote-werkgever-whk-2027',
  'wia-herstelactie-en-60-plusmaatregel-werkgevers',
  'ziektewet-flexpremie-2027-negatief-vermogen',
  'loondoorbetaling-bij-ziekte-scenarios-mkb',
  'correctiefactor-whk-onvolledige-periode',
  'jaareinde-checklist-whk-voor-31-december',
  'sectorale-whk-premie-2027'
];
var OCT12_BLOGS = [
  'loondoorbetaling-bij-ziekte-scenarios-mkb'
];
var OCT19_BLOGS = [
  'correctiefactor-whk-onvolledige-periode'
];
var JAAR_BLOGS = [
  'jaareinde-checklist-whk-voor-31-december'
];
var PILLAR_BLOGS = [
  'compensatie-transitievergoeding-na-2-jaar-ziekte'
];
var SECTOR_BLOGS = [
  'sectorale-whk-premie-2027'
];
var UREN_BLOGS = [
  'wga-lasten-herbeoordeling-urenbeperking'
];
var ROUND_BLOGS = [
  'kleine-middelgrote-grote-werkgever-whk-2027',
  'wia-herstelactie-en-60-plusmaatregel-werkgevers',
  'ziektewet-flexpremie-2027-negatief-vermogen'
];

var agent = new http.Agent({ keepAlive: false });

function request(port, urlPath) {
  return new Promise(function (resolve, reject) {
    var req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: urlPath,
      method: 'GET',
      agent: agent
    }, function (res) {
      var body = '';
      res.on('data', function (chunk) { body += chunk; });
      res.on('end', function () { resolve({ status: res.statusCode, body: body }); });
    });
    req.on('error', reject);
    req.end();
  });
}

function countH1(html) {
  var m = html.match(/<h1\b/gi);
  return m ? m.length : 0;
}

function meta(html, name) {
  var re = new RegExp('<meta name="' + name + '" content="([^"]*)"');
  var m = html.match(re);
  return m ? m[1] : '';
}

function parseFrontmatter(raw) {
  var m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(m, 'frontmatter');
  var meta = {};
  m[1].split(/\r?\n/).forEach(function (line) {
    var i = line.indexOf(':');
    if (i === -1) return;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  return meta;
}

function articlePosts() {
  var dir = path.join(__dirname, '..', 'content', 'articles');
  return fs.readdirSync(dir).filter(function (file) {
    return file.endsWith('.md') && file.toLowerCase() !== 'readme.md';
  }).map(function (file) {
    var fm = parseFrontmatter(fs.readFileSync(path.join(dir, file), 'utf8'));
    return {
      slug: fm.slug || file.replace(/\.md$/, ''),
      title: fm.title,
      description: fm.description
    };
  });
}

function seedSlugs() {
  var html = fs.readFileSync(path.join(__dirname, '..', 'whk_verzuim.html'), 'utf8');
  var start = html.indexOf('var SEED_POSTS = [');
  assert.ok(start !== -1, 'SEED_POSTS');
  var end = html.indexOf('var posts =', start);
  var chunk = html.slice(start, end === -1 ? start + 800000 : end);
  var re = /^\s+slug:\s*'([a-z0-9-]+)'/gm;
  var slugs = [];
  var m;
  while ((m = re.exec(chunk))) slugs.push(m[1]);
  return slugs;
}

function mapPool(items, limit, fn) {
  var i = 0;
  var out = new Array(items.length);
  function worker() {
    if (i >= items.length) return Promise.resolve();
    var idx = i++;
    return fn(items[idx], idx).then(function (res) {
      out[idx] = res;
      return worker();
    });
  }
  var workers = [];
  var n = Math.min(limit, items.length);
  for (var w = 0; w < n; w++) workers.push(worker());
  return Promise.all(workers).then(function () { return out; });
}

function assertArticle(post, res) {
  var url = '/blog/' + post.slug;
  assert.strictEqual(res.status, 200, url + ' status ' + res.status);
  assert.strictEqual(countH1(res.body), 1, url + ' h1 count');
  assert.ok(
    res.body.indexOf('<title>' + post.title + TITLE_SUFFIX + '</title>') !== -1,
    url + ' title'
  );
  assert.strictEqual(meta(res.body, 'description'), post.description, url + ' description');
  assert.ok(
    res.body.indexOf('rel="canonical" href="' + APEX + url + '"') !== -1,
    url + ' canonical'
  );
  assert.ok(meta(res.body, 'robots').indexOf('noindex') === -1, url + ' should be indexable');
  assert.ok(res.body.indexOf(post.title) !== -1, url + ' h1 text');
  if (NEW_BLOGS.indexOf(post.slug) !== -1) {
    var start = res.body.indexOf('id="blogpost-body"');
    assert.ok(start !== -1, url + ' article body');
    var chunk = res.body.slice(start, res.body.indexOf('</div>', start));
    assert.ok(chunk.indexOf('\u2014') === -1, url + ' em dash in article');
    assert.ok(!/no cure no pay/i.test(chunk), url + ' no cure no pay');
    assert.ok(chunk.indexOf('47.000') === -1, url + ' unverifiable savings claim');
    assert.ok(meta(res.body, 'description').indexOf('\u2014') === -1, url + ' description em dash');
  }
  if (ROUND_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"name": "Niels Alderding"') !== -1, url + ' author');
    var roundModified = post.slug === 'kleine-middelgrote-grote-werkgever-whk-2027' ? '2026-12-08' : '2026-10-05';
    var roundLabel = post.slug === 'kleine-middelgrote-grote-werkgever-whk-2027'
      ? 'Bijgewerkt op 8 december 2026'
      : 'Bijgewerkt op 5 oktober 2026';
    assert.ok(res.body.indexOf('"datePublished": "2026-10-05"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "' + roundModified + '"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(res.body.indexOf(roundLabel) !== -1, url + ' updated date');
    assert.ok(res.body.indexOf('https://www.werkhervattingskas.nl') === -1, url + ' www canonical');
  }
  if (JAAR_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"@type": "BreadcrumbList"') !== -1, url + ' BreadcrumbList');
    assert.ok(res.body.indexOf('"name": "Niels Alderding"') !== -1, url + ' author');
    assert.ok(res.body.indexOf('"datePublished": "2026-10-19"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "2026-10-19"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(
      res.body.indexOf('alt="Uitgelichte afbeelding bij het artikel: ' + post.title + '"') !== -1,
      url + ' featured image alt'
    );
    assert.ok(res.body.indexOf('Bijgewerkt op 19 oktober 2026') !== -1, url + ' updated date');
    assert.ok(res.body.indexOf('alt="Niels Alderding"') !== -1, url + ' author photo');
    assert.strictEqual((res.body.match(/<h1\b/gi) || []).length, 1, url + ' one h1');
    assert.ok(res.body.indexOf('https://www.werkhervattingskas.nl') === -1, url + ' www canonical');
    var bodyAt = res.body.indexOf('id="blogpost-body"');
    var article = res.body.slice(bodyAt, res.body.indexOf('</div>', bodyAt));
    assert.ok(article.indexOf('8 van de 10') === -1, url + ' 8 van de 10');
    assert.ok(article.indexOf('erd-partneradvies') === -1, url + ' ERD advice link');
    assert.ok(article.indexOf('Gratis WHK-beschikking check') !== -1, url + ' WHK check CTA');
  }
  if (OCT19_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"@type": "BreadcrumbList"') !== -1, url + ' BreadcrumbList');
    assert.ok(res.body.indexOf('"name": "Niels Alderding"') !== -1, url + ' author');
    assert.ok(res.body.indexOf('"datePublished": "2026-10-19"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "2026-10-19"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(
      res.body.indexOf('alt="Uitgelichte afbeelding bij het artikel: ' + post.title + '"') !== -1,
      url + ' featured image alt'
    );
    assert.ok(res.body.indexOf('Bijgewerkt op 19 oktober 2026') !== -1, url + ' updated date');
    assert.ok(res.body.indexOf('alt="Niels Alderding"') !== -1, url + ' author photo');
    assert.strictEqual((res.body.match(/<h1\b/gi) || []).length, 1, url + ' one h1');
    assert.ok(res.body.indexOf('https://www.werkhervattingskas.nl') === -1, url + ' www canonical');
  }
  if (OCT12_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"@type": "BreadcrumbList"') !== -1, url + ' BreadcrumbList');
    assert.ok(res.body.indexOf('"name": "Niels Alderding"') !== -1, url + ' author');
    assert.ok(res.body.indexOf('"datePublished": "2026-10-12"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "2026-10-12"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(
      res.body.indexOf('alt="Uitgelichte afbeelding bij het artikel: ' + post.title + '"') !== -1,
      url + ' featured image alt'
    );
    assert.ok(res.body.indexOf('Bijgewerkt op 12 oktober 2026') !== -1, url + ' updated date');
    assert.ok(res.body.indexOf('alt="Niels Alderding"') !== -1, url + ' author photo');
    assert.strictEqual((res.body.match(/<h1\b/gi) || []).length, 1, url + ' one h1');
  }
  if (PILLAR_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"@type": "BreadcrumbList"') !== -1, url + ' BreadcrumbList');
    assert.ok(res.body.indexOf('"name": "Niels Alderding"') !== -1, url + ' author');
    assert.ok(res.body.indexOf('"datePublished": "2026-10-05"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "2026-11-02"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(
      res.body.indexOf('alt="Uitgelichte afbeelding bij het artikel: ' + post.title + '"') !== -1,
      url + ' featured image alt'
    );
    assert.ok(res.body.indexOf('<meta property="og:image" content="https://werkhervattingskas.nl/assets/blog/' + post.slug + '.webp"') !== -1, url + ' og:image');
    assert.ok(res.body.indexOf('Bijgewerkt op 2 november 2026') !== -1, url + ' updated date');
    assert.ok(res.body.indexOf('Gepubliceerd op 5 oktober 2026') !== -1, url + ' published date');
    assert.ok(res.body.indexOf('alt="Niels Alderding"') !== -1, url + ' author photo');
    assert.strictEqual((res.body.match(/<h1\b/gi) || []).length, 1, url + ' one h1');
    assert.ok(res.body.indexOf('https://www.werkhervattingskas.nl') === -1, url + ' www canonical');
    assert.ok(res.body.indexOf('tel:' + '+316') === -1 && res.body.indexOf('tel:' + '06') === -1, url + ' mobile tel');
    var bodyAt = res.body.indexOf('id="blogpost-body"');
    var article = res.body.slice(bodyAt, res.body.indexOf('</div>', bodyAt));
    assert.ok(article.indexOf('<ol>') !== -1, url + ' numbered steps');
    assert.ok((article.match(/<table>/g) || []).length >= 2, url + ' tables');
    assert.ok(article.indexOf('8 van de 10') === -1, url + ' 8 van de 10');
    assert.ok(article.indexOf('erd-partneradvies') === -1, url + ' ERD advice link');
    assert.ok(article.indexOf('Gratis WHK-beschikking check') !== -1, url + ' WHK check CTA');
    assert.ok(article.indexOf('/over-ons') !== -1, url + ' contact CTA');
    var faqStart = res.body.indexOf('id="route-faq-schema"');
    assert.ok(faqStart !== -1, url + ' faq schema id');
    var faqJson = res.body.slice(res.body.indexOf('{', faqStart), res.body.indexOf('</script>', faqStart));
    var faq = JSON.parse(faqJson);
    assert.strictEqual(faq['@type'], 'FAQPage', url + ' FAQ type');
    assert.ok(faq.mainEntity.length >= 4 && faq.mainEntity.length <= 6, url + ' FAQ count');
    faq.mainEntity.forEach(function (item) {
      assert.ok(article.indexOf(item.name) !== -1, url + ' visible question ' + item.name);
      assert.ok(item.acceptedAnswer && item.acceptedAnswer.text, url + ' answer text');
      var visible = article.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.ok(visible.indexOf(item.acceptedAnswer.text) !== -1, url + ' visible answer ' + item.name);
    });
  }
  if (SECTOR_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"datePublished": "2026-11-16"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "2026-12-08"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(res.body.indexOf('Gepubliceerd op 16 november 2026') !== -1, url + ' published date');
    assert.ok(res.body.indexOf('Bijgewerkt op 8 december 2026') !== -1, url + ' updated date');
    assert.strictEqual((res.body.match(/<h1\b/gi) || []).length, 1, url + ' one h1');
    assert.ok(res.body.indexOf('https://www.werkhervattingskas.nl') === -1, url + ' www canonical');
    var bodyAt = res.body.indexOf('id="blogpost-body"');
    var related = res.body.indexOf('id="blogpost-related"', bodyAt);
    var article = res.body.slice(bodyAt, related);
    assert.ok(article.indexOf('8 van de 10') === -1, url + ' 8 van de 10');
    assert.ok(article.indexOf('47.000') === -1, url + ' 47.000');
    assert.ok(!/no[\s-]*cure[\s-]*no[\s-]*pay/i.test(article), url + ' no cure no pay');
    assert.ok(article.indexOf('erd-partneradvies') === -1, url + ' ERD advice link');
    assert.ok(article.indexOf('class="sector-premie"') !== -1, url + ' sector table');
    assert.ok(article.indexOf('Gratis WHK-beschikking check') !== -1, url + ' WHK check CTA');
    var faqStart = res.body.indexOf('id="route-faq-schema"');
    assert.ok(faqStart !== -1, url + ' faq schema id');
    var faqJson = res.body.slice(res.body.indexOf('{', faqStart), res.body.indexOf('</script>', faqStart));
    var faq = JSON.parse(faqJson);
    assert.strictEqual(faq['@type'], 'FAQPage', url + ' FAQ type');
    assert.strictEqual(faq.mainEntity.length, 7, url + ' FAQ count');
    var visible = article.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    faq.mainEntity.forEach(function (item) {
      assert.ok(visible.indexOf(item.name) !== -1, url + ' visible question ' + item.name);
      assert.ok(item.acceptedAnswer && item.acceptedAnswer.text, url + ' answer text');
      assert.ok(visible.indexOf(item.acceptedAnswer.text) !== -1, url + ' visible answer ' + item.name);
    });
  }
  if (UREN_BLOGS.indexOf(post.slug) !== -1) {
    assert.ok(res.body.indexOf('id="route-article-schema"') !== -1, url + ' BlogPosting schema');
    assert.ok(res.body.indexOf('"@type": "BlogPosting"') !== -1, url + ' BlogPosting type');
    assert.ok(res.body.indexOf('"@type": "BreadcrumbList"') !== -1, url + ' BreadcrumbList');
    assert.ok(res.body.indexOf('"name": "Niels Alderding"') !== -1, url + ' author');
    assert.ok(res.body.indexOf('"datePublished": "2026-12-07"') !== -1, url + ' datePublished');
    assert.ok(res.body.indexOf('"dateModified": "2026-12-07"') !== -1, url + ' dateModified');
    assert.ok(res.body.indexOf('"@type": "FAQPage"') !== -1, url + ' FAQPage');
    assert.ok(res.body.indexOf('Gepubliceerd op 7 december 2026') !== -1, url + ' published date');
    assert.ok(res.body.indexOf('Bijgewerkt op 7 december 2026') !== -1, url + ' updated date');
    assert.ok(
      res.body.indexOf('rel="canonical" href="' + APEX + url + '"') !== -1,
      url + ' canonical'
    );
    assert.strictEqual((res.body.match(/<h1\b/gi) || []).length, 1, url + ' one h1');
    assert.ok(res.body.indexOf('https://www.werkhervattingskas.nl') === -1, url + ' www canonical');
    var bodyAt = res.body.indexOf('id="blogpost-body"');
    var related = res.body.indexOf('id="blogpost-related"', bodyAt);
    var article = res.body.slice(bodyAt, related === -1 ? res.body.length : related);
    assert.ok(article.indexOf('\u2014') === -1 && article.indexOf('\u2013') === -1, url + ' dashes');
    assert.ok(article.indexOf('8 van de 10') === -1, url + ' 8 van de 10');
    assert.ok(article.indexOf('47.000') === -1, url + ' 47.000');
    assert.ok(!/no[\s-]*cure[\s-]*no[\s-]*pay/i.test(article), url + ' no cure no pay');
    assert.ok(article.indexOf('erd-partneradvies') === -1, url + ' ERD advice link');
    assert.ok(article.indexOf('1.095') === -1 && article.indexOf('1.599') === -1, url + ' prices');
    assert.ok(article.indexOf('Gratis WHK-beschikking check') !== -1, url + ' WHK check CTA');
    assert.ok(article.indexOf('ECLI:NL:CRVB:2026:1496') !== -1, url + ' crvb');
    assert.ok(article.indexOf('ECLI:NL:RBOBR:2026:7301') !== -1, url + ' rechtbank');
    var faqStart = res.body.indexOf('id="route-faq-schema"');
    assert.ok(faqStart !== -1, url + ' faq schema id');
    var faqJson = res.body.slice(res.body.indexOf('{', faqStart), res.body.indexOf('</script>', faqStart));
    var faq = JSON.parse(faqJson);
    assert.strictEqual(faq['@type'], 'FAQPage', url + ' FAQ type');
    assert.strictEqual(faq.mainEntity.length, 5, url + ' FAQ count');
    var visible = article.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    faq.mainEntity.forEach(function (item) {
      assert.ok(visible.indexOf(item.name) !== -1, url + ' visible question ' + item.name);
      assert.ok(item.acceptedAnswer && item.acceptedAnswer.text, url + ' answer text');
      assert.ok(visible.indexOf(item.acceptedAnswer.text) !== -1, url + ' visible answer ' + item.name);
    });
    var postingStart = res.body.indexOf('id="route-article-schema"');
    var postingJson = res.body.slice(res.body.indexOf('{', postingStart), res.body.indexOf('</script>', postingStart));
    var posting = JSON.parse(postingJson);
    assert.strictEqual(posting['@type'], 'BlogPosting', url + ' posting type');
    assert.strictEqual(posting.headline, post.title, url + ' headline');
  }
  if (post.slug === 'zw-eigenrisicodrager-checklist') {
    var bodyAt = res.body.indexOf('id="blogpost-body"');
    var article = res.body.slice(bodyAt, res.body.indexOf('</div>', bodyAt));
    assert.ok(article.indexOf('partneradvies') === -1, url + ' partneradvies CTA');
    assert.ok(article.indexOf('erd-partneradvies') === -1, url + ' ERD advice link');
    assert.ok(article.indexOf('Gratis WHK-beschikking check') !== -1, url + ' WHK check CTA');
  }
}

function assertNotFound(res) {
  assert.strictEqual(res.status, 404, 'unknown slug status ' + res.status);
  assert.ok(meta(res.body, 'robots').indexOf('noindex') !== -1, 'unknown slug noindex');
  assert.ok(res.body.indexOf('href="/"') !== -1, 'unknown slug links home');
  assert.ok(res.body.indexOf('href="/blog"') !== -1, 'unknown slug links to /blog');
  assert.ok(res.body.indexOf('id="blog-view"') === -1, 'unknown slug must not be the kennisbank page');
  assert.ok(res.body.indexOf('WHK-kennisbank voor HR en Finance') === -1, 'unknown slug generic kennisbank title');
  assert.strictEqual(countH1(res.body), 1, 'not-found h1 count');
}

delete process.env.DATABASE_URL;
var app = require(path.join(__dirname, '..', 'server'));
var articles = articlePosts();
var seeds = seedSlugs();
assert.ok(articles.length >= 12, 'article slugs');
assert.ok(seeds.length >= 20, 'seed slugs');
NEW_BLOGS.forEach(function (slug) {
  assert.ok(articles.some(function (p) { return p.slug === slug; }), 'missing ' + slug);
});

var server = app.listen(0, '127.0.0.1', function () {
  var port = server.address().port;
  var articleReqs = mapPool(articles, 6, function (post) {
    return request(port, '/blog/' + post.slug).then(function (res) {
      assertArticle(post, res);
      return res;
    });
  });
  var seedReqs = mapPool(seeds, 6, function (slug) {
    return request(port, '/blog/' + slug).then(function (res) {
      assert.strictEqual(res.status, 200, '/blog/' + slug + ' seed status ' + res.status);
      assert.strictEqual(countH1(res.body), 1, '/blog/' + slug + ' seed h1');
      assert.ok(res.body.indexOf(TITLE_SUFFIX + '</title>') !== -1, '/blog/' + slug + ' seed title suffix');
      assert.ok(meta(res.body, 'description').length > 0, '/blog/' + slug + ' seed description');
      assert.ok(
        res.body.indexOf('rel="canonical" href="' + APEX + '/blog/' + slug + '"') !== -1,
        '/blog/' + slug + ' seed canonical'
      );
      return res;
    });
  });
  var missing = request(port, '/blog/bestaat-niet-xyz').then(assertNotFound);
  var sitemap = request(port, '/sitemap.xml').then(function (res) {
    assert.strictEqual(res.status, 200, 'sitemap');
    assert.ok(
      res.body.indexOf('<loc>' + APEX + '/blog/compensatie-transitievergoeding-na-2-jaar-ziekte</loc><lastmod>2026-11-02</lastmod>') !== -1,
      'pillar lastmod'
    );
    assert.ok(
      res.body.indexOf('<loc>' + APEX + '/blog/tweede-spoor-reintegratie-werkgever</loc><lastmod>2026-10-13</lastmod>') !== -1,
      'seed lastmod uses updatedAt'
    );
  });

  Promise.all([articleReqs, seedReqs, missing, sitemap]).then(function () {
    console.log('blog slug tests ok (' + articles.length + ' articles, ' + seeds.length + ' seed posts, unknown 404)');
    server.close();
  }).catch(function (err) {
    console.error(err);
    server.close();
    process.exit(1);
  });
});
