# Massage Club

Madrid massage, booked for you. Tell Massage Club the massage, the day and the area, and it asks Madrid studios for you, sends you their times, and books only when you tap Yes. You pay at the studio.

- Production: [book.massageclub.io](https://book.massageclub.io)
- Repository: `your-massage-pass`
- Operator: Kinsol LLC, trading as Massage Club
- Support: support@massageclub.io

This README replaces the Lovable placeholder. It is the quick-start for anyone opening this repo cold. For the full business rules, read `CLAUDE.md` in the repo root first. It is the source of truth and it overrides this file if the two ever disagree. For the short repo map and the internationalisation rules, read `AGENTS-massage-club.md`.

## What the product does

Massage Club is a pay-per-session booking marketplace and concierge for massage in Madrid, aimed first at English speakers who do not want to ring studios themselves.

For customers:

- Browse studios and massage types, take the quiz, or go straight to the request flow at `/reserve`.
- Submit a request with massage type, length, day, time, area and any firm requirements, for example therapist gender or a specific neighbourhood.
- Receive offers with real times from studios that were actually asked. Nothing is booked at this stage.
- Tap Yes on an offer to confirm. Pay the studio directly at the appointment.

For studios (partners):

- Claim and set up a profile, add services, photos, opening hours and add-ons.
- Connect Google Calendar so free and busy times can be read.
- Receive booking requests, tap to offer a slot, and manage bookings, clients and calendar in the partner portal.

For the founder:

- A founder dashboard and CRM for chats, requests, studio onboarding and follow-up, inside the same app.

## How booking works

One rule governs the whole flow: **both parties tap**.

A booking is confirmed only when the studio has tapped that it has the slot and the customer has tapped Yes on that offer, either on WhatsApp or on the offer page linked from the offer email. A studio tap on its own only sends the customer an offer. A typed "yes" re-sends the tap buttons. The studio gets written confirmation only after the customer's tap.

The one exception is a pre-released slot. When a studio has released a specific time to Massage Club in advance, that release counts as the studio's tap. The customer's tap then confirms at once, the studio gets written confirmation immediately, and it may reject within 15 minutes, in which case the customer is told and offered the next released time.

Two operational consequences follow from this:

- Every booking needs a reachable contact. A request with neither an email nor a phone number that has written to the WhatsApp bot is parked rather than sent to studios, because the customer could never be sent the offer.
- Every request is worked until it is booked or the customer has been told honestly what can and cannot be done. Requests do not sit waiting on one person or one phone.

The detailed versions of these rules, including the offers-consent rule at booking and the chase and ask-more-studios approvals, live in `CLAUDE.md`. Do not change booking behaviour without reading them.

## Tech stack

- Frontend: Vite, React 18, TypeScript (strict), React Router 6
- UI: Tailwind CSS, shadcn/ui on Radix primitives, Lucide icons
- Data and state: TanStack React Query, React Hook Form with Zod
- Backend: Supabase for database, auth and Edge Functions. Project ref `jglftdstrowwckwqmpue`. This is separate from any agent or internal board database. Never point app code at another project.
- Messaging and mail in Edge Functions: WhatsApp bot and studio dispatch, plus Resend where a function uses it
- Maps: Google Maps loaders for studio location and distance
- Hosting: Vercel in production. The Lovable project that generated the original app is a preview surface, not production. Treat Lovable edits as previews until they land on `main` here.
- Tests: Vitest with Testing Library and jsdom

## Run it locally

You need Node.js. The repo carries both npm and Bun lockfiles, but npm is the canonical path: `vercel.json` and the scripts below use it.

```bash
npm install
npm run dev
```

That starts Vite locally. The booking host behaviour in `index.html` redirects `/`, `/start`, `/book` and `/booking` into the request flow at `/reserve` on the booking host and on localhost. Add `?stay=1` when you need to stay on the React home page instead, and leave sign-in links alone, as they land on `/` with tokens in the URL.

Other commands, from `package.json`:

```bash
npm run build        # production build; see the prebuild note below
npm run build:dev    # build in development mode
npm run preview      # preview the production build
npm run lint         # ESLint
npm test             # Vitest, single run
npm run test:watch   # Vitest, watch mode
npm run test:letters # letter template tests in tests/letters
npm run replay       # replay script in tests/replay.mjs
```

`npm run build` runs a guard first. The `prebuild` script runs `src/__tests__/partnersColumnLock.test.ts` and the build fails if the partners column rules described below are broken. Do not bypass it.

## Environment and services

Copy `.env.example` to `.env` for local work and never commit `.env`.

```bash
VITE_SUPABASE_URL=https://jglftdstrowwckwqmpue.supabase.co
VITE_SUPABASE_KEY=your_supabase_anon_key
```

Environment variables are Vite-style, prefixed `VITE_` and read through `import.meta.env`. Never hardcode a new key or URL in a component.

One exception already in the code: `src/lib/supabase.ts` currently hardcodes the Supabase URL and the publishable (public) key on purpose, so a stale environment variable cannot override them. That key is the public client key, not the service role key. The service role key must never appear in frontend code, in this README, or in a committed `.env`.

Edge Functions have their own secrets, set in the Supabase dashboard under Settings and then Secrets, not in the frontend `.env`. The calendar functions, for example, need `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. See `supabase/functions/README.md` for the Google Cloud setup, the redirect URI and the deploy commands for those functions.

## Where things live

| What | Path |
|---|---|
| App entry and routing | `src/main.tsx`, `src/App.tsx` |
| App screens | `src/app/screens/*.tsx` |
| App shell and bottom nav | `src/app/AppLayout.tsx`, `src/app/MobileFrame.tsx`, `src/app/components/BottomNav.tsx` |
| Booking state | `src/app/BookingContext.tsx` |
| Static and demo data | `src/app/data.ts` |
| Marketing, legal and guide pages | `src/pages/*.tsx`, `src/pages/guides/` |
| Shared components | `src/components/*.tsx` |
| shadcn primitives, do not edit | `src/components/ui/*` |
| Business logic and helpers | `src/lib/*.ts`, `src/lib/*.tsx` |
| Supabase client | `src/lib/supabase.ts` |
| Partners column allowlist | `src/lib/partnerColumns.ts` |
| Request-flow redirect rules | `src/lib/requestFlowRedirect.ts` |
| Referral logic | `src/lib/referral.ts` |
| Translations config | `src/i18n/index.ts` |
| Translations | `src/i18n/{en,es,zh,fr,de,pt,it,ar}.json` |
| Language switcher | `src/components/LanguageFlagToggle.tsx` |
| Request flow entry page | `public/go.html`, served as `/reserve` |
| Studio-facing static pages | `public/socios.html`, `public/bot.html`, `public/portal-tour.html` |
| Edge Functions | `supabase/functions/*` |
| Database migrations | `supabase/migrations/*` |
| Supabase config | `supabase/config.toml` |
| Playbook and strategy | `docs/playbook.md`, `docs/platform-strategy.md`, `docs/studio-pitch-kit.md` |
| Vercel config and rewrites | `vercel.json` |

The screens split into three groups worth knowing before you search:

- Customer app: discovery, massage list and detail, shop detail, quiz, my bookings and profile, in `src/app/screens/`.
- Partner portal: partner login, onboarding, dashboard, profile, services, add-ons, photos, clients, calendar and calendar connection, also in `src/app/screens/`, plus studio setup and claim screens.
- Founder tools: founder dashboard, chats, CRM and admin studio invite, in `src/app/screens/` and `src/app/screens/founder/`.

Routing note: `src/pages/` and `src/app/screens/` are both live. `App.tsx` imports from both. Check `App.tsx` for the route before assuming a file is unused, and note the redirects it and `vercel.json` define for old paths such as `/app`, `/fb` and retired contact forms.

### Backend: Edge Functions

Functions live one per folder under `supabase/functions/`. The ones a new helper will meet first:

- `wa-bot`: the WhatsApp bot that handles customer and studio conversations
- `dispatch-studios`: asks studios about a request and handles follow-up asks
- `notify-whatsapp-request` and `notify-studio`, `notify-booking`: notifications around a request and a booking
- `create-booking`, `cancel-booking`, `get-availability`: booking and calendar core
- `google-calendar-oauth`: the callback when a studio connects Google Calendar
- `studio-times`, `studio-calls`, `letters`, `review`, `consent`: studio times, calls, printed letters, reviews and consent records
- `send-booking-reminder`, `send-booking-reminders`, `recover-abandoned`, `stuck-booking-rescue`: reminders and rescue flows for requests that would otherwise stall
- `partner-autofill`, `sitemap`: onboarding help and the sitemap served through a Vercel rewrite

Deploy and test instructions for the calendar functions are in `supabase/functions/README.md`. Migrations in `supabase/migrations/` are dated and applied in order. Read the latest migration touching a table before changing that table.

## Internationalisation

The site ships in eight languages: English, Spanish, Chinese, French, German, Portuguese, Italian and Arabic. Arabic sets right-to-left direction automatically. The chosen language persists in local storage under `mm-lang`.

Setup is `i18next` with `react-i18next` and the browser language detector, in a single `translation` namespace. All user-facing strings go through `t()`. Never hardcode copy in a component.

This is the most common source of bugs in the repo, so keep three rules:

1. `en.json` is the source of truth for structure. Add a key there first, then mirror the exact shape into the other seven files.
2. Keep interpolation placeholders identical across languages. They use the `{{var}}` form.
3. After renaming a key, search `src/app/screens` for the old path before assuming nothing uses it.

How to tell what is broken:

- The screen shows English when another language is selected: the key is missing from that language's file only. The fallback language is English.
- The screen shows the raw key, for example `app.profile.save`: the key path is broken or absent in `en.json` too. Fix the structure, not the translation.

`AGENTS-massage-club.md` records a known structural issue in the locale files, with duplicated nesting under parts of `app.profile` and `app.calendar` in `en.json` and a missing profile block in `zh.json`, dated July 2026. Check whether it is still present before adding profile or calendar keys.

## Rules that will break the product if ignored

### Partners table: name the columns, always

Studios and the public key may read only the columns listed in `src/lib/partnerColumns.ts`, and write only the lists granted in `supabase/migrations/20261124e_partners_column_lock.sql`.

- Never use `select("*")` or a bare `select()` on `partners`. Name the columns, or use `PARTNER_PUBLIC_COLUMNS`.
- A query that breaks this builds fine and then fails live, and the homepage directory silently shows no studios.
- A new `partners` column is invisible to the site until a migration grants it. Never grant a token, code or secret column, and never run a table-level grant on `partners`.
- Studio claims go through `/claim/<slug>` into the setup flow, and the merge uses the `claim_release_verified` procedure with proof of the email on file. The claim token is never read in the browser.

### Other boundaries

- Never edit `src/components/ui/*`. Those are generated shadcn primitives. Compose them instead of forking them.
- Never commit `.env` or any service role key, token or secret.
- Keep diffs small and inside the task's scope. This repo is a live business, not a sandbox.
- No health claims in copy: never say massage releases toxins, detoxes, cures anything or boosts immunity, and never promise that a studio speaks English.
- Customer-facing links use `massageclub.io` only.
- Discounts are never funded or invented by Massage Club, and a customer hears about one only after the studio has confirmed it in writing. Studios are never told another studio's price or terms. The full wording is in `CLAUDE.md`.

## Business model

Studios pay only when Massage Club sends them a customer who actually comes. There is no monthly fee and no contract.

- Free until 31 December 2026.
- From 1 January 2027: 5 EUR plus IVA (VAT) for every completed visit booked through Massage Club, first visit or repeat.
- Nothing is owed for a customer who books the studio directly without Massage Club.

The live figures are read from `billing_settings` in the database, so check there before quoting a studio anything other than the figures above.

## Deployment

Pushing to `main` deploys the frontend to Vercel, which serves production at `book.massageclub.io`. `vercel.json` sets the build command to `npm run build`, the output directory to `dist`, and the rewrites that send `/reserve` to `public/go.html`, `/sitemap.xml` and a small number of token routes to Supabase Edge Functions, and everything else to `index.html` for client routing.

Edge Functions and migrations deploy separately through Supabase. A frontend change that depends on a new function or migration is not live until that backend piece is deployed too. Say which half you have shipped when you report a change.

## Start here, in order

1. This README, for the shape of the project.
2. `CLAUDE.md`, for the business rules that govern bookings, discounts, consent and outbound messages.
3. `AGENTS-massage-club.md`, for the repo map, the partners column lock and the internationalisation debugging rules.
4. `src/App.tsx`, for what is actually routed.
5. `docs/playbook.md` and `docs/platform-strategy.md`, for how the business is run and why.
