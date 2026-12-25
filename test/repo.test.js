'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '../functions/duplicate_phone_check');
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');

test('the app and a scope are passed to the SDK every time', () => {
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const code = read(file);
    assert.doesNotMatch(code, /new (Connections|Datastore)\(\s*\)/, file);
    assert.doesNotMatch(code, /zcAuth\.init\(\s*\w+\s*\)/, file);
    if (file !== 'catalyst.js') assert.doesNotMatch(code, /@zcatalyst\//, file);
  }
});

test('the versions are pinned and installed as pinned, and the SDK is at 1.x', () => {
  const { dependencies } = JSON.parse(read('package.json'));
  const { packages } = JSON.parse(read('package-lock.json'));
  for (const [name, version] of Object.entries(dependencies)) {
    assert.match(version, /^1\.\d+\.\d+$/);
    assert.equal(packages[`node_modules/${name}`].version, version);
  }
});
