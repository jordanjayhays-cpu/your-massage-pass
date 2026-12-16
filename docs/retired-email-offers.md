# Retired: the duplicate email-offers stack (5 to 10 Dec)

Status on 16 Dec 2026: **removed from the repo, still live in Supabase.**

Between 5 and 10 Dec another agent (ChatGPT/Codex, PRs on main) built a second
offers-permission system next to the Kelly-rule one. The 15 Dec audit (K1-K3,
K6) found that it broke the Kelly rule on the homepage and that nothing the
Kelly rule relies on ever reads it: `marketing_status`, `canMarket`, the
unsubscribe page and the founder dashboard all read `marketing_optins`
through the `consent` function, never these tables.

The homepage form (public/go.html) asks the Kelly-rule question inside the
request form again and saves through `consent` (commit "Homepage form: put
the Kelly-rule offers question back inside the request form").

## Still live (do not touch until Jordan's yes)

Jordan said yes on 16 Dec to removing these **after the homepage fix is
live** on book.massageclub.io. Until then they stay as they are.

Edge functions:

| Function | Live version | What it did |
| --- | --- | --- |
| `mc-booking-email-offers` | v1 | Saved the post-submit "Yes, email me offers" answer from go.html into `mc_booking_email_offer_choices`, with a 30 minute token from `lead`. |
| `mc-email-offer-choice` | v2 | Saved answers from `/email-preferences` invitation links into `mc_email_offer_invites`. |

Tables (and their functions), recorded in `supabase/migrations/` word for
word from `supabase_migrations.schema_migrations`, marked do not re-apply:

| Table | Migration | Rows on 16 Dec |
| --- | --- | --- |
| `mc_email_offer_invites` (+ `mc_record_email_offer_choice`) | 20261205123017_add_email_offer_consent_links | 3, all synthetic `@massageclub.invalid` addresses, expiring 19 Dec |
| `mc_account_email_offer_choices` | 20261205132952_add_account_email_offer_preferences | 0 |
| `mc_booking_email_offer_choices` (+ `mc_record_booking_email_offer`) | 20261207145346_install_booking_email_offers | 0 |

No real customer ever answered through this stack, so no answer has to be
moved into `marketing_optins`.

Also live: the `lead` function (v14) carries a branch that asks
`mc-booking-email-offers`' token maker for an `email_offer_token`, but only
when the request body has `email_offer_choice_v1: true`. go.html no longer
sends that flag, so the branch is inert. Take it out when the functions go.

## Removed from the repo (16 Dec)

- `api/email-preferences.js`, `lib/email-offer-consent-copy.js` and the
  `/email-preferences` rewrite in `vercel.json` (the route now falls to the
  app like any unknown path; no real customer was ever sent a link)
- `src/app/components/EmailOffersPreferenceCard.tsx` and its test (never used)
- `scripts/issue-email-offer-links.mjs`, `scripts/prepare-lead-booking-offers.mjs`
- `supabase/functions/mc-booking-email-offers`, `supabase/functions/mc-email-offer-choice`
- `docs/install-*.sql` (replaced by the recorded migrations above)
- the runbooks `docs/email-offer-preferences.md`,
  `docs/account-email-offer-preferences.md`,
  `docs/spanish-email-offer-invitations.md`,
  `docs/booking-email-offers-rollout.md`
- `tests/email-preferences.test.mjs`, `tests/booking-email-offers.test.mjs`,
  `tests/booking-email-offers-page.test.mjs`, `tests/email-offer-choice-edge.test.mjs`

## Removal checklist (after the homepage fix is live and Jordan says go)

1. Check book.massageclub.io/reserve shows the offers question inside the form
   and that a test answer (test contact only) lands in `marketing_optins`.
2. Delete the edge functions `mc-booking-email-offers` and `mc-email-offer-choice`.
3. Redeploy `lead` without the `email_offer_choice_v1` branch.
4. New migration: drop `mc_record_booking_email_offer`,
   `mc_record_email_offer_choice`, then the three tables.
