'use strict';

const { createHash, timingSafeEqual } = require('node:crypto');
const { AppError, safeToLog } = require('./errors');
const { centreFor } = require('./data-centres');
const { isSupportedCountry } = require('./phone');
const { createCrm } = require('./crm');
const { checkRecord } = require('./check');

const MAX_BODY_BYTES = 10_000;
const PAGE_SIZE = 50;
const STORED_MATCHES = 100; // match_list is a Text column, which holds 10,000 characters
// Zoho CRM waits only a few seconds for a webhook, so stop asking CRM after 5.
const CRM_TIME_MS = 5_000;

// Tests pass their own `centres`, which point to a fake Zoho CRM.
function createHandler({ connect, env = process.env, centres, log = console.error, crmTimeMs = CRM_TIME_MS }) {
  async function route(req) {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    checkSecret(req.headers['x-webhook-secret'], env.WEBHOOK_SECRET);
    if (req.method === 'POST' && pathname === '/check') return check(req);
    if (req.method === 'GET' && pathname === '/reports') return reports(req, searchParams);
    throw new AppError(404, 'not_found', 'Use POST /check or GET /reports');
  }

  async function check(req) {
    const deadline = Date.now() + crmTimeMs;
    const settings = readSettings(env, centres);
    const { module, record_id: id } = await readBody(req);
    // The body only says which record. The phone number is read from CRM.
    if (!Object.hasOwn(settings.fields, String(module))) throw new AppError(400, 'bad_request', 'module must be Leads or Contacts');
    if (typeof id !== 'string' || !/^\d{1,20}$/.test(id)) throw new AppError(400, 'bad_request', 'record_id must be a string of digits');

    const catalyst = await connect(req);
    const crm = createCrm({ api: settings.api, deadline, getHeaders: () => catalyst.crmHeaders(settings.connection) });
    const report = await checkRecord({ crm, module, id, ...settings });

    // Names and phone numbers stay in CRM. The table holds only IDs.
    await catalyst.saveReport({
      record_key: `${module}-${id}`,
      is_complete: String(report.complete),
      match_count: report.matches.length,
      match_list: JSON.stringify(report.matches.slice(0, STORED_MATCHES)
        .map((match) => ({ module: match.module, id: match.id, ...(match.converted && { converted: true }) }))),
      checked_ms: Date.now()
    });
    return { module, record_id: id, message: describe(report), ...report };
  }

  async function reports(req, searchParams) {
    const page = searchParams.get('page') ?? '1';
    if (!/^[1-9]\d{0,5}$/.test(page)) throw new AppError(400, 'bad_request', 'page must be a number from 1');
    const rows = await (await connect(req)).listReports(Number(page), PAGE_SIZE);
    return {
      page: Number(page),
      reports: rows.map((row) => {
        const [module, id] = row.record_key.split('-');
        return {
          module,
          record_id: id,
          complete: String(row.is_complete) === 'true',
          match_count: Number(row.match_count), // the Data Store returns numbers as text
          matches: JSON.parse(row.match_list),
          checked_at: new Date(Number(row.checked_ms)).toISOString()
        };
      })
    };
  }

  return async (req, res) => {
    let status = 200;
    let body;
    try {
      body = await route(req);
    } catch (problem) {
      // Catalyst limits how many calls run at once. That passes, so say "try again".
      const err = problem?.statusCode === 429 ? new AppError(503, 'busy', 'Catalyst is busy. Try again') : problem;
      const known = err instanceof AppError;
      status = known ? err.status : 500;
      if (status >= 500) log('duplicate_phone_check', JSON.stringify(safeToLog(err)));
      // Setup mistakes go to the log. The caller only learns that something is wrong.
      body = known && err.code !== 'bad_config' ? { error: err.code, message: err.message } : { error: 'internal_error' };
    }
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
}

// One line for a person who pressed a button in CRM.
function describe({ result, complete, matches }) {
  if (result === 'no_readable_phone') return 'This record has no phone number that can be read.';
  const rest = complete ? '' : ' The check ran out of time, so there may be more.';
  if (!matches.length) return complete ? 'No other lead or contact has this phone number.' : `Nothing found yet.${rest}`;
  const names = matches.slice(0, 5).map((m) => `${m.name || 'No name'} (${m.module}${m.converted ? ', converted' : ''})`);
  const more = matches.length > 5 ? ` and ${matches.length - 5} more` : '';
  return `Same phone number: ${names.join(', ')}${more}.${rest}`;
}

function readSettings(env, centres) {
  const bad = (message) => { throw new AppError(500, 'bad_config', message); };
  const { api } = centreFor(env.ZOHO_DC, centres);
  if (!env.CONNECTION_NAME) bad('CONNECTION_NAME is not set');
  if (!isSupportedCountry(env.DEFAULT_COUNTRY)) bad('DEFAULT_COUNTRY must be a two-letter code such as US or GB');
  const list = (name, fallback) => {
    const fields = (env[name] || fallback).split(',').map((field) => field.trim());
    // These go into a query, so only API names are allowed.
    if (!fields.every((field) => /^[A-Za-z]\w{0,99}$/.test(field))) bad(`${name} must be API names, separated by commas`);
    return [...new Set(fields)];
  };
  return {
    api,
    connection: env.CONNECTION_NAME,
    country: env.DEFAULT_COUNTRY,
    readAll: env.READ_ALL === 'true',
    fields: {
      Leads: list('LEAD_PHONE_FIELDS', 'Phone,Mobile'),
      Contacts: list('CONTACT_PHONE_FIELDS', 'Phone,Mobile,Home_Phone,Other_Phone')
    }
  };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'The body is too large');
  try {
    return Object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch {
    throw new AppError(400, 'bad_request', 'The body must be JSON');
  }
}

function checkSecret(given, expected) {
  if (!expected || expected.length < 32) throw new AppError(500, 'bad_config', 'WEBHOOK_SECRET must have at least 32 characters');
  const hash = (value) => createHash('sha256').update(String(value ?? '')).digest();
  if (!timingSafeEqual(hash(given), hash(expected))) throw new AppError(401, 'unauthorized', 'Wrong or missing x-webhook-secret');
}

module.exports = { createHandler };
