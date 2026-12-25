# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Finds Zoho CRM leads and contacts that share a phone number. One Advanced I/O function on Catalyst by Zoho, in `functions/duplicate_phone_check`.

## Commands

- `npm run setup` installs the function's packages. Use Node 24 (22 is the minimum).
- `npm test` runs everything. No Catalyst or Zoho account is needed.
- `catalyst deploy --only functions:duplicate_phone_check` deploys. Ask the user first.

## Layout

- `app.js`: routes, secret, settings. `check.js`: finds and compares. `phone.js`: one number format. `queries.js`: COQL. `crm.js`: CRM calls. `errors.js`: what may be logged.
- `catalyst.js` is the only file that uses the SDK.
- `test/fake-crm.js` accepts only the COQL and the calls that the public docs describe. If you need a new one, check it in the docs, then teach it to the fake.

## Don't change these

- Read-only. No create, update, merge or delete call to CRM, and no write scopes. The tests fail on any other call.
- The request body only names a record. Read the phone number from CRM, not from the body.
- Compare with `readPhone`, never as text. CRM's answer is only a list of candidates.
- Use `isPossible()`, not `isValid()`. The second one turns away numbers from ranges that the library doesn't know yet.
- Only two digits and configured field names go into a COQL query. Field names are checked against a pattern.
- If something fails or time runs out, never answer `no_match`.
- Don't store or log names or phone numbers. Log errors only through `safeToLog`.
- `record_key` stays unique. Save with an insert, and update when it's a duplicate. Two checks of the same record at once do no harm: the last one stays.
- Use made-up people and numbers from reserved ranges in tests: US 555-0100 to 555-0199, UK 020 7946 0xxx and 07700 900xxx.

## Facts this code relies on

- `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` silently picks 0.0.4. Keep the exact pins, and check that the lockfile says 1.x.
- `getConnectionCredentials(name)` resolves to `{ headers, parameters }`. Measured on 25 December 2026: for a connection that doesn't exist, it fails with `INTERNAL_SERVER_ERROR`.
- SDK calls have no timeout, and under load they can fail with status 429.
- Always pass the app to the service class, so calls run with the scope you chose. Pass a scope to `zcAuth.init` every time.
- Failed SDK calls reject with a plain object `{ statusCode, code, message }`. The message can quote a whole reply.
- The SDK sends a request again when the connection breaks, writes included.
- Data Store numbers come back as text. `LIMIT start,count` counts rows from 1. A SELECT returns at most 300 rows by default.
- COQL: at most 25 criteria and 2,000 records per call, brackets around each pair of conditions, and `limit offset, count` with the offset from 0.
- The docs don't say that COQL accepts `like` on phone fields, or that it returns converted leads. Neither was tested with a real CRM.
- Zoho CRM answers 204 with no body when nothing is found.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
