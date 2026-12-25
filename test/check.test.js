'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startFakeCatalyst, catalystHeaders, ADMIN } = require('./fake-catalyst');
const { startFakeCrm } = require('./fake-crm');
const { createHandler } = require('../functions/duplicate_phone_check/app');
const { connect } = require('../functions/duplicate_phone_check/catalyst');

const SECRET = 's'.repeat(32);
const ENV = { WEBHOOK_SECRET: SECRET, ZOHO_DC: 'us', CONNECTION_NAME: 'zoho_crm_read', DEFAULT_COUNTRY: 'US' };
let crm, cat, logs, servers, seen;

beforeEach(async () => {
  crm = await startFakeCrm();
  cat = await startFakeCatalyst();
  cat.token = crm.token;
  [logs, servers, seen] = [[], [], []];
});

afterEach(async () => {
  for (const server of servers) { server.close(); server.closeAllConnections(); }
  await crm.stop();
  await cat.stop();
  // In every test: only read calls to CRM, and no token, secret or phone number in the output.
  for (const call of crm.calls) {
    assert.ok(call.method === 'GET' || (call.method === 'POST' && call.path === '/crm/v8/coql' && /^select /.test(call.query)), JSON.stringify(call));
  }
  for (const secret of ['1000.fake', ADMIN, SECRET]) assert.ok(![...logs, ...seen].join('\n').includes(secret), secret);
  assert.doesNotMatch([...logs, ...seen, JSON.stringify(cat.rows)].join('\n'), /555.?01\d\d|7946.?0\d{3}/);
});

async function start(env = {}, options = {}) {
  const handler = createHandler({ connect, env: { ...ENV, ...env }, centres: crm.centres, log: (...parts) => logs.push(parts.join(' ')), ...options });
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const send = async (method, path, body, secret = SECRET) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body, headers: { ...catalystHeaders, ...(secret && { 'x-webhook-secret': secret }) }
    });
    const text = await res.text();
    seen.push(text);
    return { status: res.status, body: JSON.parse(text) };
  };
  return {
    send,
    check: (module, record_id) => send('POST', '/check', JSON.stringify({ module, record_id })),
    reports: (page) => send('GET', `/reports${page ? `?page=${page}` : ''}`)
  };
}

const lead = (id, fields) => crm.records.Leads.push({ id, Full_Name: `Lead ${id}`, ...fields });
const contact = (id, fields) => crm.records.Contacts.push({ id, Full_Name: `Contact ${id}`, ...fields });
const idsOf = (body) => body.matches.map((m) => `${m.module} ${m.id}`).sort();

test('finds the same number in other formats, fields and modules', async () => {
  lead('1', { Phone: '(202) 555-0123' });
  lead('2', { Mobile: '+1 202.555.0123' });
  lead('3', { Phone: '2025550124' });
  lead('4', { Phone: '(212) 555-0123' }); // same last digits, other number
  contact('5', { Other_Phone: '1-202-555-0123 ext. 7' });
  contact('6', { Home_Phone: '+44 20 7946 0123' });
  const { status, body } = await (await start()).check('Leads', '1');
  assert.equal(status, 200);
  assert.deepEqual([body.result, body.complete], ['match', true]);
  assert.deepEqual(idsOf(body), ['Contacts 5', 'Leads 2']);
  assert.deepEqual(body.matches.find((m) => m.id === '5').same, [{ field: 'Phone', other_field: 'Other_Phone', different_extension: true }]);
  assert.deepEqual(body.matches.find((m) => m.id === '2').same, [{ field: 'Phone', other_field: 'Mobile', different_extension: false }]);
});

test('checks every phone field of the record, also a contact with four', async () => {
  contact('1', { Phone: '202-555-0111', Mobile: '202-555-0122', Home_Phone: '202-555-0133', Other_Phone: '202-555-0144' });
  for (const [id, Phone] of [['2', '2025550111'], ['3', '2025550122'], ['4', '2025550133'], ['5', '2025550144 X9']]) lead(id, { Phone });
  const { body } = await (await start()).check('Contacts', '1');
  assert.deepEqual(idsOf(body), ['Leads 2', 'Leads 3', 'Leads 4', 'Leads 5']);
});

test('a record does not match itself, but a lead and a contact may have the same ID', async () => {
  lead('1', { Phone: '202-555-0123', Mobile: '2025550123' });
  const app = await start();
  assert.equal((await app.check('Leads', '1')).body.result, 'no_match');
  contact('1', { Phone: '2025550123' });
  assert.deepEqual(idsOf((await app.check('Leads', '1')).body), ['Contacts 1']);
});

test('marks converted leads, and can check one', async () => {
  contact('1', { Phone: '202-555-0123' });
  lead('2', { Phone: '2025550123', Converted__s: true });
  lead('3', { Phone: '2025550123', Converted__s: false });
  const app = await start();
  const { body } = await app.check('Contacts', '1');
  assert.deepEqual(body.matches.map((m) => [m.id, m.converted]), [['2', true], ['3', false]]);
  assert.match(body.message, /Lead 2 \(Leads, converted\)/);
  assert.equal((await app.check('Leads', '2')).status, 200);
});

