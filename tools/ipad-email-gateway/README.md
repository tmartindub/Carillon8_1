# Westminster Chimes and Carillon Bells — iPad email gateway

This cloud service is an independent sending gateway for the iPad app. Reports are sent in the **email body**, with no attachment. The gateway builds a formatted HTML alternative using 18-pixel Arial body text with normal font weight throughout and 1.5 line spacing, with the original plain text retained as a fallback. Daily reports have a blue-and-orange heading, organization and date, a Time / Song / Playlist / Repeats schedule table, and separate readable administration and activity lists. Every dynamic value is escaped after parsing; clients cannot submit arbitrary HTML.

Formatting recognizes only the existing daily-report title and its three exact, ordered section markers. Unrecognized, legacy, test and alert messages remain safe HTML paragraphs. Ambiguous schedule rows (including names containing the ` | ` separator) are shown intact across the table instead of dropping or misassigning data. Formatting does not change message fingerprints or resend previously accepted message IDs.

## Hosting and Gmail configuration

Deploy the Worker to a Cloudflare account. The Worker uses its `workers.dev` HTTPS address and a SQLite-backed Durable Object to remember sending outcomes. No custom domain or PHP host is required. Hosting remains subject to Cloudflare's account limits; do not enable a paid plan without the owner's approval.

The existing Gmail account and valid Gmail app password can be reused. The gateway uses Gmail's implicit TLS endpoint on **465**, rather than the imported STARTTLS reference port of 587. This is intentional: the pinned SMTP package treats STARTTLS as optional, whereas implicit TLS guarantees that authentication is never sent over a plaintext connection. Certificate validation is not disabled. The original imported SMTP settings remain unchanged in the iPad's schedule compatibility data.

Public deployment variables in `wrangler.jsonc` specify `smtp.gmail.com`, the configured Gmail sender and its display name, and `RECIPIENT_POLICY: "operator-managed"`. These are not credentials. Configure these two required secrets through the Cloudflare dashboard or interactive Wrangler prompts:

- `SMTP_PASSWORD`: the Gmail app password, entered privately. Google's display grouping spaces are removed before authentication. Never put it in source code or a command argument.
- `GATEWAY_KEY`: a securely generated random access key of at least 32 characters. Enter this key in the iPad Email / reports panel. Never include it in a URL.

With the deployed operator-managed policy, an authenticated installation can edit its test, alert and report recipients in the app and save normally. Individual addresses do not need a separate Cloudflare change or maintainer approval. The private access key still authorizes use of the fixed sender; origin checks, address validation, recipient-count limits, sending caps and duplicate protection remain enforced.

For a deliberately restricted legacy deployment, set `RECIPIENT_POLICY` to `"allowlist"` and configure the optional `ALLOWED_RECIPIENTS` secret with comma- or semicolon-separated addresses. Omitting the policy retains this older behavior, so an existing deployment does not silently broaden access before its configuration is updated. An unrecognized policy fails closed. Any old allowlist secret can remain stored; operator-managed mode does not use it.

Use the package manager available in your development environment:

```text
pnpm install --frozen-lockfile
pnpm test
pnpm check
pnpm exec wrangler login
pnpm exec wrangler secret put SMTP_PASSWORD
pnpm exec wrangler secret put GATEWAY_KEY
pnpm deploy
```

For a first deployment, Wrangler may need the Worker created before it can store its secrets. Deploying without secrets is safe: all sending requests fail as unconfigured. Add the two required secrets before configuring the iPad or making a test send. The legacy allowlist mode additionally requires its recipient-list secret.

The deployment is not complete until an authorized operator has signed into Cloudflare, configured the secrets and recipient policy, deployed the Worker, verified its authenticated `/health` endpoint, and explicitly confirmed a test send. Local tests substitute a fake SMTP sender and never send mail. A successful dry run validates packaging only; it does not prove that the cloud account can reach Gmail or that the app password is valid.

## iPad setup

The private setup handoff supplies the deployed Worker's base HTTPS address and access key. Use that supplied address under Email / reports; a prepared installation may already have it filled in. Enter the private gateway access key, verify the retained recipients, enable email, and save. Preserve the existing URL of the iPad app and its browser storage. Morning reports default to **5:00 AM in the iPad's local time** and are automatic once email is configured. The time remains editable; an explicitly blank time disables morning delivery. The sending address and display name are determined by the gateway configuration; verify them with the person maintaining the service.

