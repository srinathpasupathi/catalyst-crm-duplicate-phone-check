'use strict';

// A small local HTTP server for the few Catalyst API calls this repo makes, so that the tests
// run the real @zcatalyst packages without a Catalyst project. My approximation, not an
// official emulator. It refuses everything it doesn't know.

const http = require('node:http');

const PROJECT = '1000';
const ADMIN = 'fake-admin-credential';
const COLUMNS = { record_key: 255, is_complete: 255, match_count: 19, match_list: 10_000, checked_ms: 19 };

async function startFakeCatalyst() {
  const fake = { rows: [], calls: [], token: null, rawConnection: null, dropAfter: null, refuse: null };
  let lastId = 7000;
  const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
  // Values come back as text, the way the Data Store returns numbers.
  const text = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (key !== 'ROWID' && !(String(value).length <= COLUMNS[key])) fail(400, 'BAD_COLUMN');
    return [key, String(value)];
  }));

  function query(sql) {
    const one = /^SELECT ROWID FROM PhoneCheckReports WHERE record_key = '([\w-]+)' LIMIT 1$/.exec(sql);
    if (one) return fake.rows.filter((r) => r.record_key === one[1]).map((r) => ({ PhoneCheckReports: { ROWID: r.ROWID } }));
    const list = /^SELECT ([\w, ]+) FROM PhoneCheckReports WHERE match_count > 0 OR is_complete = 'false' ORDER BY checked_ms DESC LIMIT (\d+),(\d+)$/.exec(sql);
    if (!list || Number(list[3]) > 300) fail(400, 'INVALID_QUERY');
    const start = Math.max(Number(list[2]), 1) - 1; // rows count from 1, and 0 means 1
    return fake.rows
      .filter((r) => Number(r.match_count) > 0 || r.is_complete === 'false')
      .sort((a, b) => b.checked_ms - a.checked_ms)
      .slice(start, start + Number(list[3]))
      .map((r) => ({ PhoneCheckReports: Object.fromEntries(list[1].split(', ').map((c) => [c, r[c]])) }));
  }

  function answer(method, path, body) {
    if (path === '/connection-details' && method === 'GET') return { headers: { Authorization: `Zoho-oauthtoken ${fake.token}` }, parameters: {} };
    if (path === '/query' && method === 'POST') return query(body.query);
    if (path === '/table/PhoneCheckReports/row' && method === 'POST') {
      if (fake.rows.some((r) => r.record_key === body[0].record_key)) fail(409, 'DUPLICATE_VALUE');
      fake.rows.push({ ROWID: String(++lastId), ...text(body[0]) });
      return [fake.rows.at(-1)];
    }
    if (path === '/table/PhoneCheckReports/row' && method === 'PATCH') {
      const row = fake.rows.find((r) => r.ROWID === String(body[0].ROWID)) || fail(404, 'NO_ROW');
      return [Object.assign(row, text(body[0]))];
    }
    return fail(404, 'UNKNOWN_CALL');
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const path = new URL(req.url, 'http://localhost').pathname.replace(`/baas/v1/project/${PROJECT}`, '');
    const call = { method: req.method, path, body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined };
    fake.calls.push(call);
    // Calls overlap: each waits a moment before it reads or writes, in no fixed order.
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 8));
    let status = 200;
    let data;
    try {
      if (!String(req.headers.authorization).includes(ADMIN)) fail(403, 'NO_ACCESS');
      if (fake.refuse?.(call)) fail(429, 'TOO_MANY_REQUESTS'); // as Catalyst does under load
      data = answer(call.method, path, call.body);
    } catch (err) {
      status = err.status || 500;
      data = { error_code: err.code || 'FAKE_BUG', message: err.message };
    }
    if (fake.dropAfter?.(call)) {
      fake.dropAfter = null;
      return req.socket.destroy();
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(path === '/connection-details' && fake.rawConnection ? fake.rawConnection : JSON.stringify({ data }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // The SDK reads this variable when it builds the API address.
  process.env.X_ZOHO_CATALYST_CONSOLE_URL = `http://127.0.0.1:${server.address().port}`;
  fake.stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  return fake;
}

// What Catalyst adds to a request before the function sees it.
const catalystHeaders = {
  'x-zc-projectid': PROJECT,
  'x-zc-project-key': 'local',
  'x-zc-environment': 'Development',
  'x-zc-admin-cred-type': 'token',
  'x-zc-admin-cred-token': ADMIN,
  'x-zc-user-type': 'admin'
};

module.exports = { startFakeCatalyst, catalystHeaders, ADMIN };
