'use strict';

// Builds COQL, the query language of Zoho CRM.
// https://www.zoho.com/crm/developer/docs/api/v8/COQL-Overview.html

const MAX_CRITERIA = 25; // per WHERE clause

// CRM can't compare numbers without their formatting. So this asks for every record that
// could match, and phonesOf() decides.
//
// Whatever the format, a number nearly always ends in its last two digits: "555-0123",
// "555 01 23". With an extension it doesn't, so numbers with an x (x12, ext. 12) or a #
// are always included.
function candidateQueries({ module, fields, numbers, readAll }) {
  const conditions = readAll
    ? fields.map((field) => `${field} is not null`)
    : fields.flatMap((field) => [
      ...new Set(numbers.map((number) => `${field} like '%${lastTwo(number)}'`)),
      `${field} like '%x%'`, `${field} like '%X%'`, `${field} like '%#%'`
    ]);
  const queries = [];
  for (let i = 0; i < conditions.length; i += MAX_CRITERIA) {
    queries.push(`select ${['Full_Name', ...fields].join(', ')} from ${module} where ${anyOf(conditions.slice(i, i + MAX_CRITERIA))} order by id asc`);
  }
  return queries;
}

function lastTwo(number) {
  if (!/^\+\d{4,15}$/.test(number)) throw new Error('Not a normalised number');
  return number.slice(-2);
}

// COQL wants brackets around every pair: ((A or B) or C)
const anyOf = (conditions) => (conditions.length === 1
  ? `(${conditions[0]})`
  : conditions.slice(1).reduce((all, one) => `(${all} or ${one})`, conditions[0]));

module.exports = { candidateQueries };