test('uses the default country', async () => {
  lead('1', { Phone: '020 7946 0123' });
  contact('2', { Phone: '+44 20 7946 0123' });
  assert.equal((await (await start({ DEFAULT_COUNTRY: 'GB' })).check('Leads', '1')).body.result, 'match');
  assert.equal((await (await start()).check('Contacts', '2')).body.result, 'no_match');
});

test('says so when the record has no readable number, and does not search', async () => {
  lead('1', { Phone: 'ask reception' });
  const { body } = await (await start()).check('Leads', '1');
  assert.equal(body.result, 'no_readable_phone');
  assert.ok(!crm.calls.some((c) => c.query));
});

test('reads more than one page of candidates', async () => {
  lead('1', { Phone: '202-555-0123' });
  for (let i = 0; i < 450; i++) lead(String(1000 + i), { Phone: `${200 + i}-555-0123` });
  lead('9999', { Phone: '+1 (202) 555-0123' });
  const { body } = await (await start()).check('Leads', '1');
  assert.deepEqual(idsOf(body), ['Leads 1002', 'Leads 9999']);
  assert.equal(crm.calls.filter((c) => /from Leads/.test(c.query)).length, 3);
});

test('READ_ALL finds numbers that end in other text', async () => {
  lead('1', { Phone: '202-555-0123' });
  lead('2', { Phone: '202-555-0123 (home)' });
  assert.equal((await (await start()).check('Leads', '1')).body.result, 'no_match'); // the documented gap
  assert.deepEqual(idsOf((await (await start({ READ_ALL: 'true' })).check('Leads', '1')).body), ['Leads 2']);
});

test('when time runs out, it keeps what it found and says so', async () => {
  lead('1', { Phone: '202-555-0123' });
  contact('2', { Phone: '2025550123' });
  crm.delayMs = (call) => (/from Leads/.test(call.query) ? 1500 : 0);
  const app = await start({}, { crmTimeMs: 400 });
  const { status, body } = await app.check('Leads', '1');
  assert.equal(status, 200);
  assert.deepEqual([body.result, body.complete, idsOf(body)], ['match', false, ['Contacts 2']]);
  crm.records.Contacts = [];
  const second = (await app.check('Leads', '1')).body;
  assert.deepEqual([second.result, second.complete], ['incomplete', false]);
  assert.equal((await app.reports()).body.reports[0].complete, false);
});

test('reports list matches, newest first, and a later check replaces an earlier one', async () => {
  lead('1', { Phone: '202-555-0123' });
  contact('2', { Phone: '2025550123' });
  lead('3', { Phone: '202-555-0199' });
  const app = await start();
  await app.check('Leads', '1');
  await app.check('Leads', '3');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await app.check('Contacts', '2');
  const { body } = await app.reports();
  assert.deepEqual(body.reports.map((r) => [r.module, r.record_id, r.match_count, r.matches]), [
    ['Contacts', '2', 1, [{ module: 'Leads', id: '1' }]],
    ['Leads', '1', 1, [{ module: 'Contacts', id: '2' }]]
  ]);
  crm.records.Contacts[0].Phone = '2025550188';
  await app.check('Leads', '1');
  assert.deepEqual((await app.reports()).body.reports.map((r) => r.record_id), ['2']);
  assert.equal(cat.rows.length, 3);
});

test('report pages neither repeat nor skip a row', async () => {
  for (let i = 1; i <= 120; i++) cat.rows.push({ ROWID: String(i), record_key: `Leads-${i}`, is_complete: 'true', match_count: '1', match_list: '[]', checked_ms: String(i) });
  const app = await start();
  const ids = [];
  for (const page of [1, 2, 3]) ids.push(...(await app.reports(page)).body.reports.map((r) => r.record_id));
  assert.equal(ids.length, 120);
  assert.equal(new Set(ids).size, 120);
  assert.equal((await app.reports('0')).status, 400);
});

test('20 webhooks for the same record at once leave one row', async () => {
  lead('1', { Phone: '202-555-0123' });
  contact('2', { Phone: '2025550123' });
  const app = await start();
  const replies = await Promise.all(Array.from({ length: 20 }, () => app.check('Leads', '1')));
  assert.ok(replies.every((r) => r.status === 200 && r.body.result === 'match'));
  assert.equal(cat.rows.length, 1);
});

test('an insert that the SDK sends twice still works', async () => {
  lead('1', { Phone: '202-555-0123' });
  const isInsert = (c) => c.method === 'POST' && c.path.startsWith('/table/');
  cat.dropAfter = isInsert;
  assert.equal((await (await start()).check('Leads', '1')).status, 200);
  assert.equal(cat.calls.filter(isInsert).length, 2);
  assert.equal(cat.rows.length, 1);
});

