'use strict';

// A fake Zoho CRM that knows two read-only calls: Get Records with ids, and the Query API.
// It follows the public docs and refuses what they don't describe. All records are made up.

const http = require('node:http');

async function startFakeCrm() {
  const fake = { records: { Leads: [], Contacts: [] }, calls: [], token: '1000.faketoken.1', reply: null, delayMs: 0 };
  const FIELDS = {
    Leads: ['id', 'Full_Name', 'Phone', 'Mobile', 'Converted__s'],
    Contacts: ['id', 'Full_Name', 'Phone', 'Mobile', 'Home_Phone', 'Other_Phone']
  };
  const invalid = (why) => { throw Object.assign(new Error(why), { status: 400, code: 'INVALID_QUERY' }); };
  const pick = (record, fields) => Object.fromEntries(['id', ...fields].map((f) => [f, record[f] ?? null]));
  const known = (module, field) => (FIELDS[module].includes(field) ? field : invalid(`No field ${field}`));

  function condition(module, text) {
    const filled = /^(\w+) is not null$/.exec(text);
    if (filled) return (record) => record[known(module, filled[1])] != null;
    // The documented patterns have % at the start, at the end, or both.
    const like = /^(\w+) like '(%?)([^%']+)(%?)'$/.exec(text) || invalid(`Bad condition: ${text}`);
    const [, field, before, part, after] = like;
    known(module, field);
    return (record) => {
      const value = record[field];
      if (value == null) return false;
      if (before && after) return value.includes(part);
      return before ? value.endsWith(part) : value.startsWith(part);
    };
  }

  // "((A or B) or C)": each pair needs its own brackets.
  function where(module, text) {
    let count = 0;
    const parse = (part) => {
      const inner = /^\((.*)\)$/.exec(part)?.[1];
      if (inner === undefined) { count++; return condition(module, part); }
      let depth = 0;
      let quoted = false;
      for (let i = 0; i < inner.length; i++) {
        if (inner[i] === "'") quoted = !quoted;
        if (quoted) continue;
        if (inner[i] === '(') depth++;
        if (inner[i] === ')') depth--;
        if (depth === 0 && inner.startsWith(' or ', i)) {
          const [left, right] = [parse(inner.slice(0, i)), parse(inner.slice(i + 4))];
          return (record) => left(record) || right(record);
        }
      }
      return parse(inner);
    };
    const test = parse(text);
    if (count > 25) invalid('More than 25 criteria');
    return test;
  }

  function coql(sql) {
    const m = /^select ([\w, ]+) from (Leads|Contacts) where (\(.+\)) order by id asc limit (\d+), (\d+)$/.exec(sql) || invalid(`Bad query: ${sql}`);
    const [, columns, module, criteria, offset, limit] = m;
    if (Number(limit) > 2000) invalid('LIMIT above 2000');
    const fields = columns.split(', ').map((f) => known(module, f));
    const all = fake.records[module].filter(where(module, criteria)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    const page = all.slice(Number(offset), Number(offset) + Number(limit));
    return { data: page.map((r) => pick(r, fields)), info: { count: page.length, more_records: all.length > Number(offset) + page.length } };
  }

  function answer(method, url, body) {
    if (method === 'POST' && url.pathname === '/crm/v8/coql') return coql(body.select_query);
    const module = /^\/crm\/v8\/(Leads|Contacts)$/.exec(url.pathname)?.[1];
    if (method !== 'GET' || !module) throw Object.assign(new Error('Unknown call'), { status: 404, code: 'INVALID_URL_PATTERN' });
    const ids = url.searchParams.get('ids').split(',');
    const fields = url.searchParams.get('fields').split(',').map((f) => known(module, f));
    const converted = url.searchParams.get('converted') || 'false';
    const data = fake.records[module].filter((r) => ids.includes(r.id) && (converted === 'both' || String(Boolean(r.Converted__s)) === converted));
    return { data: data.map((r) => pick(r, fields)), info: { more_records: false } };
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    const url = new URL(req.url, 'http://localhost');
    const call = { method: req.method, path: url.pathname, query: body?.select_query };
    fake.calls.push(call);
    let status = 200;
    let reply;
    try {
      if (req.headers.authorization !== `Zoho-oauthtoken ${fake.token}`) throw Object.assign(new Error('invalid oauth token'), { status: 401, code: 'INVALID_TOKEN' });
      reply = answer(req.method, url, body);
      if (!reply.data.length) { status = 204; reply = undefined; }
    } catch (err) {
      status = err.status || 500;
      reply = { code: err.code || 'FAKE_BUG', message: err.message, status: 'error' };
    }
    const custom = fake.reply?.(call);
    if (custom) ({ status, body: reply } = custom);
    const delay = typeof fake.delayMs === 'function' ? fake.delayMs(call) : fake.delayMs;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(reply === undefined ? '' : JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.centres = { us: { api: `http://127.0.0.1:${server.address().port}` } };
  fake.stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  return fake;
}

module.exports = { startFakeCrm };
