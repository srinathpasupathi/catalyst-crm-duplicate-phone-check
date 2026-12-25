'use strict';

const { AppError } = require('./errors');

// Read-only access to Zoho CRM. There is no function here that creates, changes, merges or
// deletes. The one POST is the Query API, which takes its SELECT in the request body.
//
// `getHeaders()` returns the Authorization header from Catalyst Connections.
// `deadline` is a time in milliseconds. No request and no wait for a token runs past it.
function createCrm({ api, getHeaders, deadline }) {
  let headers = null;

  // SDK calls have no timeout of their own, so the wait for the token ends here too.
  async function getHeadersInTime() {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new AppError(504, 'too_slow', 'Getting the token took too long')), Math.max(deadline - Date.now(), 0));
    });
    return Promise.race([getHeaders(), timeout]).finally(() => clearTimeout(timer));
  }

  async function send(method, path, body) {
    headers ??= await getHeadersInTime();
    let reply = await request(method, path, body);
    // A token can stop working early. Get the headers again and try once more.
    // A missing scope is a 401 too, but a new token won't fix that.
    if (reply.status === 401 && reply.code !== 'OAUTH_SCOPE_MISMATCH') {
      headers = await getHeadersInTime();
      reply = await request(method, path, body);
    }
    if (reply.status === 204) return { data: [] }; // nothing found
    if (reply.status === 200 && Array.isArray(reply.body?.data)) return reply.body;
    if (reply.status === 401 || reply.status === 403) {
      throw new AppError(502, 'crm_refused', `Zoho CRM refused the token (${reply.code}). Check the scopes and ZOHO_DC`);
    }
    if (reply.status === 429) throw new AppError(503, 'crm_limit', 'Zoho CRM is over its API limit');
    throw new AppError(502, 'crm_failed', `Zoho CRM answered ${reply.status} (${reply.code})`);
  }

  async function request(method, path, body) {
    const left = deadline - Date.now();
    if (left <= 0) throw new AppError(504, 'too_slow', 'Zoho CRM took too long');
    try {
      const response = await fetch(api + path, {
        method,
        headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(left)
      });
      const text = await response.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON, or empty */ }
      const code = /^[A-Z_]{1,60}$/.test(String(json?.code)) ? json.code : 'no code';
      return { status: response.status, code, body: json };
    } catch (err) {
      // The original error isn't passed on: it can quote a header.
      if (err?.name === 'TimeoutError') throw new AppError(504, 'too_slow', 'Zoho CRM took too long');
      throw new AppError(502, 'crm_unreachable', 'No answer from Zoho CRM');
    }
  }

  return {
    // https://www.zoho.com/crm/developer/docs/api/v8/get-records.html
    async getRecord(module, id, fields) {
      const converted = module === 'Leads' ? '&converted=both' : ''; // by default CRM leaves out converted leads
      const { data } = await send('GET', `/crm/v8/${module}?ids=${id}&fields=${fields.join(',')}${converted}`);
      return data.find((record) => String(record.id) === id) || null;
    },

    // Which of these leads were converted? Returns a Set of IDs. Up to 100 IDs at a time.
    async convertedLeads(ids) {
      const { data } = await send('GET', `/crm/v8/Leads?ids=${ids.join(',')}&fields=Converted__s&converted=both`);
      return new Set(data.filter((lead) => lead.Converted__s === true).map((lead) => String(lead.id)));
    },

    // https://www.zoho.com/crm/developer/docs/api/v8/Get-Records-through-COQL-Query.html
    async query(select, offset, limit) {
      const { data, info } = await send('POST', '/crm/v8/coql', { select_query: `${select} limit ${offset}, ${limit}` });
      return { records: data, more: info?.more_records === true };
    }
  };
}

module.exports = { createCrm };
