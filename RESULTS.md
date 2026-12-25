# Test results

Measured on 25 December 2026 against a real Catalyst project, with Claude Code driving the tests. They are observations from one morning, not a documented guarantee.

No Zoho CRM account or connection was used. A stand-in for CRM answered instead. It follows the public docs, so it shows how this code behaves, not whether CRM accepts the queries.

## Setup

| | |
|---|---|
| Catalyst environment | Development, India data centre |
| Function | Advanced I/O, stack `node24` |
| Packages | `@zcatalyst/auth` 1.0.1, `@zcatalyst/connections` 1.0.0, `@zcatalyst/datastore` 1.0.0, `libphonenumber-js` 1.13.19 |
| Table | `PhoneCheckReports`, as in the README, no permissions for `App User` |
| Data | Made up. The functions were deleted afterwards |

Other tests ran in the same project at the same time.

## The endpoint

```bash
curl -H "x-webhook-secret: $SECRET" "$URL/check" -d '{"module":"Leads","record_id":"100000000000001"}'
```

| Request | Answer |
|---|---|
| `POST /check`, `GET /reports` or `/` without the secret | 401 |
| A wrong secret, or the secret in the URL | 401 |
| `GET /reports` with an empty table | 200, no reports |
| `page=0`, or a page with a quote in it | 400 |
| Not JSON, module `Deals`, ID `1,2`, ID as a number | 400 |
| A body of 20,000 bytes | 413 |
| `GET /check`, or `/` | 404 |
| `POST /check`, but the connection doesn't exist | 502, see below |

```text
{"error":"bad_connection","message":"Catalyst gave no credentials (INTERNAL_SERVER_ERROR). Check that the connection exists and is active"}
```

## Reports in the Data Store

A temporary function ran the same code with the real Data Store. The stand-in for CRM ran on a local port inside the function. Three runs, the same results each time:

| Test | Result |
|---|---|
| `(202) 555-0123` in a lead, `+1 202.555.0123` in a contact | `match` |
| A number that nobody else has | `no_match`, and not in the list |
| 20 checks of the same record, started together, 5 rounds per run | 20 times 200 and one row, in all 15 rounds |
| CRM is too slow for leads | `match` with `"complete": false`, the row is replaced |
| The other record was fixed, then checked again | the report leaves the list |
| 230 matches, all converted leads | 230 in the reply and in `match_count`, 100 stored, 6,301 characters |

In one of the runs, 120 more records were checked, five at a time. All got a 200. The list then had 132 reports on three pages: none twice, newest first.

Every reply and every log line was searched for phone numbers and for the made-up token: none found. The log lines were caught inside the function, not read back from the Catalyst console.

## Not tested

- The COQL queries, `like` on phone fields, converted leads in query results, and the default field names in a real CRM.
- A working connection, the workflow webhook and the button.
- Production, other data centres, and what a signed-in App User can reach.
- Lost connections, broken SDK replies and refused calls are covered by local tests only.
