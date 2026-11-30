'use strict';

var assert = require('assert');
var g = require('../lib/lead-guard');

function ok(fields) {
  return g.classify(fields);
}

// Required: name AND a valid phone OR a valid email
assert.strictEqual(ok({}).ok, false);
assert.strictEqual(ok({}).error, g.MISSING_MSG);
assert.strictEqual(ok({ name: '', phone: '0611112233' }).ok, false);
assert.strictEqual(ok({ name: 'Onbekend', phone: '0611112233' }).ok, false);
assert.strictEqual(ok({ name: 'Jan Jansen' }).ok, false);
assert.strictEqual(ok({ name: 'Jan Jansen', phone: '', email: '' }).ok, false);
assert.strictEqual(ok({ name: 'Jan Jansen', email: 'geen-email' }).ok, false);
assert.strictEqual(ok({ name: 'Jan Jansen', phone: '12345' }).ok, false);
assert.strictEqual(ok({ name: 'Jan Jansen', email: 'geen-email', phone: '0651987432' }).ok, true);
assert.strictEqual(ok({ name: 'Jan Jansen', phone: '0611112233' }).ok, true);
assert.strictEqual(ok({ name: 'Jan Jansen', email: 'jan@bedrijf.nl' }).ok, true);
assert.strictEqual(ok({ name: 'Jan Jansen', phone: '0611112233' }).notify, true);
assert.strictEqual(ok({ name: 'Jan Jansen', phone: '0611112233' }).status, 'new');

// Email stuffed in phone field is accepted as email
var swapped = ok({ name: 'Jan Jansen', phone: 'jan@bedrijf.nl' });
assert.strictEqual(swapped.ok, true);
assert.strictEqual(swapped.lead.email, 'jan@bedrijf.nl');
assert.strictEqual(swapped.lead.phone, '');

// Honeypot → spam, still ok, no notify
var hp = ok({ name: 'Jan Jansen', phone: '0611112233', website: 'http://spam.test' });
assert.strictEqual(hp.ok, true);
assert.strictEqual(hp.status, 'spam');
assert.strictEqual(hp.notify, false);

// Test names / phones / emails → status=test, no notify
var cases = [
  { name: 'test', phone: '0687654321' },
  { name: 'Asdf Asdf', email: 'a@bedrijf.nl' },
  { name: 'Jan Jansen', phone: '0612345678' },
  { name: 'Jan Jansen', phone: '00000000' },
  { name: 'Jan Jansen', phone: '06-12345678' },
  { name: 'Jan Jansen', email: 'naam@bedrijf.nl' },
  { name: 'Jan Jansen', email: 'test@example.com' },
  { name: 'Jan Jansen', email: 'foo@mailinator.com' }
];
cases.forEach(function (c) {
  var r = ok(c);
  assert.strictEqual(r.ok, true, JSON.stringify(c));
  assert.strictEqual(r.status, 'test', JSON.stringify(c) + ' → ' + r.status);
  assert.strictEqual(r.notify, false, JSON.stringify(c));
});

// Real-looking Dutch lead is not flagged
var real = ok({ name: 'Marieke de Vries', phone: '06-51239876', email: 'm.devries@acme.nl' });
assert.strictEqual(real.status, 'new');
assert.strictEqual(real.notify, true);

// Shapes the live forms actually submit
var advies = ok({ name: 'WHK-adviesaanvrager', email: 'jan@bedrijf.nl', phone: '', source: 'whk-advies-generator' });
assert.strictEqual(advies.ok, true);
assert.strictEqual(advies.status, 'new');
assert.strictEqual(advies.notify, true);
var chatBericht = ok({ name: 'Petra Jansen', email: 'petra@acme.nl', phone: '0651239876', source: 'chat-bericht' });
assert.strictEqual(chatBericht.ok, true);
assert.strictEqual(chatBericht.status, 'new');
assert.strictEqual(chatBericht.notify, true);
var chatForm = ok({ name: 'Petra Jansen', email: 'petra@acme.nl', source: 'chat' });
assert.strictEqual(chatForm.ok, true);
assert.strictEqual(chatForm.status, 'new');
var alleenMail = ok({ name: 'Petra Jansen', email: 'petra@acme.nl', source: 'controller-intermediair' });
assert.strictEqual(alleenMail.ok, true);
assert.strictEqual(alleenMail.notify, true);
var vergelijk = ok({ name: 'Petra Jansen', email: 'petra@acme.nl', phone: '0651239876', source: 'vergelijkingstool' });
assert.strictEqual(vergelijk.ok, true);
assert.strictEqual(vergelijk.status, 'new');
assert.strictEqual(vergelijk.notify, true);

console.log('lead-guard tests ok');
