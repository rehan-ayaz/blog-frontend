# Supported site email providers

The SMTP settings page and provider API support exactly seven providers:

| Group | Provider | Transport |
|---|---|---|
| Transactional | Resend | Resend HTTPS API or SMTP |
| Transactional | Twilio SendGrid | SMTP with the fixed `apikey` username |
| Transactional | Amazon SES | Regional SMTP using SES SMTP credentials |
| Mailbox | Gmail / Google | Gmail send-only OAuth |
| Mailbox | Microsoft 365 / Outlook | Microsoft Graph Mail.Send OAuth |
| Mailbox | Zoho Mail | Regional SMTP using mailbox credentials |
| Generic | Other | Custom SMTP relay |

Provider routes, presets and the frontend catalog use the same allowlist. Unknown provider routes return 404. Retired provider logos and preset-specific setup code are removed.

Saved profiles are encrypted. Loading older settings keeps supported profiles and drops unsupported provider entries. If a retired provider was active, sending becomes explicitly disabled; the application does not activate a different provider or fall back to legacy SMTP. Retained active snapshots and credentials stay unchanged.

Saving a draft does not activate it. Administrators must verify the connection and receive an accepted test before activation. Gmail and Outlook require authorized mailbox consent; users must not enter their mailbox password. See `smtp-oauth-setup.md` for the existing OAuth setup.

Shared TLS validation, hostname/IP checks, credential masking, admin-only access, test-recipient restriction, mail queue, delivery history, authenticated Resend receipts, form submission storage and sender activation controls remain in place. Provider acceptance is not proof of inbox delivery. Existing historical delivery records are preserved.

No real email is sent as part of provider cleanup or automated tests. Tests use fixtures and mocked transports. Configure the desired sender through the normal verified activation flow.