The browser sends reports while the app is open and visible. A visible but offline app can prepare a due report and save it for delivery when connectivity returns. Reopening a suspended app after the scheduled time can prepare that day's report if none has already been recorded; it does not backfill missed earlier dates. This service does not bypass Safari suspension, and cannot read an iPad's current schedule or activity log while the browser is suspended. Queued messages use their original creation time and content when retried.

## Owner-authorized sender settings

The existing sending configuration continues to work without any new management secrets. To enable the app's owner-only sender page, provision two additional, independent random secrets of at least 32 characters through hidden Wrangler prompts:

```text
pnpm exec wrangler secret put SENDER_OWNER_KEY
pnpm exec wrangler secret put SENDER_STORAGE_KEY
```

`SENDER_OWNER_KEY` authorizes only the sender-management endpoint. It is distinct from `GATEWAY_KEY`, which continues to authorize sending and health checks. An owner enters the management key for the current sender-settings operation; the app must not persist it in browser storage, exports or logs. `SENDER_STORAGE_KEY` stays server-side and encrypts saved sender overrides with AES-GCM. All three keys must be independent; reusing either client key as the storage key, or using the sending key as the owner key, disables management without disabling original environment-based sending. Preserve the storage key in the private owner handoff: losing or replacing it without retaining the original makes existing encrypted overrides unreadable. There is deliberately no endpoint that returns a saved password, either key, or an unencrypted configuration export.

`GET /sender-config` requires `Authorization: Bearer <sender owner key>`. It returns only:

```json
{
  "revision": 0,
  "provider": "gmail",
  "host": "smtp.gmail.com",
  "port": 465,
  "username": "example@example.com",
  "fromAddress": "example@example.com",
  "authType": "plain",
  "displayName": "Westminster Chimes and Carillon Bells",
  "passwordSaved": true,
  "configured": true
}
```

Revision zero represents the original Cloudflare environment configuration. Once an owner saves an override, the same Durable Object stores a separate encrypted `sender:configuration` record, and later sending uses that saved configuration. The original environment secrets and values are not changed. They are used only when no override exists; an unreadable saved override fails closed rather than silently changing back to the original sender.

`PATCH /sender-config` uses the same owner authorization and `Content-Type: application/json`. Its strict body is:

```json
{
  "revision": 0,
  "provider": "gmail",
  "host": "smtp.gmail.com",
  "port": 465,
  "username": "example@example.com",
  "fromAddress": "example@example.com",
  "authType": "plain",
  "displayName": "Westminster Chimes and Carillon Bells",
  "password": "<new Gmail app password, when required>"
}
```

Read the current revision first. `username` and `displayName` are required. The additional provider fields are optional for compatibility; omitted fields retain the current provider settings. Old encrypted records without these fields retain their Gmail defaults. An omitted or empty `password` retains the password only when the SMTP host and username are unchanged. Changing either requires a replacement password, preventing a retained credential from being sent to a different server. For Gmail, grouping whitespace is removed and account addresses are normalized to lowercase. For Other SMTP, username case is retained and password contents, including spaces, are preserved exactly; a nonempty whitespace password is therefore a replacement rather than a retain request.

`provider` is `gmail` or `smtp`. Gmail requires `smtp.gmail.com`, port 465 and a complete account email address. Other SMTP accepts a public DNS hostname, port 465, a bounded username that need not be an email address, and a valid separate `fromAddress`. IP literals, URLs, local/private hostnames and reserved internal suffixes are rejected. Cloudflare's TCP destination restrictions additionally reject private resolved addresses; hostname validation alone is not a substitute for that runtime protection. The `fromAddress` must be authorized by the actual mail provider; saving an address does not establish permission to send as it. `authType` is `plain` or `login` for password authentication over implicit TLS. The pinned library does not provide provider OAuth support or correct handling for every provider-specific authentication scheme.

Port 587 is deliberately rejected. In the pinned SMTP library, `startTls:true` upgrades only if the server advertises STARTTLS and can otherwise proceed to authentication without encryption. There is no supported mandatory-STARTTLS option, and the connection hook runs after authentication. All configured sending therefore uses `secure:true`, `startTls:false` on port 465. Do not advertise OAuth-only providers or providers whose documented submission endpoint requires port 587 as supported by this form. No attachments, Cloudflare management credentials or provider OAuth tokens are accepted by this endpoint.

