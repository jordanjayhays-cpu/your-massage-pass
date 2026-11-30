// _shared/market.ts: one city's clock, phone shape and sending hours.
//
// Phase 1 of Massage Club Manila (Jordan, 30 Nov): Madrid and Manila live in
// the same database, so every function that reads a time, a phone number or
// a sending window has to know which city a row belongs to. public.markets
// holds one row per city ('mad', 'mnl'); whatsapp_requests.market and
// partners.market say which one a row is in ('mad' by default).
//
// Madrid must behave exactly as before. MADRID below is today's values,
// written out once: Europe/Madrid, studios written to 09:00-21:00 Madrid, +34
// numbers, Spanish to studios. It is what loadMarket('mad') returns when the
// markets table is missing (the migration not applied yet) or cannot be read,
// so Madrid never depends on the new table to keep working. Any other city
// with no readable row is unknown, and an unknown city is never written to.
//
// Only Web APIs (fetch, Intl): the file is imported by URL from the same
// commit as the function that imports it.

export type Market = {
  code: string;          // 'mad' | 'mnl'
  name: string;          // "Madrid": what Jordan's notes and the logs say
  tz: string;            // IANA zone of the city's clock
  currency: string;      // ISO 4217
  countryCode: string;   // dialling code, digits only ("34", "63")
  studioLang: string;    // the language studios are written to in
  customerLang: string;  // the customers' usual language
  sendOpenH: number;     // studios are written to from this hour...
  sendCloseH: number;    // ...until this one, city time (21 = up to 20:59)
  enabled: boolean;      // false: nothing in this city is touched
  fromTable: boolean;    // false: the built-in constant, not a markets row
  raw: Record<string, unknown>; // the whole row, for columns read elsewhere
};

// Today's Madrid, exactly as dispatch-studios had it hard-coded until v52
// (OPEN_HOUR 9, CLOSE_HOUR 21, Europe/Madrid, toWa's +34).
export const MADRID: Market = Object.freeze({
  code: "mad", name: "Madrid", tz: "Europe/Madrid", currency: "EUR", countryCode: "34",
  studioLang: "es", customerLang: "en", sendOpenH: 9, sendCloseH: 21, enabled: true, fromTable: false, raw: {},
}) as Market;

const NAMES: Record<string, string> = { mad: "Madrid", mnl: "Manila" };
// The dialling code of a known city, for a row that does not carry one.
const DIAL: Record<string, string> = { mad: "34", mnl: "63" };

// A market code as stored: lower case, 'mad' when blank (every row written
// before the migration is Madrid's).
export const marketCode = (v: unknown): string => String(v ?? "").trim().toLowerCase() || "mad";

const validTz = (tz: string): boolean => {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return !!tz; } catch { return false; }
};
// An hour from a number (9), "09", "09:00" or "09:00:00". null when unreadable.
function hourOf(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isInteger(v) && v >= 0 && v <= 24 ? v : null;
  const m = String(v).trim().match(/^(\d{1,2})(?::\d{2}(?::\d{2})?)?$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  return h >= 0 && h <= 24 ? h : null;
}
const first = (row: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) if (row[k] !== null && row[k] !== undefined && row[k] !== "") return row[k];
  return undefined;
};

