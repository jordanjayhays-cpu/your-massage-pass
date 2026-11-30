// Tests for dispatch-studios v52 and supabase/functions/_shared/market.ts
// (Massage Club Manila, phase 1, Jordan 30 Nov): the database and
// dispatch-studios learn about markets while Madrid behaves exactly as before.
//
//   1. market.ts: the built-in Madrid, a markets row, the read-once cache and
//      its fallback, city clocks, sending hours, phone numbers.
//   2. parseHours: every opening_hours string on file in Madrid (SELECT
//      DISTINCT, 30 Nov) and every case tests/replay.mjs pins read exactly as
//      the v16 parser read them (frozen copy below); the new formats ("10AM-
//      10PM", "10:00 am - 9:30 pm", "24 hours", "Sun closed", past midnight)
//      outside Madrid only, and Madrid strings in those formats pinned to
//      their v16 reading (review, 30 Nov).
//   3. The real handler with fetch stubbed and the clock faked (no database,
//      no WhatsApp, no email leaves this process): Madrid's calls and answers,
//      a Manila request read on Manila's clock (H7: 00:30, 06:59, 23:30
//      Manila, in Madrid's winter and summer), and a market that is off left
//      alone by every path. The stub refuses any read that names the market
//      column on today's database (42703), as PostgREST does; a probe that
//      gets a 502 page must leave Madrid exactly as a working probe does, and
//      hours that cannot be read must stop the ask (review, 30 Nov).
//
// Run: deno run --allow-env --allow-read tests/dispatch/market_test.ts [path/to/index.ts]
// The old-against-new run over 2090 Madrid scenarios (every mode, 19 clocks,
// DST days) is not here: it needs the previous commit's file.

const here = new URL(".", import.meta.url);
const src = Deno.args[0] ? new URL(Deno.args[0], `file://${Deno.cwd()}/`) : new URL("../../supabase/functions/dispatch-studios/index.ts", here);
const marketUrl = new URL("../../supabase/functions/_shared/market.ts", here);