test('stores at most 100 matches, but the real count', async () => {
  lead('1', { Phone: '202-555-0123' });
  for (let i = 0; i < 230; i++) lead(`${10n ** 18n + BigInt(i)}`, { Phone: '2025550123', Converted__s: true });
  const app = await start();
  assert.equal((await app.check('Leads', '1')).body.matches.length, 230);
  const [report] = (await app.reports()).body.reports;
  assert.deepEqual([report.match_count, report.matches.length], [230, 100]);
});

test('needs the secret, before anything else happens', async () => {
  const app = await start();
  assert.equal((await app.send('POST', '/check', '{}', null)).status, 401);
  assert.equal((await app.send('GET', '/reports', undefined, 'x'.repeat(32))).status, 401);
  assert.equal((await (await start({ WEBHOOK_SECRET: 'replace-me' })).send('GET', '/reports', undefined, 'replace-me')).status, 500);
  assert.equal(cat.calls.length + crm.calls.length, 0);
});

test('turns down bad input', async () => {
  const app = await start();
  for (const body of ['', 'null', '[]', 'not json', '{"module":"Deals","record_id":"1"}', '{"module":"constructor","record_id":"1"}',
    '{"module":"Leads"}', '{"module":"Leads","record_id":1}', '{"module":"Leads","record_id":"1,2"}', '{"module":"Leads","record_id":"${Leads.Lead Id}"}']) {
    assert.equal((await app.send('POST', '/check', body)).status, 400, body);
  }
  assert.equal((await app.send('POST', '/check', 'x'.repeat(10_001))).status, 413);
  assert.equal((await app.send('GET', '/check')).status, 404);
  assert.equal((await app.check('Leads', '404')).body.error, 'record_not_found');
});

test('a wrong setup is explained in the log, not to the caller', async () => {
  for (const env of [{ ZOHO_DC: 'uk' }, { DEFAULT_COUNTRY: 'XX' }, { DEFAULT_COUNTRY: undefined }, { CONNECTION_NAME: '' }, { LEAD_PHONE_FIELDS: "Phone' or" }]) {
    const { status, body } = await (await start(env)).check('Leads', '1');
    assert.deepEqual([status, body], [500, { error: 'internal_error' }]);
    assert.match(logs.pop(), new RegExp(Object.keys(env)[0]));
  }
});

test('tries once more after a 401, but not when a scope is missing', async () => {
  lead('1', { Phone: '202-555-0123' });
  const app = await start();
  let first = true;
  crm.reply = () => { if (first) { first = false; return { status: 401, body: { code: 'INVALID_TOKEN' } }; } };
  assert.equal((await app.check('Leads', '1')).status, 200);
  crm.calls.length = 0;
  crm.reply = () => ({ status: 401, body: { code: 'OAUTH_SCOPE_MISMATCH' } });
  const { status, body } = await app.check('Leads', '1');
  assert.equal(status, 502);
  assert.match(body.message, /OAUTH_SCOPE_MISMATCH/);
  assert.equal(crm.calls.length, 1);
});

test('CRM errors give an error and no report, never "no match"', async () => {
  lead('1', { Phone: '202-555-0123' });
  const app = await start();
  for (const [reply, status] of [[{ status: 429, body: { code: 'TOO_MANY_REQUESTS' } }, 503], [{ status: 400, body: { code: 'INVALID_QUERY', message: '202-555-0123' } }, 502], [{ status: 200, body: {} }, 502]]) {
    crm.reply = (call) => (/from Contacts/.test(call.query) ? reply : null);
    assert.equal((await app.check('Leads', '1')).status, status);
  }
  assert.equal(cat.rows.length, 0);
});

test('an unparsable reply from Connections does not put its token in the log', async () => {
  cat.rawConnection = '{"data": {"headers": {"Authorization": "Zoho-oauthtoken 1000.fakeleak"';
  assert.equal((await (await start()).check('Leads', '1')).status, 502);
  assert.match(logs[0], /UNPARSABLE_RESPONSE/);
  cat.rawConnection = '{"data": {"headers": {"Authorization": "Zoho-oauthtoken 1000.fake\\nleak"}}}';
  assert.equal((await (await start()).check('Leads', '1')).body.error, 'bad_connection');
});

test('when Catalyst refuses a call under load, the caller is told to try again', async () => {
  lead('1', { Phone: '202-555-0123' });
  for (const part of ['/connection-details', '/table/']) {
    cat.refuse = (call) => call.path.startsWith(part);
    const { status, body } = await (await start()).check('Leads', '1');
    assert.deepEqual([status, body.error], [503, 'busy'], part);
  }
});

test('a connection that never answers does not hold the caller', async () => {
  const hangs = async () => ({ crmHeaders: () => new Promise(() => {}) });
  const { status, body } = await (await start({}, { connect: hangs, crmTimeMs: 50 })).check('Leads', '1');
  assert.deepEqual([status, body.error], [504, 'too_slow']);
});