A successful save returns HTTP 200 with `{status:"saved",revision,provider,host,port,username,fromAddress,authType,displayName,passwordSaved:true}` and does **not** connect to SMTP or send a test. It confirms storage, not mail-provider authorization. A stale revision returns HTTP 409 with `status:"conflict"`; read current settings again before submitting another change. Malformed settings return 400, settings bodies over 8 KiB return 413, wrong owner authorization returns 401, and a wrong website origin returns 403. Missing management secrets, unreadable encrypted settings, or a failed storage commit return 503 with a nonsecret explanation. Existing sender settings are retained when validation, revision comparison or the storage transaction fails.

Sender changes affect every iPad using the same gateway. Existing accepted or uncertain message IDs retain their outcomes. New reservations record the host, port, username and From address as a single sending identity; legacy reservations infer their original Gmail identity from a previous username-only record or the unchanged environment sender. A known retry for the same identity can use a corrected password under its original message ID. Changing the server, username or From address holds the previous retry with HTTP 409 and `status:"failed"`, without another SMTP attempt. An already-running send keeps the configuration it captured. Review pending messages before changing accounts: a message still only on an iPad and never received by the gateway has no server-side sender reservation yet. The Durable Object binding, class, migration and object name remain unchanged, preserving all existing delivery records.

This page can configure an already-deployed gateway. It cannot create a Cloudflare account, accept its terms, authorize account management, or deploy a first Worker. Those first-service actions remain the owner's separate authorized setup workflow.

## Delivery contract

`POST /send` accepts JSON with only these fields:

```json
{
  "id": "a-stable-unique-message-id",
  "kind": "report",
  "createdAt": 1796774400000,
  "to": ["recipient@example.org"],
  "subject": "Westminster Chimes and Carillon Bells report",
  "text": "The complete report text goes here."
}
```

Send `Authorization: Bearer <gateway access key>` as a header. Browser CORS allows only the approved application origin. An origin is the HTTPS website address from which the browser application is served. `APP_ORIGIN` in `wrangler.jsonc` must match the approved origin value enforced in `gateway.js`; changing the configuration alone does not change that source-enforced constraint. Use the existing approved value supplied for the installation. Supported kinds are `test`, `report`, `morning-test`, `morning`, and `alert`. Message timestamps must be within the previous seven days and no more than five minutes ahead of server time. In operator-managed mode, valid addresses chosen by the authenticated operator are accepted; allowlist mode additionally checks every address against the configured recipient list.

- HTTP 200, `{"id":"...","status":"sent"}` means Gmail accepted the message through SMTP. This is not proof that a recipient read it or that final delivery succeeded.
- A repeated ID with the same content returns the remembered outcome, without another SMTP send. Changing the content while keeping an ID is rejected.
- HTTP 425 means that ID is already being processed. Retry the identical request later.
- HTTP 503 with `status: "retry"` means the SMTP connection/authentication did not complete, before any message was submitted. An identical request can safely retry.
- HTTP 409 with `status: "unknown"` means a send was attempted but acceptance could not be confirmed, or an interrupted attempt remained unresolved. **Do not automatically resend it.** Check Gmail Sent Mail before deciding whether to create a new message.
- Invalid requests and invalid access keys are rejected; legacy allowlist mode also rejects addresses outside its configured list. HTTP 429 requests must wait before retrying.

`GET /health` requires the same authentication and returns `{"status":"ready"}` only when the required gateway configuration is present. It does not connect to SMTP or send an email.

## Limits and stored data

Limits are 20 recipients per message, 2 MiB of UTF-8 email text, 3 MiB per HTTP request, 250 subject characters, 10 sending attempts per minute and 100 per UTC day. Gmail's own limits also apply. Message IDs may contain ASCII letters, digits, hyphens and colons, up to 160 characters.

The Durable Object stores message IDs, content hashes, sending status, timestamps, sender identities and rate counters. It does not store the report body, SMTP password, or gateway key in delivery records. Its separate optional sender-configuration record contains only a revision, random IV and authenticated ciphertext. It preserves delivery outcomes to prevent later duplicate sends. Worker observability is disabled in this project's deployment configuration and the SMTP library's logging is disabled.

There is deliberately no unauthenticated sending or sender-management endpoint, no unrestricted port or private-network selection and no attachment upload. Keep the access keys private; do not embed them in public application files or URLs. The installation needs its sending key once, and the operator can then manage normal recipients through the app. Owner-only sender changes use the separate management key and the constrained TLS-only SMTP configuration.