// One markets row as a Market. A row Madrid cannot run on (no readable time
// zone) gives way to MADRID; any other city's broken row is disabled.
export function marketFromRow(row0: unknown): Market | null {
  if (!row0 || typeof row0 !== "object") return null;
  const row = row0 as Record<string, unknown>;
  const code = String(row.code ?? "").trim().toLowerCase();
  if (!code) return null;
  const base = code === "mad" ? MADRID : null;
  const tz = String(first(row, ["tz", "timezone", "time_zone"]) ?? base?.tz ?? "").trim();
  if (!validTz(tz)) {
    console.log(`[market] ${code}: no usable time zone (${tz || "none"})${base ? ", using the built-in Madrid values" : ", city disabled"}`);
    return base ? { ...MADRID, raw: row } : { ...MADRID, code, name: NAMES[code] || code, tz: "UTC", enabled: false, fromTable: true, raw: row };
  }
  // TODO(jordan): Manila's studio sending hours are not decided yet. Until he
  // says otherwise a city with no hours on its row is written to 09:00-21:00
  // its own time, the same window Madrid has.
  const open = hourOf(first(row, ["send_open_h", "send_from_h", "send_start_h", "send_hour_from", "send_from"])) ?? base?.sendOpenH ?? 9;
  const close = hourOf(first(row, ["send_close_h", "send_to_h", "send_end_h", "send_hour_to", "send_to"])) ?? base?.sendCloseH ?? 21;
  const cc = String(first(row, ["country_code", "dial_code", "phone_cc"]) ?? base?.countryCode ?? DIAL[code] ?? "").replace(/[^0-9]/g, "");
  // TODO(jordan): markets.mnl.enabled stays false until he turns Manila on. A
  // row that does not say is off, except Madrid's, which has always been on.
  const en = row.enabled;
  const enabled = en === true || en === "true" ? true : en === false || en === "false" ? false : code === "mad";
  return {
    code,
    // The known cities keep their short name whatever the row says, so
    // Madrid's notes read "outside 9:00-21:00 Madrid" word for word.
    name: NAMES[code] || String(row.name ?? "").trim() || code,
    tz,
    currency: String(first(row, ["currency"]) ?? base?.currency ?? "").trim().toUpperCase(),
    countryCode: cc,
    studioLang: String(first(row, ["studio_lang", "studio_language"]) ?? base?.studioLang ?? "en").trim().toLowerCase(),
    customerLang: String(first(row, ["customer_lang", "customer_language"]) ?? base?.customerLang ?? "en").trim().toLowerCase(),
    sendOpenH: open,
    sendCloseH: close,
    enabled,
    fromTable: true,
    raw: row,
  };
}

export type MarketSet = {
  byCode: Map<string, Market>;
  // true: public.markets was read. false: the built-in Madrid only, because
  // the table is missing (error "missing") or could not be read this time.
  fromTable: boolean;
  error?: string;
};

// Read once per invocation: the caller calls resetMarketCache() when a new
// request comes in, and every loadMarket after that shares one read.
let pending: Promise<MarketSet> | null = null;
export function resetMarketCache() { pending = null; }

