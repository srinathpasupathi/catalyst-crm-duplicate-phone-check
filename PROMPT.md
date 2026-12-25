# The prompt

Open this folder in Claude Code, Codex or Cursor and paste this:

```text
Set up this duplicate phone check in my own Catalyst project and connect it to my Zoho CRM.
Read README.md and AGENTS.md first.

1. Check that I have Node 22 or later, and that the Catalyst CLI is installed and logged in.
   If not, tell me what to run and wait.
2. Run `npm run setup` and `npm test`. Stop if a test fails.
3. Show me my Catalyst projects and ask which one to use. Don't pick one for me.
4. Run `catalyst init` for that project. Keep the existing catalyst.json and functions folder.
5. Tell me how to create the Zoho CRM connection with the three read scopes from the README. I'll do the sign-in.
   Ask me for the Connection Link Name and the data centre of my CRM account.
6. The PhoneCheckReports table has to exist. Create it if you have a tool for it, otherwise give me the exact
   console steps. record_key must be unique. The App User role must have no permissions on it.
7. Ask which country my numbers without a country code are from, and which phone fields I use.
8. Copy functions/duplicate_phone_check/catalyst-config.example.json to catalyst-config.json in the same folder
   and fill it in. Put a new random value in WEBHOOK_SECRET. Don't print it and don't commit it.
9. Show me what will be deployed and ask before you deploy.
   Then run `catalyst deploy --only functions:duplicate_phone_check`.
10. Ask me for the ID of a test lead and check it. If CRM turns the query down, tell me. READ_ALL=true
    is the documented way out: it is slower and doesn't use `like`.
11. Tell me exactly what to enter in Zoho CRM for the webhook or the button, and where to find the secret.

Don't add anything that changes, merges or deletes CRM records.
```
