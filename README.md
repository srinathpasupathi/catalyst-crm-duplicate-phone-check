# Duplicate phone check for Zoho CRM, on Catalyst by Zoho

Finds Zoho CRM leads and contacts that share a phone number, even when it's written in different formats. It's one small function on [Catalyst by Zoho](https://catalyst.zoho.com/).

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

**Not tested against a real Zoho CRM.** No CRM account or connection was used, so the CRM queries, the token from Connections, the webhook and the button are untested. The Catalyst side was tested live. See [Status](#status), and try step 6 with a test record before you rely on it.

## Try CRM's own check first

Zoho CRM can mark a field as unique, and can check new leads against contacts ([docs](https://help.zoho.com/portal/en/kb/crm/manage-crm-data/duplication-management/articles/check-duplicate-records)). It also has tools to merge duplicates. If your phone numbers are all written the same way, use those.

This example is for the other case, where `(202) 555-0123`, `+1 202.555.0123` and `2025550123 x12` are all in your CRM.

## What it does

- A CRM workflow or button sends the ID of a lead or contact.
- The function reads the record, puts its phone numbers into one format, and looks for the same numbers in leads and contacts.
- It answers with the matches, and stores the result so you can list it later.
- It never changes, merges or deletes a CRM record. The connection needs only read scopes.

## How it fits together

```text
CRM workflow webhook or button
        |  POST /check {"module":"Leads","record_id":"..."}
        v
functions/duplicate_phone_check
        +--> Connections: the CRM token
        +--> Zoho CRM: read the record, then query for candidates
        +--> compare with libphonenumber-js
        +--> Data Store: PhoneCheckReports  <--- GET /reports
```

| File | What's in it |
| --- | --- |
| `app.js` | routes, the secret, settings and replies |
| `check.js` | finds and compares |
| `phone.js` | puts a number into one format |
| `queries.js` | builds the CRM queries |
| `crm.js` | the read-only CRM calls |
| `data-centres.js` | the API domain of each data centre |
| `errors.js` | what may be logged |
| `catalyst.js` | the only file that uses the Catalyst SDK |

## How it finds other formats

CRM compares text, so it can't tell that two formats are the same number. The function asks CRM for every number that ends in the same two digits, plus every number that contains an `x` or a `#`, because those may have an extension. Then it compares them itself with [libphonenumber-js](https://www.npmjs.com/package/libphonenumber-js).

It uses CRM's [Query API](https://www.zoho.com/crm/developer/docs/api/v8/COQL-Overview.html) (COQL). The Search API can miss a record that was [only just created](https://www.zoho.com/crm/developer/docs/api/v8/search-records.html), and a new record is exactly what a workflow sends.

## Set it up

The quickest way is to open the repo in Claude Code, Codex or Cursor and paste the prompt from [PROMPT.md](PROMPT.md).

To do it yourself, you need Node.js 22 or later (I use 24), a Catalyst project, and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. Link the folder to your project. It keeps the existing `catalyst.json`. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   ```

2. In the console, open **CloudScale > Connections** and create a connection with the default service **Zoho CRM** ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/connections/establish-default-connection/)). Choose these scopes and no others. You can't change them later.

   - `ZohoCRM.modules.leads.READ`
   - `ZohoCRM.modules.contacts.READ`
   - `ZohoCRM.coql.READ`

3. Open **CloudScale > Data Store** and create a table called `PhoneCheckReports`.

   | Column | Type | Mandatory | Unique |
   | --- | --- | --- | --- |
   | `record_key` | Var Char | yes | **yes** |
   | `is_complete` | Var Char | yes | no |
   | `match_count` | BigInt | yes | no |
   | `match_list` | Text | yes | no |
   | `checked_ms` | BigInt | yes | no |

   Clear all permissions of the **App User** role for this table ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/)). The function uses admin scope.

4. Copy the config file. Git ignores the copy.

   ```bash
   cp functions/duplicate_phone_check/catalyst-config.example.json functions/duplicate_phone_check/catalyst-config.json
   ```

   | Variable | Value |
   | --- | --- |
   | `WEBHOOK_SECRET` | a long random value, for example from `openssl rand -hex 32` |
   | `ZOHO_DC` | where the CRM account lives: `us`, `eu`, `in`, `au`, `jp`, `ca`, `sa`, `ae` or `cn` |
   | `CONNECTION_NAME` | the Connection Link Name |
   | `DEFAULT_COUNTRY` | the country of numbers without a country code, such as `US` or `GB` |
   | `LEAD_PHONE_FIELDS`, `CONTACT_PHONE_FIELDS` | API names of the phone fields to compare |
   | `READ_ALL` | `true` compares every phone number in CRM. Slower, misses less, and doesn't need `like` |

   Check the field names in CRM under **Setup > Developer Hub > APIs and SDKs > API Names**. The defaults are the names in Zoho's sample replies: `Phone` and `Mobile` in [Field Metadata](https://www.zoho.com/crm/developer/docs/api/v8/field-meta.html), and for contacts also `Home_Phone` and `Other_Phone` in [Subforms](https://www.zoho.com/crm/developer/docs/api/v8/subforms.html). Your CRM can differ. A name that doesn't exist makes the query fail.

5. Test and deploy. The deploy prints the function's URL.

   ```bash
   npm run setup
   npm test
   catalyst deploy --only functions:duplicate_phone_check
   ```

6. Try it with the ID of a record.

   ```bash
   URL=https://YOUR_PROJECT_DOMAIN/server/duplicate_phone_check
   curl -H "x-webhook-secret: YOUR_SECRET" $URL/check -d '{"module":"Leads","record_id":"RECORD_ID"}'
   curl -H "x-webhook-secret: YOUR_SECRET" "$URL/reports?page=1"
   ```

## Connect Zoho CRM

**With a workflow.** Nobody sees the reply to a webhook, so look at `/reports` afterwards.

1. Go to **Setup > Automation > Actions > Webhooks** and click **Configure Webhook**.
2. Choose **POST**, enter the function URL with `/check` at the end, and pick the module Leads.
3. Under **Header > Custom Parameters**, add `x-webhook-secret` with your secret.
4. Under **Body**, choose **Raw** and **JSON**, and enter this:

   ```json
   { "module": "Leads", "record_id": "${Leads.Lead Id}" }
   ```

5. Go to **Setup > Automation > Workflow Rules** and add the webhook to a rule, for example when a lead is created or its phone number changes.
6. Do the same for Contacts. Use `"module": "Contacts"`, and type `#` in the body to pick the contact's ID field.

**With a button.** Create a [custom button](https://help.zoho.com/portal/en/kb/crm/customize-crm-account/custom-links-and-buttons/articles/custom-buttons) on the record's details page, and write a function for it. Give the function a string argument `leadId` and map it to the lead's ID. I wrote this from the [invokeUrl docs](https://www.zoho.com/deluge/help/webhook/invokeurl-api-task.html) and haven't run it in CRM:

```text
headers = Map();
headers.put("x-webhook-secret", "YOUR_SECRET");
headers.put("Content-Type", "application/json");
response = invokeurl
[
  url: "https://YOUR_PROJECT_DOMAIN/server/duplicate_phone_check/check"
  type: POST
  headers: headers
  body: "{\"module\":\"Leads\",\"record_id\":\"" + leadId + "\"}"
];
return response.get("message");
```

Don't use a button that opens the URL directly. The secret would be in the browser.

## The API

Both routes need the `x-webhook-secret` header.

`POST /check` answers like this:

```json
{
  "module": "Leads",
  "record_id": "100000000000001",
  "message": "Same phone number: Sam Example (Contacts).",
  "result": "match",
  "complete": true,
  "matches": [
    {
      "module": "Contacts",
      "id": "100000000000002",
      "name": "Sam Example",
      "same": [{ "field": "Phone", "other_field": "Mobile", "different_extension": false }]
    }
  ]
}
```

| `result` | Meaning |
| --- | --- |
| `match` | at least one other record has the number |
| `no_match` | none found, and every candidate was compared |
| `incomplete` | none found, but time ran out |
| `no_readable_phone` | the record has no phone number that can be read |

Matching leads also have `converted`. If CRM fails, you get a 502, 503 or 504, and no report is stored. You also get a 503 if Catalyst refuses a call because too many run at once.

`GET /reports?page=1` lists the checks with matches and the ones that ran out of time, 50 per page, newest first. It stores and returns only IDs, no names or phone numbers.

## Things that can catch you out

- **The secret opens customer names.** `POST /check` answers with the names and IDs of matching records. Anyone who has the secret can ask about any lead or contact, so keep it out of web pages and shared scripts.
- **A shared number isn't always a duplicate.** Families and offices share numbers. `different_extension` is a hint that it's the same company, not the same person. A person should decide, which is why nothing gets merged here.
- **Some formats are missed.** Text after the number, such as `202-555-0123 (home)`, isn't found unless `READ_ALL` is `true`. Two numbers in one field can't be read at all.
- **The default country matters.** `020 7946 0123` is a London number only if `DEFAULT_COUNTRY` is `GB`. If you store numbers from several countries without a country code, some will be read wrong.
- **Check the query in your own CRM first.** The docs are unclear about `like` on phone fields. The [COQL docs](https://www.zoho.com/crm/developer/docs/api/v8/Get-Records-through-COQL-Query.html) list it for text fields and don't mention the phone type. The [GraphQL docs](https://www.zoho.com/crm/developer/docs/api/graphql/filter-response.html) use it on `Mobile` and say it behaves like COQL. If CRM turns the query down, you get `crm_failed` with CRM's code. Then set `READ_ALL` to `true`: it asks only for `is not null`.
- **Encrypted phone fields need `READ_ALL`.** The same COQL page says that encrypted fields that aren't numbers support only `is null` and `is not null`.
- **Converted leads may be missing.** `Converted__s` and `converted=both` are [documented for Get Records](https://www.zoho.com/crm/developer/docs/api/v8/get-records.html), and the code uses them there. The COQL docs don't say whether a query returns converted leads. If it doesn't, you'll still find the contact that the lead became.
- **A missing connection looks like a server error.** Measured on 25 December 2026 in the Development environment: asking for a connection that doesn't exist gave `INTERNAL_SERVER_ERROR`. If you see that code, check `CONNECTION_NAME` first.
- **CRM doesn't wait long.** In [tests with a real CRM account](https://github.com/srinathpasupathi/zoho-crm-webhook-starter) on 11 December 2026, an 8-second reply worked and a 12-second one didn't. So the function stops asking CRM after 5 seconds and says `"complete": false`.
- **Each check costs API credits.** It's one call for the record, one for matching leads, and at least two queries at [1 credit per 200 records](https://www.zoho.com/crm/developer/docs/api/v8/COQL-Overview.html). With `READ_ALL`, it's 3 credits per 2,000 records.
- **A big import can hit CRM's limits.** CRM allows [10 of these queries at a time](https://www.zoho.com/crm/developer/docs/api/v8/api-limits.html), and each check runs two. The function then answers 503.
- **Reports get old.** A report shows what was true at the time of the check. If you fix the other record, check this one again.
- **On Node 20, npm quietly installs an old SDK.** `npm install @zcatalyst/auth` gives you 0.0.4 instead of 1.0.1, because the 1.x packages ask for Node 22 or later. This repo pins the exact versions and runs on the `node24` stack.
- **Data Store rows count from 1.** Measured on 25 December 2026 in the Development environment, `LIMIT 0,6` and `LIMIT 1,6` returned the same rows. Pages that start at 0, 50 and 100 would repeat a row each time.
- **A deploy replaces all environment variables** with the ones in `catalyst-config.json`. Keep the file complete.
- **Always pass the app to the service class**, so calls run with the scope you chose.

## When not to use this

- You want to stop a duplicate from being saved. This runs after the record is saved. Use a unique field in CRM.
- You want to clean up a whole CRM once. Export the records and compare them in one go.
- Your CRM is so large that checks run out of time. Then keep your own table of normalised numbers instead of asking CRM each time.

## Status

Tested on 25 December 2026.

- **Live, in the Development environment** (India data centre, stack `node24`): both routes without the secret and with a wrong one, bad input, and a connection that doesn't exist. With a stand-in for CRM inside the function and the real Data Store: matches, a check that runs out of time, replaced reports, 230 matches, and three pages of reports. 20 overlapping checks of one record left one row in 15 of 15 rounds. No reply and no log line had a phone number or a token in it. The details are in [RESULTS.md](RESULTS.md).
- **Only locally**, with 30 automated tests on Node.js 24: lost connections, broken replies, hanging calls and CRM errors. The tests run the real `@zcatalyst` packages against a small fake Catalyst API and a fake Zoho CRM in `test/`, both written from the public docs.
- **Not tested:** anything with a real Zoho CRM. That includes the COQL queries, a working connection, the workflow webhook and the button. Production and other data centres weren't tested either.

All people are made up, and all phone numbers come from ranges reserved for examples.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-stripe-to-zoho-books](https://github.com/srinathpasupathi/catalyst-stripe-to-zoho-books): record Stripe payments and refunds once in Zoho Books
- [catalyst-zoho-token-service](https://github.com/srinathpasupathi/catalyst-zoho-token-service): call Zoho APIs with a valid access token
- [catalyst-ai-support-triage](https://github.com/srinathpasupathi/catalyst-ai-support-triage): sort support messages with Claude and fall back to a person
- [catalyst-api-keys](https://github.com/srinathpasupathi/catalyst-api-keys): add API keys and rate limits to an API

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
