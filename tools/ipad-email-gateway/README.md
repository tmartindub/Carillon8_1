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

The browser sends reports while the app is open and visible. If the app is suspended or offline at 5:00 AM, delivery waits until the app is active and online again. This service does not bypass Safari suspension, and cannot read an iPad's current schedule or activity log while the browser is suspended. Queued messages use their original creation time and content when retried.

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

The Durable Object stores message IDs, content hashes, sending status, timestamps, and rate counters. It does not store the report body, SMTP password, or gateway key in delivery records. It preserves outcomes to prevent later duplicate sends. Worker observability is disabled in this project's deployment configuration and the SMTP library's logging is disabled.

There is deliberately no unauthenticated sending endpoint and no endpoint for changing SMTP credentials, choosing an arbitrary mail server or uploading attachments. Keep the access key private; do not embed it in public application files or URLs. The installation needs that key only once, and the operator can then manage normal recipients through the app.