let pass = 0;
const fails: string[] = [];
const check = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else fails.push(`${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

// The clock, faked before anything is imported.
const RealDate = Date;
let NOW = RealDate.parse("2026-12-01T11:00:00Z");
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static override now() { return NOW; }
}
(globalThis as unknown as { Date: unknown }).Date = FakeDate;
const at = (isoUtc: string) => { NOW = RealDate.parse(isoUtc); };
const ago = (h: number) => new Date(NOW - h * 3600e3).toISOString();

// The functions log what they skip and why; this run only reports checks.
const quiet = console.log;
console.log = () => {};
const M = await import(marketUrl.href);

// ---------------------------------------------------------------------------
// 1. market.ts
// ---------------------------------------------------------------------------
check("MADRID is today's values", [M.MADRID.code, M.MADRID.tz, M.MADRID.sendOpenH, M.MADRID.sendCloseH, M.MADRID.countryCode, M.MADRID.studioLang, M.MADRID.enabled, M.sendingHoursText(M.MADRID)], ["mad", "Europe/Madrid", 9, 21, "34", "es", true, "9:00-21:00 Madrid"]);
check("marketCode: blank is Madrid", [M.marketCode(null), M.marketCode(""), M.marketCode(" MNL ")], ["mad", "mad", "mnl"]);
const MNL_ROW = { code: "mnl", name: "Manila", tz: "Asia/Manila", currency: "PHP", country_code: "+63", studio_lang: "en", customer_lang: "en" };
const mnl = M.marketFromRow(MNL_ROW);
check("a Manila row with no hours and no enabled: 09:00-21:00 its own time, off", [mnl.tz, mnl.countryCode, mnl.sendOpenH, mnl.sendCloseH, mnl.enabled, mnl.studioLang], ["Asia/Manila", "63", 9, 21, false, "en"]);
check("hours as numbers or times, enabled as text", [M.marketFromRow({ ...MNL_ROW, send_open_h: "08:00:00", send_close_h: 20, enabled: "true" })].map((m: any) => [m.sendOpenH, m.sendCloseH, m.enabled])[0], [8, 20, true]);
check("Madrid's row keeps the name Madrid", M.marketFromRow({ code: "mad", name: "Madrid, Spain", tz: "Europe/Madrid", enabled: true }).name, "Madrid");
check("a Madrid row with a broken time zone gives way to the built-in Madrid", [M.marketFromRow({ code: "mad", tz: "Mars/Olympus", enabled: true })].map((m: any) => [m.tz, m.enabled, m.sendOpenH])[0], ["Europe/Madrid", true, 9]);
check("a Manila row with no dialling code still reads +63", M.marketFromRow({ code: "mnl", tz: "Asia/Manila" }).countryCode, "63");
check("any other city with a broken time zone is off", M.marketFromRow({ code: "mnl", tz: "nowhere", enabled: true }).enabled, false);

// loadMarkets: read once per invocation, Madrid alone when the table is missing or unreadable.
{
  const realFetch = globalThis.fetch;
  let n = 0;
  let mode: "missing" | "rows" | "throw" | "500" = "missing";
  globalThis.fetch = (async () => {
    n++;
    if (mode === "throw") throw new Error("connection reset");
    if (mode === "500") return new Response("upstream", { status: 500 });
    if (mode === "missing") return new Response(JSON.stringify({ code: "PGRST205", message: "Could not find the table 'public.markets' in the schema cache" }), { status: 404 });
    return new Response(JSON.stringify([{ code: "mad", tz: "Europe/Madrid", send_open_h: 9, send_close_h: 21, enabled: true }, { ...MNL_ROW, enabled: false }]), { status: 200 });
  }) as typeof fetch;
  M.resetMarketCache();
  const a = await M.loadMarkets({ url: "https://db.invalid", key: "k" });
  check("table missing: Madrid built in, not from the table", [a.fromTable, a.error, a.byCode.get("mad") === M.MADRID, a.byCode.has("mnl")], [false, "missing", true, false]);
  check("table missing: loadMarket('mnl') is null (never written to)", await M.loadMarket("mnl", { url: "https://db.invalid", key: "k" }), null);
  check("read once per invocation", n, 1);
  M.resetMarketCache(); mode = "rows";
  const b = await M.loadMarkets({ url: "https://db.invalid", key: "k" });
  check("rows: both cities, Manila off", [b.fromTable, b.byCode.get("mad").fromTable, b.byCode.get("mnl").enabled, b.byCode.get("mnl").tz], [true, true, false, "Asia/Manila"]);
  M.resetMarketCache(); mode = "throw";
  const c = await M.loadMarkets({ url: "https://db.invalid", key: "k" });
  check("network error: Madrid built in", [c.fromTable, c.byCode.get("mad") === M.MADRID, c.byCode.has("mnl")], [false, true, false]);
  M.resetMarketCache(); mode = "500";
  const d = await M.loadMarkets({ url: "https://db.invalid", key: "k" });
  check("server error: Madrid built in, the error kept", [d.fromTable, /read failed/.test(String(d.error))], [false, true]);
  M.resetMarketCache();
  globalThis.fetch = realFetch;
}

// Clocks. H7: from 00:00 to 07:00 Manila (08:00 in Madrid's summer) Madrid's date is a day behind.
const clockCases: Array<[string, string, string, number, number]> = [
  // [utc, tz, ymd, hour, weekday]
  ["2026-11-30T16:30:00Z", "Asia/Manila", "2026-12-01", 0, 2],
  ["2026-11-30T16:30:00Z", "Europe/Madrid", "2026-11-30", 17, 1],
  ["2026-11-30T22:59:00Z", "Asia/Manila", "2026-12-01", 6, 2],
  ["2026-11-30T22:59:00Z", "Europe/Madrid", "2026-11-30", 23, 1],
  ["2026-12-01T15:30:00Z", "Asia/Manila", "2026-12-01", 23, 2],
  ["2026-12-01T15:30:00Z", "Europe/Madrid", "2026-12-01", 16, 2],
  ["2026-07-14T16:30:00Z", "Asia/Manila", "2026-07-15", 0, 3],
  ["2026-07-14T16:30:00Z", "Europe/Madrid", "2026-07-14", 18, 2],
  ["2026-07-14T22:59:00Z", "Asia/Manila", "2026-07-15", 6, 3],
  ["2026-07-14T22:59:00Z", "Europe/Madrid", "2026-07-15", 0, 3],
  ["2026-03-29T00:59:00Z", "Europe/Madrid", "2026-03-29", 1, 0],
  ["2026-03-29T01:00:00Z", "Europe/Madrid", "2026-03-29", 3, 0],
  ["2026-10-25T00:30:00Z", "Europe/Madrid", "2026-10-25", 2, 0],
  ["2026-10-25T01:30:00Z", "Europe/Madrid", "2026-10-25", 2, 0],
  ["2026-12-01T23:30:00Z", "Europe/Madrid", "2026-12-02", 0, 3],
];
for (const [u, tz, ymd, hour, wd] of clockCases) {
  const c = M.cityClock(tz, new Date(u));
  check(`cityClock ${tz} at ${u}`, [c.ymd, c.hour, c.weekday, c.today.toISOString().slice(0, 10)], [ymd, hour, wd, ymd]);
}
// The old Madrid helpers, as they were, against cityClock for every half hour of a year.
{
  const oldYmd = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });
  const oldHour = (d: Date) => parseInt(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hour12: false }).format(d), 10);
  const oldParts = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  let bad = 0;
  for (let t = RealDate.parse("2026-01-01T00:00:00Z"); t < RealDate.parse("2027-01-01T00:00:00Z"); t += 30 * 60e3 + 7e3) {
    const d = new Date(t);
    const c = M.cityClock("Europe/Madrid", d);
    const p = oldParts(d);
    const g = (k: string) => p.find((x) => x.type === k)?.value || "";
    const oldDow = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(g("weekday").slice(0, 3).toLowerCase());
    const oldMin = parseInt(g("hour"), 10) * 60 + parseInt(g("minute"), 10);
    if (c.ymd !== oldYmd.format(d) || c.hour !== oldHour(d) || c.weekday !== oldDow || c.minutes !== oldMin) bad++;
  }
  check("cityClock('Europe/Madrid') agrees with the old Madrid helpers all through 2026 (17,500 instants)", bad, 0);
}
// Sending hours.
const MAD = M.MADRID;
const MNL_ON = { ...mnl, enabled: true };
check("Madrid 08:59 / 09:00 / 20:59 / 21:00 (winter)", ["2026-12-01T07:59:00Z", "2026-12-01T08:00:00Z", "2026-12-01T19:59:00Z", "2026-12-01T20:00:00Z"].map((u) => M.withinSendingHours(MAD, new Date(u))), [false, true, true, false]);
check("Madrid 08:59 / 09:00 (summer)", ["2026-07-15T06:59:00Z", "2026-07-15T07:00:00Z"].map((u) => M.withinSendingHours(MAD, new Date(u))), [false, true]);
check("Manila 08:59 / 09:00 / 20:59 / 21:00", ["2026-12-01T00:59:00Z", "2026-12-01T01:00:00Z", "2026-12-01T12:59:00Z", "2026-12-01T13:00:00Z"].map((u) => M.withinSendingHours(MNL_ON, new Date(u))), [false, true, true, false]);

// Phones. Madrid's is toWa, unchanged.
const toWa = (raw: string) => { let n = String(raw || "").replace(/[^0-9]/g, ""); if (n.length === 9 && /^[6789]/.test(n)) n = "34" + n; return n; };
const madPhones = ["612345678", "+34 612 345 678", "0034612345678", "912345678", "34612345678", "+44 7700 900123", "612-345-678", "6123456", "", "+612345678", "(91) 234 56 78", "800123456", "512345678"];
check("normalisePhone(x, '34') is toWa for every shape", madPhones.map((p) => M.normalisePhone(p, "34")), madPhones.map(toWa));
check("Manila mobiles, landlines and foreign numbers", ["0917 123 4567", "917-123-4567", "+63 917 123 4567", "639171234567", "0063 917 123 4567", "(02) 8123 4567", "+34 612 345 678", "12345"].map((p) => M.normalisePhone(p, "63")), ["639171234567", "639171234567", "639171234567", "639171234567", "639171234567", "63281234567", "34612345678", "12345"]);

// ---------------------------------------------------------------------------
// 2. parseHours
// ---------------------------------------------------------------------------
const ds = await Deno.readTextFile(src);
const liftFn = (head: string) => { const i = ds.indexOf(head); if (i < 0) throw new Error(`missing: ${head}`); return ds.slice(i, ds.indexOf("\n}\n", i) + 3); };
const liftRe = (re: RegExp) => { const m = ds.match(re); if (!m) throw new Error(`missing: ${re}`); return m[0]; };
const lifted = liftRe(/const DAY_IDX: Record<string, number> = \{[\s\S]*?\n\};\n/) + liftRe(/const stripAccents = [^\n]*\n/) + liftFn("function parseHours(") + liftFn("function slotOpenAt(")
  + "\nexport { parseHours, slotOpenAt };\n";
const P = await import(`data:application/typescript;base64,${btoa(unescape(encodeURIComponent(lifted)))}`);
// dispatch-studios v16 to v51, frozen (the parser every Madrid string was read with).
const V16_DAY_IDX: Record<string, number> = { sun: 0, dom: 0, mon: 1, lun: 1, tue: 2, mar: 2, wed: 3, mie: 3, thu: 4, jue: 4, fri: 5, vie: 5, sat: 6, sab: 6 };
function v16ParseHours(text: unknown): Map<number, [number, number]> | null {
  const raw = String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  if (!raw) return null;
  const out = new Map<number, [number, number]>();
  const toMin = (h: string) => { const [a, b] = h.split(":"); return parseInt(a, 10) * 60 + (parseInt(b || "0", 10) || 0); };
  for (const seg0 of raw.split(/[,;]|\s+y\s+|\s+and\s+/)) {
    const seg = seg0.trim();
    if (!seg) continue;
    const m = seg.match(/^(.*?)\s*(\d{1,2}(?::\d{2})?)\s*[-–a]\s*(\d{1,2}(?::\d{2})?)\s*h?$/);
    if (!m) return null;
    const dayPart = m[1].trim();
    const open = toMin(m[2]), close = toMin(m[3]);
    const days: number[] = [];
    if (dayPart === "" || /^(daily|todos los dias|every day|diario|cada dia)$/.test(dayPart)) days.push(0, 1, 2, 3, 4, 5, 6);
    else {
      for (const tok of dayPart.split(/\s*\/\s*|\s+/)) {
        const range = tok.match(/^([a-z]{3})[a-z]*\s*[-–]\s*([a-z]{3})[a-z]*$/);
        if (range) {
          const a = V16_DAY_IDX[range[1]], b = V16_DAY_IDX[range[2]];
          if (a === undefined || b === undefined) return null;
          for (let d = a; ; d = (d + 1) % 7) { days.push(d); if (d === b) break; }
        } else {
          const one = tok.match(/^([a-z]{3})[a-z]*\.?$/);
          if (!one || V16_DAY_IDX[one[1]] === undefined) return null;
          days.push(V16_DAY_IDX[one[1]]);
        }
      }
    }
    for (const d of days) out.set(d, [open, close]);
  }
  return out.size ? out : null;
}
const week = (m: Map<number, [number, number]> | null) => m ? [0, 1, 2, 3, 4, 5, 6].map((d) => m.get(d) ?? null) : null;
// SELECT DISTINCT opening_hours FROM partners (live, 30 Nov 2026): 19 values, 33 studios.
const LIVE_MADRID_HOURS: unknown[] = [
  "Mon-Sat 10:00-20:00", "Daily 10:00-21:00", "Mon-Fri 10:00-20:00, Sat 10:00-18:00", "Daily 10:00-22:00", "Lun-Vie 10:00-21:00",
  { fri: { open: "10:00", close: "20:00" }, mon: { open: "10:00", close: "20:00" }, sat: { closed: true }, sun: { closed: true }, thu: { open: "10:00", close: "20:00" }, tue: { open: "10:00", close: "20:00" }, wed: { open: "10:00", close: "20:00" } },
  "Todos los días 12:00-20:00", "Daily 11:00-21:00", "Lun-Vie 12:00-22:00, Sáb 13:00-22:00, Dom 18:00-21:00", "Mon-Sat 10:00-21:00, Sun 11:00-19:00",
  "Tue-Sun 00:00-23:59", "Lun-Vie 10:00-20:00, Sáb 10:00-14:00", "Mon-Fri 9:00-20:00, Sat 9:00-14:00", "Sun-Thu 10:00-21:30, Fri-Sat 10:00-22:00",
  "Mié-Sáb 10:00-21:00", "Mon-Sat 10:00-21:00", "Mon-Sun 10:00-21:00", "Mon-Fri 10:00-21:00, Sat 10:00-18:00", "Todos los días 11:00-21:00",
];
// The cases tests/replay.mjs pins dispatch-studios' parser to (socios hours, 23 Oct).
const REPLAY_CASES = ["Lun-Vie 10:00-20:00", "Lun-Sáb 10:00-20:00", "Mon-Sat 10:00-20:00", "Lun-Vie 10:00-20:00, Sáb 10:00-14:00", "Todos los días 10:00-21:00", "Daily 10:00-21:00", "Sun-Thu 10:00-21:30, Fri-Sat 10:00-22:00", "Sáb-Dom 11:00-15:00", "Lun/Mié/Vie 10:00-20:00", "Lun-Dom 00:00-24:00", "Lun-Vie 10-20h", "Lun-Vie 10:00–20:00", "10:00-20:00", "Lun-Vie 10:00-14:00 y 17:00-21:00, Sáb 10:00-14:00", "Todos los días 10:00-14:00 y 17:00-21:00", "Lun-Vie 10:00-20:00, Lun 12:00-14:00", "Lun-Dom 22:00-02:00", "Lun-Vie 10h-20h", "Lun-Vie 10.00-20.00", "de lunes a sábado, de 10 a 21", "", '{"mon":{"open":"10:00","close":"20:00"}}'];
// The object form reaches the parser as String(object), as it does from PostgREST.
check("every live Madrid opening_hours value reads exactly as before", LIVE_MADRID_HOURS.map((h) => week(P.parseHours(h))), LIVE_MADRID_HOURS.map((h) => week(v16ParseHours(h))));
check("every replay.mjs case reads exactly as before", REPLAY_CASES.map((h) => week(P.parseHours(h))), REPLAY_CASES.map((h) => week(v16ParseHours(h))));
check("live Madrid values: the 18 strings readable, the object form unknown", [LIVE_MADRID_HOURS.length, LIVE_MADRID_HOURS.map((h) => P.parseHours(h) !== null).filter(Boolean).length], [19, 18]);
const ALL = (o: number, c: number) => [0, 1, 2, 3, 4, 5, 6].map(() => [o, c]);
check("10AM-10PM", week(P.parseHours("10AM-10PM", true)), ALL(600, 1320));
check("10:00 am - 9:30 pm", week(P.parseHours("10:00 am - 9:30 pm", true)), ALL(600, 1290));
check("Mon-Sun: 10 a.m. - 12 midnight is 12 am", week(P.parseHours("Mon-Sun: 10 a.m. - 12 a.m.", true)), ALL(600, 0));
check("12pm-8pm", week(P.parseHours("Daily 12pm-8pm", true)), ALL(720, 1200));
check("24 hours", week(P.parseHours("24 hours", true)), ALL(0, 1440));
check("Open 24 hours, and Daily 24/7", [week(P.parseHours("Open 24 hours", true)), week(P.parseHours("Daily 24/7", true))], [ALL(0, 1440), ALL(0, 1440)]);
check("Mon-Sat 10AM-8PM, Sun closed", week(P.parseHours("Mon-Sat 10AM-8PM, Sun closed", true)), [null, [600, 1200], [600, 1200], [600, 1200], [600, 1200], [600, 1200], [600, 1200]]);
check("Daily 11am-2am, Mon closed", week(P.parseHours("Daily 11am-2am, Mon closed", true)), [[660, 120], null, [660, 120], [660, 120], [660, 120], [660, 120], [660, 120]]);
check("18:00-02:00 (24-hour clock past midnight)", week(P.parseHours("Mon-Sun 18:00-02:00", true)), ALL(1080, 120));
check("a bad day name in a closed segment: unknown", P.parseHours("Mon-Sat 10AM-8PM, Xyz closed", true), null);
check("'de 10 a 21' is still not an am/pm time", P.parseHours("Lun-Vie de 10 a 21", true), null);
// slotOpenAt: a night that runs past midnight belongs to the evening before.
{
  const night = P.parseHours("Mon-Sun 18:00-02:00", true);
  check("night: Tue 01:00 open, 02:00 shut, 03:00 shut, 17:59 shut, 18:00 open, 23:59 open", [60, 120, 180, 1079, 1080, 1439].map((m) => P.slotOpenAt(night, 2, m, true)), [true, false, false, false, true, true]);
  const weekend = P.parseHours("Fri-Sat 20:00-03:00", true);
  check("Fri-Sat 20:00-03:00: Sun 01:00 open (Saturday night), Mon 01:00 shut, Sat 01:00 open (Friday night)", [P.slotOpenAt(weekend, 0, 60, true), P.slotOpenAt(weekend, 1, 60, true), P.slotOpenAt(weekend, 6, 60, true)], [true, false, true]);
  const calma = P.parseHours("Mon-Sat 10:00-20:00");
  for (const wide of [false, true]) {
    check(`Mon-Sat 10:00-20:00 (wide ${wide}): Sun shut, Mon 09:59 shut, 10:00 open, 19:59 open, 20:00 shut`, [P.slotOpenAt(calma, 0, 720, wide), P.slotOpenAt(calma, 1, 599, wide), P.slotOpenAt(calma, 1, 600, wide), P.slotOpenAt(calma, 1, 1199, wide), P.slotOpenAt(calma, 1, 1200, wide)], [false, false, true, true, false]);
  }
  const allDay = P.parseHours("Lun-Dom 00:00-24:00");
  check("00:00-24:00 is open at 00:00 and 23:59", [P.slotOpenAt(allDay, 3, 0), P.slotOpenAt(allDay, 3, 1439)], [true, true]);
  // Madrid reads a close past midnight as v16 did: shut all day.
  const madNight = P.parseHours("Lun-Dom 22:00-02:00");
  check("Madrid: Lun-Dom 22:00-02:00 is shut at 01:00, 21:59 and 23:00, as in v16 (replay.mjs pins it)", [60, 1319, 1380].map((m) => P.slotOpenAt(madNight, 3, m)), [false, false, false]);
}

// Review (30 Nov): strings no live Madrid studio has yet, but that Jordan may
// write into opening_hours when a studio tells us its hours. Madrid reads
// each exactly as v16 did; outside Madrid each gets the wide reading.
// [text, wide week, Madrid open at Sun 12:00, wide open at Sun 12:00, Madrid open at Mon 23:00, wide open at Mon 23:00]
const REVIEW_PINS: Array<[string, unknown, boolean | null, boolean, boolean | null, boolean]> = [
  ["Lun-Sab 10:00-20:00, Dom cerrado", [null, [600, 1200], [600, 1200], [600, 1200], [600, 1200], [600, 1200], [600, 1200]], null, false, null, false],
  ["Lun-Dom 10:00-00:00", ALL(600, 0), false, true, false, true],
  ["Abierto 24 horas", ALL(0, 1440), null, true, null, true],
  ["Mon-Sun: 10-21", ALL(600, 1260), null, true, null, false],
  ["everyday 10-21", ALL(600, 1260), null, true, null, false],
  ["10am-8pm", ALL(600, 1200), null, true, null, false],
];
for (const [t, wideWeek, madSun, wideSun, madMon, wideMon] of REVIEW_PINS) {
  const mad = P.parseHours(t), wide = P.parseHours(t, true);
  // null: Madrid cannot read it, so it never blocks an ask (v16).
  const open = (h: Map<number, [number, number]> | null, dow: number, min: number, w: boolean) => h ? P.slotOpenAt(h, dow, min, w) : null;
  check(`pin "${t}": Madrid reads it as v16`, week(mad), week(v16ParseHours(t)));
  check(`pin "${t}": outside Madrid, the wide reading`, week(wide), wideWeek);
  check(`pin "${t}": open Sun 12:00 / Mon 23:00, Madrid then wide`, [open(mad, 0, 720, false), open(wide, 0, 720, true), open(mad, 1, 1380, false), open(wide, 1, 1380, true)], [madSun, wideSun, madMon, wideMon]);
}

// ---------------------------------------------------------------------------
// 3. The handler
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
const MAD_STUDIOS = [1, 2, 3].map((i) => ({ id: `m${i}`, business_name: `Madrid ${i}`, wa: `3460000${String(i).padStart(4, "0")}`, market: "mad", hours: "Mon-Sat 10:00-20:00" }));
const MNL_STUDIOS = [
  { id: "p1", business_name: "Makati 1", wa: "639170000001", market: "mnl", hours: "Daily 6PM-2AM" },
  { id: "p2", business_name: "Makati 2", wa: "639170000002", market: "mnl", hours: "Mon-Sat 10AM-8PM, Sun closed" },
  { id: "p3", business_name: "Makati 3", wa: "639170000003", market: "mnl", hours: "24 hours" },
];
const STUDIOS = [...MAD_STUDIOS, ...MNL_STUDIOS];
let w!: {
  migrated: boolean; mnlEnabled: boolean; reqs: Row[]; byId: Map<number, Row>; deadRows?: Row[]; yesRows?: Row[];
  failFilter?: boolean; failPartnerMarket?: boolean; reaskRow?: Row; inbound: Row[];
  probeFail?: boolean; hoursFail?: boolean;
};
const calls: Array<{ method: string; url: string; body: string }> = [];
const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const yesAsk = (pid: string) => ({ request_id: 8000, partner_id: pid, created_at: ago(100), sent_at: ago(100), outcome: "accepted", accepted_at: ago(100), replied_at: ago(100), offered_at: ago(100), offered_time: "18:00", offered_times: null, quoted_price: null, customer_answer: null });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
  const method = String(init?.method || "GET");
  const body = String(init?.body || "");
  calls.push({ method, url, body });
  if (url.includes("api.resend.com") || url.includes("graph.facebook.com") || url.includes("/functions/v1/")) return J({ ok: true });
  if (url.includes("/rest/v1/markets")) {
    if (!w.migrated) return J({ code: "PGRST205", message: "Could not find the table 'public.markets' in the schema cache" }, 404);
    return J([{ code: "mad", name: "Madrid", tz: "Europe/Madrid", country_code: "34", studio_lang: "es", send_open_h: 9, send_close_h: 21, enabled: true }, { ...MNL_ROW, send_open_h: 9, send_close_h: 21, enabled: w.mnlEnabled }]);
  }
  if (/\/rest\/v1\/(whatsapp_requests|partners)\?select=market&limit=1$/.test(url)) {
    if (w.probeFail) return new Response("<html><body>502 Bad Gateway</body></html>", { status: 502, headers: { "Content-Type": "text/html" } });
    return w.migrated ? J([{ market: "mad" }]) : J({ code: "42703", message: "column does not exist" }, 400);
  }
  // Today's database refuses any read that names the column, as PostgREST does.
  const tbl = (url.match(/\/rest\/v1\/(partners|whatsapp_requests)\?/) || [])[1];
  if (tbl && !w.migrated && method === "GET" && (/select=([^&]*,)?market(?=[,&]|$)/.test(url) || /[?&]market=/.test(url))) {
    return J({ code: "42703", details: null, hint: null, message: `column ${tbl}.market does not exist` }, 400);
  }
  if (tbl === "partners" && w.hoursFail && url.includes("id=in.(") && url.includes("opening_hours")) return J({ message: "canceling statement due to statement timeout" }, 500);
  if (url.includes("/rpc/")) {
    const b = JSON.parse(body || "{}");
    const pool = STUDIOS.filter((s) => s.market === (b.p_market ?? "mad"));
    return J(pool.map((s, i) => ({ id: s.id, business_name: s.business_name, wa: s.wa, area: "x", km: 1 + i, fit: true, rank: i + 1, widened: false, score: 50 - i })));
  }
  if (url.includes("/rest/v1/app_secrets") || url.includes("/rest/v1/wa_sessions") || url.includes("/rest/v1/funnel_events")) return J([]);
  if (url.includes("/rest/v1/whatsapp_requests")) {
    const id = Number((url.match(/id=eq\.(\d+)/) || [])[1] || 0);
    const strip = (r: Row) => { if (w.migrated) return r; const { market: _m, ...rest } = r; return rest; };
    if (method === "PATCH") return J(id && w.byId.get(id) ? [strip(w.byId.get(id)!)] : []);
    if (id) {
      const r = w.byId.get(id);
      if (url.includes("select=market&limit=1")) return J(r ? [{ market: r.market }] : []);
      if (url.includes("select=stage,stage_note,created_at")) return J(r ? [{ stage: r.stage, stage_note: "", created_at: r.created_at, client_phone: r.client_phone }] : []);
      return J(r ? [strip(r)] : []);
    }
    if (url.includes("client_phone=ilike")) return J([]);
    if (w.failFilter && url.includes("market=in.")) return J({ code: "42703", message: "column whatsapp_requests.market does not exist" }, 400);
    const on = (url.match(/market=in\.\(([^)]*)\)/) || [])[1];
    return J(w.reqs.filter((r) => !on || on.split(",").includes(String(r.market))).map(strip));
  }
  if (url.includes("/rest/v1/request_dispatch")) {
    if (method !== "GET") return J(method === "POST" ? [{ id: 555, send_error: null }] : [{ id: 1 }]);
    if (url.includes("partner_id=in.(") || url.includes("request_id=in.(")) return J(STUDIOS.map((s) => yesAsk(s.id)));
    if (url.includes("outcome=in.(pending,accepted)&created_at=gte")) return J(w.deadRows || []);
    if (url.includes("outcome=eq.accepted&offered_time=is.null")) return J(w.yesRows || []);
    if (url.includes("&partner_id=eq.") && url.includes("select=id,outcome")) return J(w.reaskRow ? [w.reaskRow] : []);
    return J([]);
  }
  if (url.includes("/rest/v1/partners")) {
    const m = url.match(/whatsapp\.ilike\.\*(\d+)\*/);
    const asRow = (s: typeof STUDIOS[number]) => ({ id: s.id, business_name: s.business_name, opening_hours: s.hours, whatsapp: s.wa, phone: null, neighbourhood: "x", city: "x", ...(w.migrated ? { market: s.market } : {}) });
    if (m && w.failPartnerMarket && url.endsWith("select=market&limit=1")) return J({ message: "canceling statement due to statement timeout" }, 500);
    if (m) { const s = STUDIOS.find((x) => x.wa.endsWith(m[1])); return J(s ? [asRow(s)] : []); }
    const ids = (url.match(/id=(?:in\.\(([^)]*)\)|eq\.([^&]+))/) || []);
    const want = String(ids[1] || ids[2] || "").split(",");
    return J(STUDIOS.filter((s) => want.includes(s.id)).map(asRow));
  }
  if (url.includes("/rest/v1/wa_messages")) {
    if (method === "POST" || url.includes("phone=in.(") || url.includes("created_at=gt.")) return J([]);
    if (url.includes("direction=eq.out")) return J([{ id: 1 }]);
    if (url.includes("order=created_at.desc&limit=1")) return J([]);
    return J([{ id: 1 }]);
  }
  return J([]);
}) as typeof fetch;

let handler: ((req: Request) => Promise<Response>) | null = null;
(Deno as unknown as { serve: unknown }).serve = (h: (req: Request) => Promise<Response>) => { handler = h; return {}; };
const mod = await import(src.href);
mod.start({ opsKey: "k", resendKey: "r", waToken: "w" });
async function post(body: Row) {
  calls.length = 0;
  const res = await handler!(new Request("http://x/?key=k", { method: "POST", body: JSON.stringify(body) }));
  const out = await res.json();
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  return out as any;
}
const writes = () => calls.filter((c) => c.method !== "GET" && !c.url.includes("/rpc/") && !c.url.includes("/functions/v1/wa-bot"));
const studioSends = () => calls.filter((c) => c.url.includes("graph.facebook.com") || c.url.includes("api.resend.com"));
const rpcBodies = () => calls.filter((c) => c.url.includes("/rpc/")).map((c) => JSON.parse(c.body));
const req = (id: number, market: string, extra: Row = {}): Row => ({ id, market, first_name: "Ana", client_phone: market === "mad" ? "34999000111" : null, contact_email: "ana@realmail.es", service_name: "Relaxing", day1: "Today", time1: "18:00", area: "x", created_at: ago(0.1), stage: "new", dispatched_at: null, message_text: "", ...extra });
function setWorld(migrated: boolean, mnlEnabled: boolean, reqs: Row[], extra: Partial<typeof w> = {}) {
  w = { migrated, mnlEnabled, reqs, byId: new Map(reqs.map((r) => [Number(r.id), r])), inbound: [], ...extra };
}

// --- Madrid, on today's database (no markets table, no market column) ---
at("2026-12-01T11:00:00Z"); // 12:00 Madrid
setWorld(false, false, [req(900, "mad")]);
let out = await post({ request_id: 900, dry_run: true });
check("today's db: Madrid dry run asks its studios", out.results[0].candidates.map((c: any) => c.name), ["Madrid 1", "Madrid 2", "Madrid 3"]);
check("today's db: the candidate function is called exactly as before (no p_market)", rpcBodies(), [{ p_area: "x", p_want: "Relaxing", p_limit: 12 }]);
check("today's db: no read names the market column", calls.filter((c) => /[,=]market\b|market=in/.test(c.url.replace(/select=market&limit=1$/, ""))).map((c) => c.url), []);
check("today's db: the dry run says nothing about markets", ["market", "marketEnabled", "studioBlock"].some((k) => k in out.results[0]), false);
check("today's db: requestDate on Madrid's clock", [out.results[0].requestDate, out.results[0].sameDay], ["2026-12-01", true]);
at("2026-12-01T21:00:00Z"); // 22:00 Madrid
out = await post({ sweep: true });
check("today's db: 22:00 Madrid defers, word for word", out, { ok: true, deferred: true, madrid_hour: 22 });
out = await post({ studio_note: { request_id: 900, phone: "600000001", text: "Hola.", short: "hola" } });
check("today's db: a studio note at 22:00 is refused with Madrid's hours", out, { ok: false, how: "hours", why: "outside 9:00-21:00 Madrid" });

// --- Review (30 Nov): the market-column probe gets a 502 page ---
// Sunday 11:00 Madrid, studios "Mon-Sat 10:00-20:00": nobody may be asked.
// v52 as first written counted the failed probe as "column present", the
// hours read then failed on today's database, and all three closed studios
// were asked. Each answer must be the one a working probe gives.
{
  const sunday = "2026-12-06T10:00:00Z";
  const scen: Array<[string, Row]> = [
    ["request_id", { request_id: 900 }],
    ["sweep", { sweep: true }],
    ["studio_note", { studio_note: { request_id: 900, phone: "600000001", text: "Hola.", short: "hola" } }],
    ["notify", { notify: { request_id: 900, text: "Hola.", short: "hola" } }],
    ["send", { send: { phone: "600000001", text: "Hola." } }],
  ];
  for (const migrated of [false, true]) {
    for (const [name, body] of scen) {
      const runIt = async (probeFail: boolean) => {
        at(sunday);
        setWorld(migrated, false, [req(900, "mad", { created_at: ago(0.1) })], { probeFail });
        const o = await post(body);
        return { o, sends: studioSends().map((c) => c.url.includes("graph.facebook.com") ? JSON.parse(c.body).to : "email") };
      };
      const ok = await runIt(false), bad = await runIt(true);
      check(`${migrated ? "migrated" : "today's db"}, Sunday 11:00, probe 502: ${name} answers as with a working probe`, bad, ok);
    }
  }
  at(sunday);
  setWorld(false, false, [req(900, "mad", { created_at: ago(0.1) })], { probeFail: true });
  out = await post({ request_id: 900 });
  check("today's db, probe 502: the three closed studios are skipped, none written to", [out.results[0].sent, out.results[0].skippedClosed, studioSends().length], [0, ["Madrid 1 (cerrado los domingos)", "Madrid 2 (cerrado los domingos)", "Madrid 3 (cerrado los domingos)"], 0]);
  out = await post({ studio_note: { request_id: 900, phone: "600000001", text: "Hola.", short: "hola" } });
  check("today's db, probe 502: a studio note to a closed studio is refused for its hours", [out, studioSends().length], [{ ok: false, how: "skipped", why: "cerrado los domingos" }, 0]);
  // A weekday: the request goes out exactly as with a working probe.
  for (const migrated of [false, true]) {
    const runIt = async (probeFail: boolean) => {
      at("2026-12-07T08:30:00Z"); // Mon 09:30 Madrid
      setWorld(migrated, false, [req(900, "mad", { day1: "Today", time1: "Evening (18-21)", created_at: ago(0.1) })], { probeFail });
      const o = await post({ request_id: 900 });
      return { o, sends: studioSends().filter((c) => c.url.includes("graph.facebook.com")).map((c) => c.body), writes: writes().map((c) => `${c.method} ${c.url.replace(/,market(?=&|$)/g, "").replace(/&market=in\.\(mad\)/, "")} ${c.body}`) };
    };
    const ok = await runIt(false), bad = await runIt(true);
    check(`${migrated ? "migrated" : "today's db"}, Monday 09:30, probe 502: the same three asks, word for word, and the same writes`, bad, ok);
    check(`${migrated ? "migrated" : "today's db"}, Monday 09:30: three asks went out`, ok.o.results[0].sent, 3);
  }
  // Migrated, probe 502, Manila off: still refused everywhere (the reads that
  // name the column work, so the row is read as Manila's).
  at("2026-12-01T11:00:00Z");
  setWorld(true, false, [req(901, "mnl")], { probeFail: true });
  out = await post({ studio_note: { request_id: 901, phone: "639170000001", text: "Hi", short: "hi" } });
  check("migrated, probe 502: a studio note on a Manila request is refused", [out, studioSends().length], [{ ok: false, how: "market", why: "market mnl is not enabled" }, 0]);
  out = await post({ notify: { request_id: 901, text: "Hi", short: "hi" } });
  check("migrated, probe 502: notify on a Manila request is refused", [out, writes().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
  out = await post({ send: { phone: "+639170000001", text: "Hi" } });
  check("migrated, probe 502: the send op refuses a Manila studio", [out, studioSends().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
  out = await post({ request_id: 901 });
  check("migrated, probe 502: a Manila request_id is skipped", [out.results[0].skipped, writes().length], ["market mnl is not enabled", 0]);
  out = await post({ sweep: true });
  check("migrated, probe 502: the sweep never reaches the Manila request", [out, writes().length], [{ ok: true, handled: 0 }, 0]);
}

// --- Review (30 Nov): opening hours that cannot be read stop the ask ---
for (const migrated of [false, true]) {
  at("2026-12-07T08:30:00Z"); // Mon 09:30 Madrid
  setWorld(migrated, false, [req(900, "mad", { day1: "Today", time1: "Evening (18-21)", created_at: ago(0.1) })], { hoursFail: true });
  out = await post({ request_id: 900 });
  const r0 = out.results[0];
  check(`${migrated ? "migrated" : "today's db"}: hours unreadable, nobody asked, the claim handed back to the sweep`, [r0.sent, r0.reason, r0.why, r0.skippedClosed, studioSends().length, writes().filter((c) => c.url.includes("whatsapp_requests?id=eq.900")).map((c) => c.body).slice(-1)[0]], [0, "recheck_failed", "the studios' opening hours could not be read", ["Madrid 1 (hours unreadable)", "Madrid 2 (hours unreadable)", "Madrid 3 (hours unreadable)"], 0, JSON.stringify({ dispatched_at: null })]);
  out = await post({ request_id: 900, dry_run: true });
  check(`${migrated ? "migrated" : "today's db"}: hours unreadable on a dry run says so`, [out.results[0].reason, out.results[0].dryRun, writes().length], ["recheck_failed", true, 0]);
}

// --- Madrid, migrated, Manila off ---
at("2026-12-01T11:00:00Z");
setWorld(true, false, [req(900, "mad"), req(901, "mnl", { created_at: ago(0.1) })]);
out = await post({ request_id: 900, dry_run: true });
check("migrated: Madrid gets p_market mad", rpcBodies(), [{ p_area: "x", p_want: "Relaxing", p_limit: 12, p_market: "mad" }]);
check("migrated: Madrid dry run unchanged", [out.results[0].candidates.map((c: any) => c.name), "market" in out.results[0]], [["Madrid 1", "Madrid 2", "Madrid 3"], false]);
out = await post({ sweep: true });
const sweepUrl = calls.find((c) => c.method === "GET" && c.url.includes("whatsapp_requests?dispatched_at=is.null"))?.url || "";
check("migrated: the sweep reads only markets that are on", /&market=in\.\(mad\)$/.test(sweepUrl), true);
check("migrated: the sweep handles Madrid's request and never sees Manila's", out.results.map((r: any) => r.requestId), [900]);
check("migrated: Madrid's sweep asked its three studios", out.results[0].sent, 3);
check("migrated: no Manila number written to", studioSends().filter((c) => c.body.includes("\"to\":\"63")).length, 0);
// The named list on a Madrid request never reaches a Manila studio.
setWorld(true, false, [req(900, "mad", { stage: "studio_asked", dispatched_at: ago(1) })]);
out = await post({ request_id: 900, extra: true, partner_ids: ["p1", "m2"], force: true, customer_note: false });
check("migrated: a Manila studio named on a Madrid request is dropped", out.results[0].studios, ["Madrid 2"]);

// --- Manila off: every path leaves it alone ---
setWorld(true, false, [req(901, "mnl")]);
out = await post({ request_id: 901 });
check("off: request_id is skipped, nothing claimed or written", [out.results[0].skipped, writes().length, studioSends().length], ["market mnl is not enabled", 0, 0]);
out = await post({ request_id: 901, force: true });
check("off: force does not open it", [out.results[0].skipped, writes().length], ["market mnl is not enabled", 0]);
w.failFilter = true;
out = await post({ sweep: true });
check("off: a sweep whose filter is refused checks each row, and skips Manila's", [out.results?.[0]?.skipped, writes().length, studioSends().length], ["market mnl is not enabled", 0, 0]);
w.failFilter = false;
out = await post({ sweep: true });
check("off: the filtered sweep does not even read it", out, { ok: true, handled: 0 });
setWorld(true, false, [req(901, "mnl", { dispatched_at: ago(1), dispatch_count: 2, stage: "studio_asked" })], { failFilter: true });
out = await post({ widen: true });
check("off: widen leaves it unmarked (it keeps its one widen)", [out.handled, writes().length], [0, 0]);
setWorld(true, false, [req(901, "mnl", { stage: "cancelled" })], { deadRows: [{ id: 11, request_id: 901, partner_id: "p1", phone: "639170000001", channel: "whatsapp", offered_time: null }], yesRows: [{ id: 12, request_id: 901, partner_id: "p2", phone: "639170000002", quoted_price: null, offered_time: null }] });
out = await post({ chase: true });
check("off: chase touches no row and writes to no studio", [out.told_it_ended, out.skipped_market, writes().length, studioSends().length], [[], ["#901 market mnl is not enabled"], 0, 0]);
w.byId.get(901)!.stage = "studio_asked";
out = await post({ chase: true });
check("off: chase for an hour skips it too", [out.chased_for_time, out.skipped_market, writes().length], [[], ["#901 market mnl is not enabled"], 0]);
out = await post({ studio_note: { request_id: 901, phone: "639170000001", text: "Hi", short: "hi" } });
check("off: studio_note refused", [out, studioSends().length], [{ ok: false, how: "market", why: "market mnl is not enabled" }, 0]);
out = await post({ studio_note: { phone: "+63 917 000 0002", text: "Hi", short: "hi", first_name: "Ana" } });
check("off: studio_note with no request, to a Manila studio, refused", out, { ok: false, how: "market", why: "market mnl is not enabled" });
w.failPartnerMarket = true;
out = await post({ studio_note: { phone: "+34 600 000 002", text: "Hola", short: "hola", first_name: "Ana" } });
check("a studio whose market cannot be read is skipped (wa-bot queues it), never taken for Madrid's", [out, studioSends().length], [{ ok: false, how: "skipped", why: "the studio's market could not be read" }, 0]);
w.failPartnerMarket = false;
out = await post({ notify: { request_id: 901, text: "Hi", short: "hi" } });
check("off: notify refused", [out, writes().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
out = await post({ won: { request_id: 901, partner_id: "p1" } });
check("off: won refused, no row marked", [out, writes().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
out = await post({ customer_text: { request_id: 901, text: "Hi" } });
check("off: customer_text refused", [out, studioSends().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
setWorld(true, false, [req(901, "mnl", { stage: "offered" })], { reaskRow: { id: 77, outcome: "expired" } });
out = await post({ reask: { request_id: 901, partner_id: "p1" } });
check("off: reask refused", [out, writes().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
out = await post({ send: { phone: "+639170000001", text: "Hi" } });
check("off: the send op refuses a Manila studio", [out, studioSends().length], [{ ok: false, reason: "market mnl is not enabled" }, 0]);
setWorld(true, false, [req(901, "mnl", { day1: "Tomorrow" })]); // 19:00 in Manila now, so today's 18:00 would be too late
out = await post({ request_id: 901, dry_run: true });
check("off: a dry run still shows what would happen, and says so", [out.results[0].market, out.results[0].marketEnabled, out.results[0].candidates.map((c: any) => c.name), writes().length], ["mnl", false, ["Makati 1", "Makati 2", "Makati 3"], 0]);
check("off: the dry run asks for Manila's studios only", rpcBodies().map((b) => b.p_market), ["mnl"]);
setWorld(true, false, [req(902, "xyz")]);
out = await post({ request_id: 902, dry_run: true });
check("an unknown market is skipped even on a dry run", out.results[0].skipped, "market xyz is unknown");

// --- Manila's clock (H7), with Manila on for the test ---
// [utc now, created hours ago, day1, time1, want requestDate, want reason/sameDay]
const H7: Array<[string, string, string, string, string, boolean]> = [
  // 00:30 Manila on Tue 1 Dec = 17:30 Mon 30 Nov in Madrid (winter)
  ["2026-11-30T16:30:00Z", "00:30 Manila, winter", "Today", "18:00", "2026-12-01", true],
  ["2026-11-30T16:30:00Z", "00:30 Manila, winter", "Tomorrow", "10:00", "2026-12-02", false],
  // 06:59 Manila = 23:59 Madrid the day before
  ["2026-11-30T22:59:00Z", "06:59 Manila, winter", "Today", "18:00", "2026-12-01", true],
  // 23:30 Manila = 16:30 Madrid, same date
  ["2026-12-01T15:30:00Z", "23:30 Manila, winter", "Tomorrow", "11:00", "2026-12-02", false],
  // Madrid's summer (UTC+2): 00:30 Manila on 15 Jul = 18:30 on 14 Jul in Madrid
  ["2026-07-14T16:30:00Z", "00:30 Manila, summer", "Today", "19:00", "2026-07-15", true],
  ["2026-07-14T22:59:00Z", "06:59 Manila, summer", "Tomorrow", "10:00", "2026-07-16", false],
  ["2026-07-15T15:30:00Z", "23:30 Manila, summer", "Tomorrow", "10:00", "2026-07-16", false],
  // and a same-day ask at 07:30 Manila, when Madrid (00:30 CEST) has only just reached the same date
  ["2026-07-14T23:30:00Z", "07:30 Manila, summer", "Hoy", "19:00", "2026-07-15", true],
];
for (const [u, label, day1, time1, ymd, same] of H7) {
  at(u);
  setWorld(true, true, [req(901, "mnl", { day1, time1, created_at: ago(0.05) })]);
  out = await post({ request_id: 901, dry_run: true });
  const r0 = out.results[0];
  check(`Manila clock ${label}: ${day1} is ${ymd}, not stale`, [r0.requestDate, r0.sameDay, r0.reason ?? null], [ymd, same, null]);
}
// Madrid's clock would have read the first one as 30 Nov, and "Hoy" typed then as stale today.
at("2026-12-01T01:00:00Z"); // 09:00 Manila on 1 Dec, 02:00 Madrid
setWorld(true, true, [req(901, "mnl", { day1: "Hoy", time1: "18:00", created_at: "2026-11-30T16:30:00Z" })]);
out = await post({ request_id: 901, dry_run: true });
check("Manila: 'Hoy' typed at 00:30 Manila is still today at 09:00 Manila (Madrid read it as yesterday: stale)", [out.results[0].requestDate, out.results[0].reason ?? null], ["2026-12-01", null]);
at("2026-12-01T09:30:00Z"); // 17:30 Manila
setWorld(true, true, [req(901, "mnl", { day1: "Today", time1: "Afternoon (13-18)", created_at: ago(0.1) })]);
out = await post({ request_id: 901, dry_run: true });
check("Manila: too late is read on Manila's clock and says so", [out.results[0].reason, out.results[0].why], ["too_late", "asked for Afternoon (13-18), last possible start 17:00, it is 17:30 in Manila"]);
// Studio hours on Manila's clock and the new formats.
at("2026-12-05T04:00:00Z"); // Sat 5 Dec 12:00 Manila, asking for Sunday at 01:30
setWorld(true, true, [req(901, "mnl", { day1: "Domingo", time1: "01:30", created_at: ago(0.05) })]);
out = await post({ request_id: 901, dry_run: true });
check("Manila: Sunday 01:30 asks the 6PM-2AM studio (Saturday night) and the 24 hours one, not the one closed on Sunday", [out.results[0].candidates.map((c: any) => c.name), out.results[0].skippedClosed], [["Makati 1", "Makati 3"], ["Makati 2 (cerrado los domingos)"]]);
// Sending hours: Manila on its own clock while Madrid sleeps.
at("2026-12-01T02:00:00Z"); // 10:00 Manila, 03:00 Madrid
setWorld(true, true, [req(900, "mad", { created_at: ago(0.1) }), req(901, "mnl", { created_at: ago(0.1) })]);
out = await post({ sweep: true });
const byId = Object.fromEntries(out.results.map((r: any) => [r.requestId, r]));
check("Manila on, 10:00 Manila / 03:00 Madrid: Madrid's request waits, unclaimed", [byId[900]?.skipped, byId[900]?.deferred], ["outside 9:00-21:00 Madrid", true]);
check("... Manila's goes ahead, but no studio is written to in Spanish (no English templates yet)", [byId[901]?.sent, studioSends().filter((c) => c.url.includes("graph.facebook.com")).length, (byId[901]?.failed || []).map((f: any) => f.error)[0]], [0, 0, "no studio messages in en yet (market mnl)"]);
check("... and Madrid's row was never claimed", writes().filter((c) => c.url.includes("whatsapp_requests?id=eq.900")).length, 0);
out = await post({ request_id: 900 });
check("Manila on, 03:00 Madrid: a Madrid request_id gets Madrid's deferred answer, word for word", [out, writes().length], [{ ok: true, deferred: true, madrid_hour: 3 }, 0]);
setWorld(true, false, [req(900, "mad", { created_at: ago(0.1) }), req(901, "mnl", { created_at: ago(0.1) })]);
out = await post({ sweep: true });
check("Manila off at the same moment: Madrid's answer, word for word", out, { ok: true, deferred: true, madrid_hour: 3 });
at("2026-12-01T14:00:00Z"); // 22:00 Manila, 15:00 Madrid
setWorld(true, true, [req(901, "mnl", { created_at: ago(0.1) })]);
out = await post({ request_id: 901 });
check("Manila on, 22:00 Manila: its request waits, answered as a deferred call (wa-bot reads out.deferred)", [out, writes().length], [{ ok: true, deferred: true, madrid_hour: 15, market: "mnl", market_hour: 22 }, 0]);
out = await post({ studio_note: { request_id: 901, phone: "639170000001", text: "Hi", short: "hi" } });
check("Manila on, 22:00 Manila: a studio note says Manila's hours", out, { ok: false, how: "hours", why: "outside 9:00-21:00 Manila" });

console.log = quiet;
console.log(`${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log("FAIL " + f);
if (fails.length) Deno.exit(1);
