// tests/markets/rescue_market_test.ts
//
// stuck-booking-rescue v16 (Massage Club Manila, phase 1; review of P1, 30
// Nov): the rescue timers are Madrid's, so a request of any other market is
// never read, emailed, re-nudged or widened, and Madrid runs exactly as
// before on today's database (no market column) and on the migrated one.
//
// The real handler, with fetch stubbed and the clock faked: nothing leaves
// this process (no database, no WhatsApp, no email).
//
// Run: deno run --allow-env --allow-read tests/markets/rescue_market_test.ts [--old <v15 index.ts>]
// With --old (the previous commit's file, placed next to copies of
// ../consent and ../notify-whatsapp-request), every Madrid scenario is also
// run through v15 and the outbound calls compared one by one.

const here = new URL(".", import.meta.url);
const NEW_SRC = new URL("../../supabase/functions/stuck-booking-rescue/index.ts", here);
const oldIdx = Deno.args.indexOf("--old");
const OLD_SRC = oldIdx >= 0 ? new URL(Deno.args[oldIdx + 1], `file://${Deno.cwd()}/`) : null;

let pass = 0;
const fails: string[] = [];
const check = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else fails.push(`${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

const RealDate = Date;
let NOW = RealDate.parse("2026-12-01T11:00:00Z"); // Tue 12:00 Madrid
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static override now() { return NOW; }
}
(globalThis as unknown as { Date: unknown }).Date = FakeDate;
const ago = (h: number) => new Date(NOW - h * 3600e3).toISOString();
const quiet = console.log;
console.log = () => {};
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "svc");

type Row = Record<string, unknown>;
let w!: { migrated: boolean; ignoreFilter?: boolean; reqs: Row[] };
const calls: Array<{ method: string; url: string; body: string }> = [];
const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const STUDIOS = [1, 2, 3, 4, 5, 6].map((i) => ({ id: `m${i}`, business_name: `Madrid ${i}`, slug: `madrid-${i}`, area: "Chamberí", google_rating: 4.6, google_reviews: 120, venue_type: "massage", wa: `3460000${String(i).padStart(4, "0")}`, svc: "Relaxing massage", duration: 60, price: 60, registered: true, discount_pct: null }));
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
  const method = String(init?.method || "GET");
  const body = String(init?.body || "");
  calls.push({ method, url, body });
  if (url.includes("api.resend.com") || url.includes("graph.facebook.com") || url.includes("/functions/v1/")) return J({ ok: true, id: "x" });
  if (url.includes("/rpc/match_studios")) return J(STUDIOS);
  if (url.includes("/rest/v1/whatsapp_requests")) {
    if (method !== "GET") return J([]);
    if (url.includes("client_phone=ilike") || url.includes("client_phone=eq")) return J([]);
    if (!w.migrated && (/select=[^&]*,market(?=&|$)/.test(url) || /[?&]market=/.test(url))) return J({ code: "42703", details: null, hint: null, message: "column whatsapp_requests.market does not exist" }, 400);
    const strip = (r: Row) => { if (w.migrated) return r; const { market: _m, ...rest } = r; return rest; };
    const id = (url.match(/[?&]id=eq\.(\d+)/) || [])[1];
    let out = w.reqs;
    if (id) out = out.filter((r) => String(r.id) === id);
    const mk = (url.match(/[?&]market=eq\.([a-z]+)/) || [])[1];
    if (mk && !w.ignoreFilter) out = out.filter((r) => r.market === mk);
    return J(out.map(strip));
  }
  if (url.includes("/rest/v1/partners")) {
    const ids = (url.match(/id=in\.\(([^)]*)\)/) || [])[1];
    const name = (url.match(/business_name=eq\.([^&]+)/) || [])[1];
    const pick = STUDIOS.filter((s) => (ids && ids.split(",").includes(s.id)) || (name && s.business_name === name));
    return J(pick.map((s) => ({ id: s.id, business_name: s.business_name, whatsapp: s.wa, phone: null, email: `${s.id}@studio.es`, opted_out_at: null, outreach_status: "replied", status: "active", slug: s.slug, opening_hours: null })));
  }
  return J([]);
}) as typeof fetch;

const handlers: Array<(req: Request) => Promise<Response>> = [];
(Deno as unknown as { serve: unknown }).serve = (h: (req: Request) => Promise<Response>) => { handlers.push(h); return {}; };
const NEW = await import(NEW_SRC.href);
NEW.start({ cronKey: "c", resendKey: "r", waToken: "w" });
const hNew = handlers[0];
let hOld: ((req: Request) => Promise<Response>) | null = null;
if (OLD_SRC) {
  const OLD = await import(OLD_SRC.href);
  OLD.start({ cronKey: "c", resendKey: "r", waToken: "w" });
  hOld = handlers[1];
}
async function run(h: (req: Request) => Promise<Response>, qs: string) {
  calls.length = 0;
  const res = await h(new Request(`http://x/?key=c${qs}`));
  const out = await res.json();
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  return { out: out as any, calls: calls.slice() };
}
const sends = (cs: typeof calls) => cs.filter((c) => c.url.includes("api.resend.com") || c.url.includes("graph.facebook.com"));
const rpcs = (cs: typeof calls) => cs.filter((c) => c.url.includes("/rpc/"));
const listUrl = (cs: typeof calls) => cs.filter((c) => c.method === "GET" && c.url.includes("/rest/v1/whatsapp_requests?") && !c.url.includes("client_phone=")).map((c) => c.url.replace(/^.*\/rest\/v1\//, ""));

const base = (id: number, market: string, extra: Row = {}): Row => ({
  id, market, first_name: "Ana", contact_email: `ana${id}@realmail.es`, client_phone: market === "mad" ? "34999000111" : null,
  service_name: "Relaxing massage", studio_name: "Massage Club (por asignar)", message_text: "Zona: Chamberí", partner_id: null,
  day1: "Tomorrow", time1: "18:00", day2: null, time2: null, day3: null, time3: null, price: null, languages: "en",
  offer_token: "tok", stage: "new", stage_note: "", customer_flag: null, nudged_at: null, nudge_count: 0, followup_sent_at: null,
  alternatives_sent_at: null, studio_asked_at: null, studio_offered_at: null, area: "Chamberí", created_at: ago(2), ...extra,
});
const MAD_NEW = base(900, "mad");
const MAD_ASKED = base(901, "mad", { stage: "studio_asked", studio_asked_at: ago(5), stage_note: "auto-offered to: Madrid 1, Madrid 2", created_at: ago(5) });
const MNL_NEW = base(950, "mnl");
const MNL_ASKED = base(951, "mnl", { stage: "studio_asked", studio_asked_at: ago(5), stage_note: "auto-offered to: Madrid 1, Madrid 2", created_at: ago(5) });

// --- Madrid on today's database: the same reads and sends as v15 ---
for (const migrated of [false, true]) {
  const tag = migrated ? "migrated" : "today's db";
  w = { migrated, reqs: migrated ? [MAD_NEW, MAD_ASKED, MNL_NEW, MNL_ASKED] : [MAD_NEW, MAD_ASKED] };
  const live = await run(hNew, "");
  check(`${tag}: Madrid's new request gets the alternatives email, the studio_asked one is reminded and widened`, live.out.report.map((e: any) => [e.id, e.actions]), [
    [900, ["customer emailed 3 alternatives"]],
    [901, ["studio reminded on WhatsApp", "widened to: Madrid 3, Madrid 4, Madrid 5", "customer emailed 3 alternatives"]],
  ]);
  check(`${tag}: emails and WhatsApps go to Madrid only`, sends(live.calls).map((c) => c.url.includes("resend") ? JSON.parse(c.body).to[0] : JSON.parse(c.body).to), ["ana900@realmail.es", "34600000001", "34600000002", "m3@studio.es", "m4@studio.es", "m5@studio.es", "ana901@realmail.es"]);
  check(`${tag}: no Manila address is ever written to`, sends(live.calls).filter((c) => /ana95\d/.test(c.body)).length, 0);
  check(`${tag}: match_studios is called as before (no p_market) and never for a Manila request`, rpcs(live.calls).map((c) => Object.keys(JSON.parse(c.body)).sort().join(",")), ["p_area,p_exclude,p_limit,p_want", "p_area,p_exclude,p_limit,p_want", "p_area,p_exclude,p_limit,p_want"]);
  if (!migrated) {
    const urls = listUrl(live.calls);
    check("today's db: the list read with the market column is refused, then made exactly as v15 made it", [urls.length, /,market&market=eq\.mad&/.test(urls[0]), urls[1]?.includes("market")], [2, true, false]);
  } else {
    check("migrated: one list read, Madrid only", listUrl(live.calls).map((u) => /&select=[^&]*,market&market=eq\.mad&order=created_at\.asc&limit=15$/.test(u)), [true]);
    check("migrated: Manila rows are not even read", live.out.leftAlone, []);
  }
  if (hOld) {
    for (const qs of ["", "&dry=1", "&id=900", "&id=901&dry=1"]) {
      w = { migrated: false, reqs: [MAD_NEW, MAD_ASKED] };
      const a = await run(hOld, qs);
      w = { migrated, reqs: [MAD_NEW, MAD_ASKED] };
      const b = await run(hNew, qs);
      // The market column and filter taken out of the request reads; on
      // today's database the refused first read then equals the second.
      const norm = (cs: typeof calls) => cs.map((c) => `${c.method} ${c.url.replace(/,market(?=&|$)/, "").replace("&market=eq.mad", "")} ${c.body}`).filter((x, i, a) => i === 0 || x !== a[i - 1] || !x.startsWith("GET ") || !x.includes("/whatsapp_requests?"));
      check(`${tag} ${qs || "(cron)"}: every call and the answer are v15's (the column read aside)`, [norm(b.calls), b.out], [norm(a.calls), a.out]);
    }
  }
}

// --- Manila rows, migrated database ---
// The database ignores the filter (or a future read forgets it): each row is checked again.
w = { migrated: true, ignoreFilter: true, reqs: [MNL_NEW, MNL_ASKED] };
let r = await run(hNew, "");
check("filter ignored: both Manila rows are left alone, with the reason", r.out.leftAlone, [
  { id: 950, name: "Ana", why: "market mnl: the rescue timers are Madrid's" },
  { id: 951, name: "Ana", why: "market mnl: the rescue timers are Madrid's" },
]);
check("filter ignored: no email, no WhatsApp, no match_studios, no write", [sends(r.calls).length, rpcs(r.calls).length, r.calls.filter((c) => c.method !== "GET" && !c.url.includes("funnel_events")).length, r.out.report], [0, 0, 0, []]);
for (const id of [950, 951]) {
  for (const dry of ["&dry=1", ""]) {
    w = { migrated: true, reqs: [MNL_NEW, MNL_ASKED] };
    r = await run(hNew, `&id=${id}${dry}`);
    check(`by id ${id}${dry}: left alone, reported as skipped, nothing sent`, [r.out.leftAlone.map((x: any) => x.why), r.out.report, sends(r.calls).length, rpcs(r.calls).length], [["market mnl: the rescue timers are Madrid's"], [], 0, 0]);
  }
}
// A Manila row with a blank market cannot exist (NOT NULL default 'mad'); a
// row whose market is unknown is not Madrid's either.
w = { migrated: true, ignoreFilter: true, reqs: [base(960, "xyz")] };
r = await run(hNew, "&dry=1");
check("an unknown market is left alone too", r.out.leftAlone.map((x: any) => x.why), ["market xyz: the rescue timers are Madrid's"]);

console.log = quiet;
console.log(`${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log("FAIL " + f);
if (fails.length) Deno.exit(1);
