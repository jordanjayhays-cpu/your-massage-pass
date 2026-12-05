# Email-only offer invitations

The customer sees two invitation links under the same Vercel route, /email-preferences, with different short-lived, high-entropy tokens. The token stays in a URL fragment until the page asks for an explicit confirmation; previews and link-scanner GET requests cannot write anything. Neither email nor booking details go into the URL. Tokens are stored only as hashes. An invitation can accept a No after a Yes; a No cannot be changed to Yes by replaying the old invitation. An expired invitation records no answer. The current WhatsApp, booking and mixed-channel consent flows are untouched.

## Readiness checklist

1. Apply docs/install-email-offer-preferences.sql to an isolated Supabase test project first. Set SUPABASE_SERVICE_ROLE_KEY server-side only for the environment and change the pinned Supabase origin in the handler and issuer to the isolated project for this test. Never add keys to Git or browser config. The checked-in origin targets the booking project when reviewed for live use.
2. Run node --test tests/email-preferences.test.mjs. These run the rendered-page JavaScript and handler against a mock store, not real Postgres.
3. In a protected Vercel preview with the isolated database, issue links for synthetic emails using node scripts/issue-email-offer-links.mjs. Set MC_PERMISSION_ORIGIN to the preview's assigned URL. The issuer reads one address per line on stdin and returns private link pairs on stdout; keep inputs and outputs out of Git, logs and chat. It does not send anything.
4. For synthetic invitations inspect the table before opening links (both timestamps null), after opening each page (unchanged), after each explicit Yes and No (correct timestamps, no booking or WhatsApp changes), on refresh/replay, and after expiry. In a test-only Resend delivery also confirm the email client preserves fragments; turn off click tracking for these links so the raw tokens do not flow through a click tracker. Never put real recipients in a preview.
5. Before creating the four live invitations, verify the approved basis for contacting those recipients, the exact notice, handling of existing no/withdraw requests, and that future email campaigns will honor both withdrawal and No. These records intentionally do not feed current senders; do not enable a campaign just because this endpoint is deployed. Present the actual emails for approval separately.

Missing or invalid storage credentials make confirmation fail closed. Success is shown only after storage acknowledges the same choice. A standalone visit without a token is inert.
