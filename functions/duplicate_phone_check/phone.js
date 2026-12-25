'use strict';

const { parsePhoneNumberFromString, isSupportedCountry } = require('libphonenumber-js');

// "(202) 555-0123", "+1 202.555.0123" and "2025550123 x12" are the same number.
// Returns { number: '+12025550123', extension: '12' }, or null if it can't be read.
// `country` is used for numbers without a country code.
function readPhone(text, country) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const parsed = parsePhoneNumberFromString(text, country);
  // isPossible() checks the length. isValid() also checks the known ranges, and would turn
  // away numbers from ranges that are newer than the installed library.
  if (!parsed || !parsed.isPossible()) return null;
  return { number: parsed.number, extension: parsed.ext || null };
}

// All readable numbers of a CRM record: [{ field, number, extension }]
function phonesOf(record, fields, country) {
  return fields.flatMap((field) => {
    const phone = readPhone(record[field], country);
    return phone ? [{ field, ...phone }] : [];
  });
}

module.exports = { readPhone, phonesOf, isSupportedCountry };