const DEFAULT_URL = "https://jglftdstrowwckwqmpue.supabase.co";
const env = (k: string): string => {
  try { return (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env?.get?.(k) || ""; } catch { return ""; }
};

async function readMarkets(url: string, key: string): Promise<MarketSet> {
  const byCode = new Map<string, Market>([["mad", MADRID]]);
  try {
    const res = await fetch(`${url}/rest/v1/markets?select=*&order=code.asc&limit=50`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const txt = await res.text();
    let body: unknown = null;
    try { body = JSON.parse(txt); } catch { /* not JSON */ }
    if (res.ok && Array.isArray(body)) {
      for (const row of body) {
        const m = marketFromRow(row);
        if (m) byCode.set(m.code, m);
      }
      return { byCode, fromTable: true };
    }
    const missing = res.status === 404 || /PGRST205|42P01|does not exist|Could not find the table/i.test(txt);
    if (!missing) console.log(`[market] markets could not be read (${res.status}), Madrid runs on its built-in values: ${txt.slice(0, 160)}`);
    return { byCode, fromTable: false, error: missing ? "missing" : `read failed (${res.status})` };
  } catch (e) {
    console.log(`[market] markets could not be read, Madrid runs on its built-in values: ${String(e).slice(0, 160)}`);
    return { byCode, fromTable: false, error: `read failed (${String(e).slice(0, 80)})` };
  }
}

// Every market, read with the service key. Never throws.
export function loadMarkets(opts: { url?: string; key?: string } = {}): Promise<MarketSet> {
  if (!pending) pending = readMarkets(opts.url || env("SUPABASE_URL") || DEFAULT_URL, opts.key ?? env("SUPABASE_SERVICE_ROLE_KEY"));
  return pending;
}
// One market: its row, MADRID for 'mad' when the table has no usable row, or
// null for any other city we cannot read (treat as disabled).
export async function loadMarket(code: unknown, opts: { url?: string; key?: string } = {}): Promise<Market | null> {
  const c = marketCode(code);
  const set = await loadMarkets(opts);
  return set.byCode.get(c) ?? (c === "mad" ? MADRID : null);
}

// ---- clocks ----------------------------------------------------------------
// A city's wall clock at a moment (now by default). ymd is its calendar date,
// today that date as a UTC midnight (the form dispatch-studios compares
// request days in), weekday 0 = Sunday, minutes since its midnight.
export type CityClock = { ymd: string; year: number; month: number; day: number; hour: number; minute: number; minutes: number; weekday: number; today: Date };
const FMT = new Map<string, Intl.DateTimeFormat>();
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function fmtFor(tz: string): Intl.DateTimeFormat {
  let f = FMT.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    FMT.set(tz, f);
  }
  return f;
}
export function cityClock(tz: string, at: Date | number = new Date()): CityClock {
  const parts = fmtFor(tz).formatToParts(typeof at === "number" ? new Date(at) : at);
  const g = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const year = parseInt(g("year"), 10), month = parseInt(g("month"), 10), day = parseInt(g("day"), 10);
  // % 24: an engine that prints midnight as "24" still reads 0.
  const hour = (parseInt(g("hour"), 10) || 0) % 24;
  const minute = parseInt(g("minute"), 10) || 0;
  return {
    ymd: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    year, month, day, hour, minute, minutes: hour * 60 + minute,
    weekday: WEEKDAYS.indexOf(g("weekday").slice(0, 3).toLowerCase()),
    today: new Date(Date.UTC(year, month - 1, day)),
  };
}
// The city's calendar date as a UTC midnight.
export const cityToday = (tz: string, at: Date | number = new Date()): Date => cityClock(tz, at).today;

// May a studio in this city be written to now? Its own clock, its own hours.
export function withinSendingHours(m: Market, at: Date | number = new Date()): boolean {
  const h = cityClock(m.tz, at).hour;
  return m.sendOpenH <= m.sendCloseH ? h >= m.sendOpenH && h < m.sendCloseH : h >= m.sendOpenH || h < m.sendCloseH;
}
// "9:00-21:00 Madrid", as dispatch-studios has always written it.
export const sendingHoursText = (m: Market): string => `${m.sendOpenH}:00-${m.sendCloseH}:00 ${m.name}`;

// ---- phones ----------------------------------------------------------------
// A number as WhatsApp's API takes it (digits with the country code), from
// whatever a studio or customer typed. cc is the city's dialling code.
//  - "34" (Madrid) is dispatch-studios' toWa, unchanged: a 9 digit number
//    starting 6, 7, 8 or 9 gets 34 in front, anything else is its digits.
//  - "63" (Manila): "0917 123 4567" and "917 123 4567" are mobiles (+63 917
//    123 4567); "02 8123 4567" is a landline with its trunk 0 (+63 2 8123
//    4567); 63 followed by 9 or 10 digits is already whole.
//  - Any city: "+..." or "00..." is already international.
export function normalisePhone(raw: unknown, cc: unknown): string {
  const code = String(cc ?? "").replace(/[^0-9]/g, "");
  const s = String(raw ?? "").trim();
  let d = s.replace(/[^0-9]/g, "");
  if (code === "34" || !code) {
    if (d.length === 9 && /^[6789]/.test(d)) d = "34" + d;
    return d;
  }
  if (!d) return "";
  if (s.startsWith("+")) return d;
  if (d.startsWith("00")) return d.slice(2);
  if (code === "63") {
    if (d.length === 11 && d.startsWith("09")) return "63" + d.slice(1);
    if (d.length === 10 && d.startsWith("9")) return "63" + d;
    if (d.startsWith("63") && (d.length === 11 || d.length === 12)) return d;
    if (d.startsWith("0") && (d.length === 9 || d.length === 10)) return "63" + d.slice(1);
    return d;
  }
  if (d.startsWith("0")) return code + d.slice(1);
  return d;
}
