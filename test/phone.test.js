'use strict';

// Every number here is from a range that regulators keep for examples and fiction:
// US 555-0100 to 555-0199, UK 020 7946 0xxx and 07700 900xxx, Australia 0491 570 006.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readPhone } = require('../functions/duplicate_phone_check/phone');
const { candidateQueries } = require('../functions/duplicate_phone_check/queries');

const same = (country, expected, texts) => {
  for (const text of texts) assert.equal(readPhone(text, country)?.number, expected, text);
};

test('reads the usual ways to write a number', () => {
  same('US', '+12025550123', [
    '(202) 555-0123', '202.555.0123', '2025550123', '1 202 555 0123', '+1 202-555-0123', '+12025550123',
    ' 202 555 0123 ', '202-555-0123 (office)', 'tel:+1-202-555-0123', '202 555 01 23'
  ]);
  same('GB', '+442079460123', ['020 7946 0123', '+44 (0)20 7946 0123', '0044 20 7946 0123', '+44 20 7946 0123']);
  same('GB', '+447700900123', ['07700 900123', '+44 7700 900 123']);
  same('AU', '+61491570006', ['0491 570 006', '+61 491 570 006']);
});

test('the country only matters for numbers without a country code', () => {
  assert.equal(readPhone('020 7946 0123', 'GB').number, '+442079460123');
  assert.notEqual(readPhone('020 7946 0123', 'US')?.number, '+442079460123');
  assert.equal(readPhone('+44 20 7946 0123', 'US').number, '+442079460123');
});

test('keeps an extension apart from the number', () => {
  for (const text of ['202-555-0123 x12', '202-555-0123 ext. 12', '2025550123#12', 'tel:+1-202-555-0123;ext=12']) {
    assert.deepEqual(readPhone(text, 'US'), { number: '+12025550123', extension: '12' }, text);
  }
});

test('gives null for what it cannot read, and never guesses', () => {
  for (const text of [null, undefined, '', '  ', 'n/a', 'none', '555-0123', '12', '0', '1-202-EXAMPLE', '202 555 0123 / 202 555 0124', 2025550123, {}]) {
    assert.equal(readPhone(text, 'US'), null, String(text));
  }
});

test('splits long queries at 25 criteria', () => {
  const fields = Array.from({ length: 9 }, (_, i) => `Phone_${i}`);
  const queries = candidateQueries({ module: 'Leads', fields, numbers: ['+12025550123'], readAll: false });
  assert.deepEqual(queries.map((q) => q.match(/ like /g).length), [25, 11]);
});

test('only digits of a normalised number get into a query', () => {
  assert.throws(() => candidateQueries({ module: 'Leads', fields: ['Phone'], numbers: ["' or 1=1"], readAll: false }));
});
