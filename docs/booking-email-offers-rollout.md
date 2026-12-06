# Email offers after the /reserve request

This replaces the combined marketing question on the main web request flow with a bilingual email-only question after success. An optional rebooking-reminder control and all message-delivery settings are unchanged. Studio-specific funnels, the signed-in preference and links for past invitations are unchanged. The page never sends an email or writes permission merely by loading. Existing transactional booking messages are unchanged.

## Release order

1. Review and apply `install-booking-email-offers.sql` once. The result is a private ledger, not a bulk sending trigger. Confirm the RPC is only executable by the service role.
2. Both functions use the project’s existing server-only service credential with a dedicated HMAC prefix. There is no new browser or Vercel secret. Deploy `mc-booking-email-offers` with `index.ts` and `handler.mjs`, preserving token enforcement inside the endpoint (`verify_jwt=false` for preflight and anonymous request holders).
3. Export the current version of the production `lead` function privately. Run `node scripts/prepare-lead-booking-offers.mjs /path/to/lead/index.ts` and review the diff before deployment; nothing else in the request or acknowledgment path should change. Deploy the patched entrypoint with the new `handler.mjs` as a relative dependency and preserve the function's current settings. The added response field is opt-in via `email_offer_choice_v1`; old callers behave as before. Preserve the unmodified export for rollback.
4. Merge/deploy the web page after both backend functions are available. Without a token it still confirms a booking, but does not offer a save it cannot complete. Verify on local or approved test fixtures; do not make real studio requests just to test this.

## Records and sending

`mc_booking_email_offer_choices` records the email on the newly created request, the actual Yes or No, language, canonical wording and time. The token is short-lived, authenticated, tied to the request and its original email, and kept in the current page's memory. Only the exact saved choice can be retried on the same request; another click cannot replace it. A visitor who skips the card creates no choice. A restored form draft cannot carry an old answer.

The private ledger is a signup source, not a send-ready export. For future campaigns, resolve the latest explicit email preference across booking and account choices, check existing withdrawals, other No responses and provider suppressions, and include a working unsubscribe. Booking email addresses are supplied by the visitor, not independently verified by this opt-in. If the sending workflow requires verified mailbox ownership, add double opt-in before enabling it. This change does not add past customers, populate Resend, or turn on any campaign.

## Measure the first version

The existing first-party funnel receives `req_email_offers_seen`, `req_email_offers_yes_tap`, and `req_email_offers_yes_saved` only for visitors who allow analytics. No contact fields, request IDs, or offer tokens are attached to these events. Treat these as aggregate signals, not a complete census. The private ledger is the source of truth for saved Yes/No choices. Start with this one version; if traffic supports an experiment, test one concrete, real offer example against it rather than changing the buttons and the value proposition together.
