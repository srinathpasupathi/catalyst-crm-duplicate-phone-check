'use strict';

// The only file that uses the Catalyst SDK.

const { zcAuth } = require('@zcatalyst/auth');
const { Connections } = require('@zcatalyst/connections');
const { Datastore } = require('@zcatalyst/datastore');
const { AppError, safeToLog } = require('./errors');

const TABLE = 'PhoneCheckReports';

// Admin scope: the caller is Zoho CRM with a shared secret, not a signed-in user.
async function connect(req) {
  const app = await zcAuth.init(req, { scope: 'admin' });
  const datastore = new Datastore(app);

  // The keys look like "Leads-123". Nothing else gets into a query as text.
  async function rowId(key) {
    if (!/^(Leads|Contacts)-\d{1,20}$/.test(key)) throw new Error('Refused to put this value in a query');
    const rows = await datastore.executeZCQLQuery(`SELECT ROWID FROM ${TABLE} WHERE record_key = '${key}' LIMIT 1`);
    return rows?.[0]?.[TABLE].ROWID;
  }

  return {
    // Connections looks after the token. Never log or return what this gives you.
    async crmHeaders(name) {
      let headers;
      try {
        ({ headers } = (await new Connections(app).getConnectionCredentials(name)) || {});
      } catch (err) {
        if (err?.statusCode === 429) throw err; // too many calls at once, see app.js
        // Only the code. The original message can hold the whole reply, token included.
        throw new AppError(502, 'bad_connection', `Catalyst gave no credentials (${safeToLog(err).code}). Check that the connection exists and is active`);
      }
      const value = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
      // Check it here, because fetch puts an invalid header value in its error message.
      if (typeof value !== 'string' || !/^[\x21-\x7e]+( [\x21-\x7e]+)?$/.test(value)) {
        throw new AppError(502, 'bad_connection', 'The connection gave no usable Authorization header');
      }
      return { Authorization: value };
    },

    // One row per checked record. A repeated webhook replaces the row. If two checks of the same
    // record run at once, the last one to finish stays, and both have just read the same CRM data.
    async saveReport(row) {
      try {
        await datastore.table(TABLE).insertRow(row);
      } catch (err) {
        if (err?.code !== 'DUPLICATE_VALUE') throw err;
        const ROWID = await rowId(row.record_key);
        if (!ROWID) throw err;
        await datastore.table(TABLE).updateRow({ ...row, ROWID });
      }
    },

    // Records with matches, and checks that ran out of time. Newest first. LIMIT counts rows from 1.
    async listReports(page, size) {
      const rows = await datastore.executeZCQLQuery(
        `SELECT record_key, is_complete, match_count, match_list, checked_ms FROM ${TABLE} ` +
        `WHERE match_count > 0 OR is_complete = 'false' ORDER BY checked_ms DESC LIMIT ${(page - 1) * size + 1},${Number(size)}`
      );
      return (rows || []).map((row) => row[TABLE]);
    }
  };
}

module.exports = { connect };
