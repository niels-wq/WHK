'use strict';

// Markeer alleen lead_1796025083938 als test, als die in kv_store staat.
// Gebruik in de Railway-shell, waar DATABASE_URL al gezet is:
//   node scripts/mark-test-lead.js
// Het script verwijdert geen leads en wijzigt geen andere records.

var mark = require('../lib/mark-test-lead');

function main() {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL ontbreekt. Start dit in de omgeving waar de database al is ingesteld, bijvoorbeeld de Railway-shell.');
    process.exit(1);
  }
  var Pool = require('pg').Pool;
  var pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
  mark.markStoredLead(pool).then(function (out) {
    if (out.error) {
      console.error('Testlead niet aangepast (' + out.error + '). Geen leads verwijderd.');
      process.exitCode = 1;
      return;
    }
    if (!out.found) {
      console.log(mark.LEAD_ID + ' staat niet in de database. Niets gewijzigd en niets verwijderd.');
      console.log('Dit id werd ook verzonnen bij een afgewezen of stille aanvraag, zonder opslag.');
      return;
    }
    if (!out.changed) {
      console.log(mark.LEAD_ID + ' gevonden. Status blijft staan. Andere leads niet aangeraakt (' + out.total + ').');
      return;
    }
    console.log(mark.LEAD_ID + ' gemarkeerd als test. Andere leads niet aangeraakt (' + out.total + ').');
  }).catch(function () {
    console.error('Testlead markeren mislukt. Geen leads verwijderd.');
    process.exitCode = 1;
  }).then(function () {
    return pool.end();
  });
}

if (require.main === module) main();
