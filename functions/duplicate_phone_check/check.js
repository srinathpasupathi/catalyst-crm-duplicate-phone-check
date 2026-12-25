'use strict';

const { AppError } = require('./errors');
const { phonesOf } = require('./phone');
const { candidateQueries } = require('./queries');

const MAX_ROWS = 100_000; // COQL pages no further than this for one query

// Finds the leads and contacts that share a phone number with one record.
// `fields` is { Leads: [...], Contacts: [...] }.
async function checkRecord({ crm, module, id, fields, country, readAll = false }) {
  const record = await crm.getRecord(module, id, fields[module]);
  if (!record) throw new AppError(404, 'record_not_found', 'No such record in Zoho CRM');

  const phones = phonesOf(record, fields[module], country);
  if (!phones.length) return { result: 'no_readable_phone', complete: true, matches: [] };

  const numbers = [...new Set(phones.map((phone) => phone.number))];
  const found = await Promise.all(Object.keys(fields).map((other) => searchModule({ crm, module: other, fields, numbers, readAll })));

  const matches = [];
  for (const { module: other, records } of found) {
    for (const candidate of records.values()) {
      if (other === module && String(candidate.id) === id) continue; // the record itself
      const same = compare(phones, phonesOf(candidate, fields[other], country));
      if (same.length) matches.push({ module: other, id: String(candidate.id), name: candidate.Full_Name ?? null, same });
    }
  }
  const complete = found.every((search) => search.complete) && await markConverted(crm, matches);
  const result = matches.length ? 'match' : complete ? 'no_match' : 'incomplete';
  return { result, complete, matches };
}

// Reads all candidates of one module. If time runs out, it keeps what it has.
async function searchModule({ crm, module, fields, numbers, readAll }) {
  const records = new Map(); // by ID, because a record can turn up twice
  const pageSize = readAll ? 2000 : 200; // the most per call, and the most for one API credit
  try {
    for (const select of candidateQueries({ module, fields: fields[module], numbers, readAll })) {
      for (let offset = 0, more = true; more; offset += pageSize) {
        if (offset >= MAX_ROWS) return { module, records, complete: false };
        const page = await crm.query(select, offset, pageSize);
        for (const record of page.records) records.set(String(record.id), record);
        more = page.more;
      }
    }
    return { module, records, complete: true };
  } catch (err) {
    if (err.code === 'too_slow') return { module, records, complete: false };
    throw err;
  }
}

function compare(mine, theirs) {
  return mine.flatMap((a) => theirs.filter((b) => a.number === b.number).map((b) => ({
    field: a.field,
    other_field: b.field,
    // The same number with another extension is often the same company, not the same person.
    different_extension: a.extension !== b.extension
  })));
}

// A converted lead shares its number with the contact it became. That's no mistake, so say so.
async function markConverted(crm, matches) {
  const leads = matches.filter((match) => match.module === 'Leads');
  try {
    for (let i = 0; i < leads.length; i += 100) {
      const batch = leads.slice(i, i + 100);
      const converted = await crm.convertedLeads(batch.map((lead) => lead.id));
      for (const lead of batch) lead.converted = converted.has(lead.id);
    }
    return true;
  } catch (err) {
    if (err.code === 'too_slow') return false;
    throw err;
  }
}

module.exports = { checkRecord };
