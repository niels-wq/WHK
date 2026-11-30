'use strict';

// Eenmalige correctie voor de lege test-POST van 30 nov 2026.
// Alleen dit ene id, en alleen als de status nog 'new' of leeg is.
// Andere leads blijven staan. Er wordt niets verwijderd.

var LEAD_ID = 'lead_1796025083938';
var FLAG = 'lege-test-post';

function parseLeads(raw) {
  var value = raw;
  for (var i = 0; i < 2 && typeof value === 'string'; i++) {
    try { value = JSON.parse(value); }
    catch (e) { return null; }
  }
  return Array.isArray(value) ? value : null;
}

function markLeadInList(leads, id) {
  var target = id || LEAD_ID;
  if (!Array.isArray(leads)) return { leads: [], found: false, changed: false };
  var found = false;
  var changed = false;
  var next = leads.map(function (lead) {
    if (!lead || lead.id !== target) return lead;
    found = true;
    if (lead.status === 'test' || lead.status === 'spam') return lead;
    if (lead.status && lead.status !== 'new') return lead;
    changed = true;
    return Object.assign({}, lead, { status: 'test', flagReason: FLAG });
  });
  return { leads: next, found: found, changed: changed };
}

async function markStoredLead(pool, id) {
  if (!pool || typeof pool.connect !== 'function') {
    return { found: false, changed: false, total: 0, error: 'geen-database' };
  }
  var client = await pool.connect();
  try {
    await client.query('BEGIN');
    var result = await client.query('SELECT value FROM kv_store WHERE key=$1 FOR UPDATE', ['leads']);
    if (!result.rows[0]) {
      await client.query('COMMIT');
      return { found: false, changed: false, total: 0 };
    }
    var leads = parseLeads(result.rows[0].value);
    if (!leads) {
      await client.query('ROLLBACK');
      return { found: false, changed: false, total: 0, error: 'ongeldige-json' };
    }
    var marked = markLeadInList(leads, id);
    if (marked.leads.length !== leads.length) {
      await client.query('ROLLBACK');
      return { found: marked.found, changed: false, total: leads.length, error: 'aantal-gewijzigd' };
    }
    if (marked.changed) {
      await client.query(
        'UPDATE kv_store SET value=$2, updated_at=NOW() WHERE key=$1',
        ['leads', JSON.stringify(marked.leads)]
      );
    }
    await client.query('COMMIT');
    return { found: marked.found, changed: marked.changed, total: leads.length };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (e) { /* rollback mag stil falen */ }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  LEAD_ID: LEAD_ID,
  FLAG: FLAG,
  parseLeads: parseLeads,
  markLeadInList: markLeadInList,
  markStoredLead: markStoredLead
};
