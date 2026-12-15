// consent (20 Nov 2026, the consent rule in CLAUDE.md): saves a customer's
// answer to "Can Massage Club send you offers and reminders to book again, by
// email and WhatsApp?" and every opt-out from the one-tap unsubscribe page.
//
// Why: on 19 Nov a customer booked through the homepage form and was never
// asked. The website's only opt-in card saved into a table that did not exist
// and said "Done" anyway, so nothing was ever recorded and nobody knew. Spanish
// law (LSSI art. 21) allows a promotional email or WhatsApp only after an
// express yes, and GDPR art. 7.1 says we must be able to prove that yes: who,
// when, and the exact words they were shown. So every answer is one row in
// public.marketing_optins (supabase/migrations/20261120_marketing_consent.sql),
// and a row that cannot be written is never silent: the page gets a 500 and
// Jordan gets an email.
//
// Like dispatch-studios, the repo copy holds no secrets. The deployed function
// is a short loader that pins one commit of this file and calls start(cfg):
//
//   import { start } from "https://raw.githubusercontent.com/jordanjayhays-cpu/your-massage-pass/<commit>/supabase/functions/consent/index.ts";
//   start({ resendKey: "<Resend key>" });
//
// Secrets (Edge Functions, Secrets): MC_SIGN_KEY (the same one wa-bot and
// letters read) signs and seals the unsubscribe links, and MUST be set before
// this goes live (without it every unsubscribe answers 500 and emails Jordan).
// MC_IP_HASH_KEY, if set, keys the IP hash and should never be rotated (so a
// disputed answer can still be matched years later); without it the hash is
// keyed from MC_SIGN_KEY. SUPABASE_SERVICE_ROLE_KEY is the platform's.
// Deployed with verify_jwt = false (supabase/config.toml): the homepage form
// and the unsubscribe page have no login.
//
// API (JSON in, JSON out; CORS for book.massageclub.io and the Vercel site):
//   POST { choice: "yes"|"no", source, wording, lang, email?, phone?, token?,
//          booking_ref?, request_id? }
//     From a browser on one of those two sites only (Origin required).
//     wording must be the approved notice, word for word, in English or
//     Spanish (APPROVED_WORDING); its language is the one saved.
//     The answer is tied to the person on the server, never on the browser's
//     word alone (GDPR art. 7.1; EDPB 05/2020 paras 104-108):
//       token (review_page)        a bookings.action_token: email, phone and
//                                  booking_ref are read from that booking.
//       go_page, studio_request    the whatsapp_requests row (request_id, or
//                                  else one made in the last 6 hours) must
//                                  carry the email or phone sent; only the
//                                  addresses that match are saved.
//       studio_booking, payment    the same against the bookings row
//                                  (booking_ref, or one made in the last 6h).
//       profile                    the signed-in session (Authorization:
//                                  Bearer <access token>): the account's own
//                                  email and id are saved, never the body's.
//       quiz                       saved as given, but status.ts canMarket()
//                                  does not count it until a confirmation
//                                  click exists (double opt-in, not built).
//     At most 30 answers per hour from one IP. -> 200 { ok: true }.
//   POST { action: "withdraw", u, s }
//     u = the opaque token unsubscribeUrl() puts in the link (the address
//     sealed with AES-GCM, letters only), s = the first 32 hex characters of
//     HMAC-SHA256(MC_SIGN_KEY, u). A plain lowercased email or digits-only
//     phone is still accepted as u (signed in that normalised form), for a
//     sender that cannot call unsubscribeUrl, but no link we build carries one:
//     an address in a URL ends up in logs, browser history and the page's
//     analytics. Writes a withdraw row for that address AND for every email
//     or phone seen with it (marketing_optins, whatsapp_requests, bookings),
//     because the page promises "by email or WhatsApp". -> 200 { ok: true }.
//     POST only: a GET would let a mail scanner that opens links unsubscribe
//     people who never clicked.
//   POST { action: "stop", u, lang?, wording? }
//     The /unsubscribe page with no link: the person types the email or
//     phone we write to (GDPR art. 7.3; EDPB 05/2020 para 114: withdrawing
//     must be possible where the yes was given). From the site's pages only
//     (Origin), at most 30 an hour from one IP. A forged one can only stop
//     messages, never start them. Same rows as a withdraw.
//   POST { choice, source: "permission_email", wording, lang, p }
//     The one permission email (CLAUDE.md, the Kelly rule's one exception,
//     Jordan, 1 Dec 2026), from book.massageclub.io/offers-permission. p is
//     the sealed token the email's two links carry (AES-GCM, its own key
//     derivation, letters only): it says whose email and which of the four
//     requests, so the browser names nobody. wording must be
//     PERMISSION_WORDING. Saved with channel 'email' (the question is about
//     email only). A yes needs a link at most PERMISSION_YES_DAYS old; a no
//     is always taken. A preview link (sent only to Jordan) checks everything
//     and saves nothing. Jordan is emailed each real answer.
//   POST { action: "permission_send", request_id, mode }  header x-cron-key
//     Builds the permission email for one of the four requests (in the
//     language PERMISSION_LANG gives it; a lang that disagrees is refused)
//     and, by mode:
//     "dry_run" (default) returns it with the token masked, sends nothing;
//     "preview" sends it to jordan@massageclub.io with a preview link;
//     "send" sends it to the customer, 09:00-21:00 Madrid only, after
//     claiming the request in permission_email_sends (the never-twice guard:
//     a second send for the same request is refused by the primary key).
//     Refused for a test contact, a malformed or ambiguous email, anyone who
//     already said no or stop on any address, or already said yes. The key is
//     app_secrets CRON_KEY (or start({ cronKey })), so the SQL editor can call
//     it through pg_net without anyone seeing the key (SEND_PLAN).
//   Errors: 400 bad input, 403 bad origin, signature or no matching request,
//   404 unknown token, 405 wrong method, 410 a permission yes link too old,
//   429 too many answers, 500 { ok: false } when the row could not be written
//   (and Jordan is emailed, except for test contacts).
//
// Other functions build every promotional email with promoParts() below (the
// "Publicidad" label, the one-tap link and support@massageclub.io), and ask
// status.ts canMarket() before sending.
//
// A withdrawal that arrives by email at support@massageclub.io is recorded by
// hand, in the Supabase SQL editor (one line, the sender's own words):
//   insert into public.marketing_optins (email, source, action, wording, wording_lang)
//   values ('<their address, lowercased>', 'unsubscribe', 'withdraw', '<what they wrote>', 'en');
// and the same again with phone instead of email for their phone, if known.

const SUPABASE_URL = "https://jglftdstrowwckwqmpue.supabase.co";
const FROM_EMAIL = "Massage Club <support@massageclub.io>";
const FOUNDER_TO = ["jordan@massageclub.io"];
const UNSUB_PAGE = "https://book.massageclub.io/unsubscribe";
let RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
let SIGN_KEY = Deno.env.get("MC_SIGN_KEY") || "";
let IP_KEY = Deno.env.get("MC_IP_HASH_KEY") || "";
let CRON_KEY = "";
const svc = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
let nowMs = () => Date.now();
const H = () => ({ apikey: svc(), Authorization: `Bearer ${svc()}`, "Content-Type": "application/json" });

export const ALLOWED_ORIGINS = ["https://book.massageclub.io", "https://your-massage-pass-o5fo.vercel.app"];
// Where a website answer can come from (marketing_optins_source_chk). 'bot'
// is written by wa-bot itself (the WhatsApp sender is the proof), never
// through here, and 'unsubscribe' only by the withdraw path below.
// 'permission_email' needs migration 20261202_permission_email.sql.
export const CHOICE_SOURCES = ["go_page", "studio_booking", "studio_request", "payment", "review_page", "profile", "quiz", "permission_email"];
const REQUEST_SOURCES = ["go_page", "studio_request"];
const BOOKING_SOURCES = ["studio_booking", "payment"];
export const CHANNEL = "email+whatsapp";
// The notice every booking path shows (fixed 19 Nov; wa-bot/consent.ts and the
// website's CONSENT_COPY and public/go.html carry the same words). Anything
// else is refused: the row must hold the words the person really saw.
export const APPROVED_WORDING: Record<"en" | "es", string> = {
  en: "Can Massage Club send you offers and reminders to book again, by email and WhatsApp? You can stop any time with one tap, or by writing to support@massageclub.io.",
  es: "¿Puede Massage Club enviarte ofertas y recordatorios para volver a reservar, por email y WhatsApp? Puedes darte de baja cuando quieras con un toque o escribiendo a support@massageclub.io.",
};
export function approvedLang(wording: string): "en" | "es" | null {
  const w = wording.trim();
  return w === APPROVED_WORDING.en ? "en" : w === APPROVED_WORDING.es ? "es" : null;
}
// What the unsubscribe page shows when it does not send its own words.
export const UNSUB_WORDING: Record<string, string> = {
  en: "Unsubscribe: no more offers or reminders from Massage Club, by email or WhatsApp. Messages about your bookings still come.",
  es: "Darse de baja: ya no recibirás ofertas ni recordatorios de Massage Club, ni por email ni por WhatsApp. Los mensajes sobre tus reservas seguirán llegando.",
};
const RATE_MAX = 30;                 // answers per IP per hour
const LINK_RECENT_MS = 6 * 3600e3;   // a request or booking made this recently can be matched without its id
const LINK_BY_ID_MS = 7 * 86400e3;   // and one named by id must be this recent
const MAX_LINKED = 10;

// ---------------------------------------------------------------------------
// Test contacts (CLAUDE.md): Jordan's own addresses and numbers, the friend
// testers and the fake domains. Their answers are written like anyone's (so
// Jordan can test the whole path), but a failure never emails him about them,
// and status.ts canMarket() never lets a promotion reach them.
// ---------------------------------------------------------------------------
const TEST_EMAILS = ["jordan.hays@student.ie.edu", "jordanjayhays@gmail.com", "jordan@massageclub.io", "support@massageclub.io", "jordan@niahconnect.com", "cata.waack@gmail.com", "elon_yilong@student.ie.edu"];
const TEST_DOMAINS = ["testing.com", "example.com", "test.com", "placeholder.local"];
const TEST_PHONES = ["15622355063", "17867276503", "34612474827", "34635569364", "34662680781"];
export function isTestContact(o: { email?: string | null; phone?: string | null; name?: string | null }): boolean {
  const e = String(o.email || "").trim().toLowerCase();
  if (e) {
    if (TEST_EMAILS.includes(e)) return true;
    const dom = e.split("@")[1] || "";
    if (TEST_DOMAINS.some((d) => dom === d || dom.endsWith("." + d))) return true;
    if (/\+(mctest|uitest)[^@]*@/.test(e)) return true;
  }
  const p = digits(o.phone);
  if (p) {
    if (TEST_PHONES.includes(p)) return true;
    if (p.startsWith("86") && p.endsWith("997")) return true;   // Yi
    if (/^34600000\d{3}$/.test(p)) return true;                 // the bot's fake canary numbers
  }
  if (/\b(test|prueba)\b/i.test(String(o.name || ""))) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
function digits(x: unknown): string { return String(x ?? "").replace(/[^0-9]/g, ""); }
export function normEmail(x: unknown): string | null {
  const e = String(x ?? "").trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}
export function normPhone(x: unknown): string | null {
  const d = digits(x);
  return d.length >= 6 && d.length <= 15 ? d : null;
}
// An address in the one form it is signed and stored in: an email lowercased,
// a phone digits only (country code included).
export function normContact(u: unknown): string | null {
  const s = String(u ?? "").trim();
  if (!s) return null;
  return s.includes("@") ? normEmail(s) : normPhone(s);
}
// The same phone typed with or without its country code.
export function samePhone(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.length >= 9 && l.endsWith(s);
}

// ---------------------------------------------------------------------------
// Signatures and the sealed unsubscribe token. HMAC-SHA256 keyed with
// MC_SIGN_KEY itself, first 16 bytes in hex. (wa-bot's other links key their
// HMAC with "<MC_SIGN_KEY>:<kind>", so no link of theirs can be made from one
// of these.) The token is "z" + the AES-GCM sealed address written with the
// letters a-p only: no "@", no digits, so neither the address nor a phone
// number can be read from the URL, and the page's own masking shows nothing.
// ---------------------------------------------------------------------------
async function hmacHex(key: string, value: string, bytes: number): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(value)));
  return [...mac.slice(0, bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function signContact(u: string, key: string = SIGN_KEY): Promise<string> {
  const n = normContact(u);
  if (!n) throw new Error("not an email or phone");
  if (!key) throw new Error("MC_SIGN_KEY is not set");
  return await hmacHex(key, n, 16);
}
export async function signToken(t: string, key: string = SIGN_KEY): Promise<string> {
  if (!key) throw new Error("MC_SIGN_KEY is not set");
  return await hmacHex(key, t, 16);
}
const PEX = "abcdefghijklmnop";
export const TOKEN_RE = /^z(?:[a-p]{2}){30,600}$/;
function toPex(b: Uint8Array): string { let s = ""; for (const x of b) s += PEX[x >> 4] + PEX[x & 15]; return s; }
function fromPex(s: string): Uint8Array {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = PEX.indexOf(s[2 * i]) * 16 + PEX.indexOf(s[2 * i + 1]);
  return out;
}
// One AES key per kind of token, derived from MC_SIGN_KEY with its own label,
// so a token of one kind never opens as another.
async function sealKeyFor(label: string, key: string) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(label + key));
  return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
const sealKey = (key: string) => sealKeyFor("mc-unsubscribe-seal:", key);
export async function sealContact(u: string, key: string = SIGN_KEY): Promise<string> {
  const n = normContact(u);
  if (!n) throw new Error("not an email or phone");
  if (!key) throw new Error("MC_SIGN_KEY is not set");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(key), new TextEncoder().encode(n)));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv, 0); all.set(ct, iv.length);
  return "z" + toPex(all);
}
export async function openContact(t: string, key: string = SIGN_KEY): Promise<string | null> {
  if (!TOKEN_RE.test(t) || !key) return null;
  const all = fromPex(t.slice(1));
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await sealKey(key), all.slice(12));
    return normContact(new TextDecoder().decode(pt));
  } catch { return null; }
}
// The link every promotional email carries (CLAUDE.md, the consent rule). It
// throws without MC_SIGN_KEY: a promotion without a working unsubscribe link
// must not go out at all. The sealed token travels in the fragment (never
// sent to the server, the host's logs or the analytics tag) and, until the
// /unsubscribe page on the website branch reads the fragment, in the query as
// well, so the link works with either page. Drop the query copy once the page
// reads "#u=...&s=...". Either way only the sealed token is in it, never the
// address.
export async function unsubscribeUrl(u: string, key: string = SIGN_KEY): Promise<string> {
  const n = normContact(u);
  if (!n) throw new Error("unsubscribeUrl: not an email or phone");
  if (!key) throw new Error("unsubscribeUrl: MC_SIGN_KEY is not set");
  const t = await sealContact(n, key);
  const q = `u=${t}&s=${await signToken(t, key)}`;
  return `${UNSUB_PAGE}?${q}#${q}`;
}
// Every promotional email is built through this. LSSI art. 20.1: it says it
// is advertising at the start ("Publicidad"); art. 22.1: it carries a simple,
// free way to stop (the one-tap link and the support address). Throws when
// the link cannot be made. The words need Jordan's yes before the first send.
export const PROMO_FOOTER: Record<"en" | "es", (link: string) => string> = {
  en: (link) => `You get this email because you said yes to offers from Massage Club. Stop them with one tap: ${link} or write to support@massageclub.io.`,
  // "You receive this email because you agreed to receive offers from
  // Massage Club. Unsubscribe with one tap: <link> or write to ..."
  es: (link) => `Recibes este email porque aceptaste recibir ofertas de Massage Club. Date de baja con un toque: ${link} o escribe a support@massageclub.io.`,
};
export async function promoParts(addr: string, lang: string, subject: string, text: string, key: string = SIGN_KEY): Promise<{ subject: string; text: string; unsubscribe: string }> {
  const link = await unsubscribeUrl(addr, key);
  const L = lang === "es" ? "es" : "en";
  return { subject: `Publicidad: ${subject}`, text: `${text}\n\n${PROMO_FOOTER[L](link)}`, unsubscribe: link };
}
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------------------------------------------------------------------------
// The permission email (CLAUDE.md, the Kelly rule's one exception, Jordan,
// 1 Dec 2026 pop-up "Change the rule: one permission email"). The four
// customers who had a massage before the rule may each get ONE plain email
// asking whether they want offers by email: no offer, price or promotion in
// it, two equal buttons, never sent twice, silence stays "not answered", and
// Jordan approves the final text before it goes. Their answer is saved like
// every other answer (source permission_email, channel email).
//
// The email's two buttons open book.massageclub.io/offers-permission with a
// sealed token in the fragment (never sent to a server, a log or a tag). A
// tap in the email only pre-highlights that answer on the page; nothing is
// saved until the person taps Save there. Why not one click: mail scanners
// (Outlook Safe Links, corporate gateways) open every link in an email, some
// run its scripts, and a yes recorded by a scanner is a consent nobody gave,
// the one record this table must never hold (GDPR art. 7.1).
// ---------------------------------------------------------------------------
// request id -> the bookings.id that also holds the customer's email (the
// request #67 row carries none; booking 76 does), or null. Nobody else ever
// gets this email: migration 20261202 enforces the same four in the database.
export const PERMISSION_REQUESTS: Record<number, number | null> = { 50: null, 67: 76, 110: null, 126: 78 };
export const PERMISSION_SOURCE = "permission_email";
export const PERMISSION_CHANNEL = "email";
export const PERMISSION_PAGE = "https://book.massageclub.io/offers-permission";
export const PRIVACY_PAGE = "https://book.massageclub.io/privacy";
export const PERMISSION_YES_DAYS = 90;   // a yes needs a link at most this old; a no is always taken
// The language each email goes in (Jordan, 4 Dec 2026 pop-up): request #67
// was made in Spanish and gets the Spanish email; the other three get
// English. Fixed here so nobody has to remember it at send time.
export const PERMISSION_LANG: Record<number, "en" | "es"> = { 50: "en", 67: "es", 110: "en", 126: "en" };
// The notice the page shows next to the two buttons, saved word for word
// with the answer. Changing it needs the page's copy (PERMISSION_COPY in
// src/lib/marketingOptIn.ts) to change with it, and Jordan's yes.
export const PERMISSION_WORDING: Record<"en" | "es", string> = {
  en: "Would you like Massage Club to email you occasional offers: deals that studios give Massage Club customers, and new studios you can book? You can stop any time with the unsubscribe link in any offer email, or by writing to support@massageclub.io.",
  // EN: "Would you like Massage Club to send you offers by email now and then:
  // discounts that studios offer Massage Club customers, and new studios where
  // you can book? You can unsubscribe any time with the link in any offer
  // email, or by writing to support@massageclub.io."
  es: "¿Quieres que Massage Club te envíe ofertas por email de vez en cuando: descuentos que los centros ofrecen a los clientes de Massage Club y nuevos centros donde reservar? Puedes darte de baja cuando quieras con el enlace de cualquier email de ofertas o escribiendo a support@massageclub.io.",
};
export function permissionLang(wording: string): "en" | "es" | null {
  const w = wording.trim();
  return w === PERMISSION_WORDING.en ? "en" : w === PERMISSION_WORDING.es ? "es" : null;
}
export const PERM_TOKEN_RE = /^y(?:[a-p]{2}){40,600}$/;
export type PermClaim = { e: string; r: number; b: string | null; t: number; pv?: 1 };

// An email we may write to: normalised, and no stray dot (an address saved
// with a trailing dot is fixed in the row first, never guessed here).
export function sendableEmail(raw: unknown): string | null {
  const e = normEmail(raw);
  if (!e) return null;
  const dom = e.split("@")[1] || "";
  if (e.includes("..") || dom.startsWith(".") || dom.endsWith(".") || !/\.[a-z]{2,}$/.test(dom)) return null;
  return e;
}

async function sealJson(label: string, prefix: string, obj: unknown, key: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKeyFor(label, key), new TextEncoder().encode(JSON.stringify(obj))));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv, 0); all.set(ct, iv.length);
  return prefix + toPex(all);
}
const PERM_LABEL = "mc-permission-seal:";
export async function sealPermission(c: { email: string; requestId: number; bookingRef?: string | null; preview?: boolean }, key: string = SIGN_KEY): Promise<string> {
  const e = sendableEmail(c.email);
  if (!e) throw new Error("sealPermission: not a sendable email");
  if (!Object.hasOwn(PERMISSION_REQUESTS, String(c.requestId))) throw new Error("sealPermission: not one of the four requests");
  if (!key) throw new Error("sealPermission: MC_SIGN_KEY is not set");
  const claim: PermClaim = { e, r: Number(c.requestId), b: c.bookingRef ? String(c.bookingRef) : null, t: Math.floor(nowMs() / 1000) };
  if (c.preview) claim.pv = 1;
  return await sealJson(PERM_LABEL, "y", claim, key);
}
export async function openPermission(t: string, key: string = SIGN_KEY): Promise<PermClaim | null> {
  if (!PERM_TOKEN_RE.test(t) || !key) return null;
  const all = fromPex(t.slice(1));
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await sealKeyFor(PERM_LABEL, key), all.slice(12));
    const j = JSON.parse(new TextDecoder().decode(pt)) as Record<string, unknown>;
    const e = sendableEmail(j.e);
    const r = Number(j.r);
    const ts = Number(j.t);
    if (!e || !Object.hasOwn(PERMISSION_REQUESTS, String(r)) || !Number.isSafeInteger(ts) || ts <= 0) return null;
    if (j.b !== null && j.b !== undefined && (typeof j.b !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(j.b))) return null;
    return { e, r, b: (j.b as string | null | undefined) ?? null, t: ts, ...(j.pv === 1 ? { pv: 1 as const } : {}) };
  } catch { return null; }
}
// The two links of the email: one token, two answers. Only the fragment
// carries it, so it never reaches a server log or an analytics tag.
export function permissionLinks(token: string, lang: "en" | "es"): { yes: string; no: string } {
  const f = (c: string) => `${PERMISSION_PAGE}#p=${token}&c=${c}&lang=${lang}`;
  return { yes: f("yes"), no: f("no") };
}

const MONTHS: Record<"en" | "es", string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
};
// "2026-09-10" or a timestamp -> the month index in Madrid, or null.
export function madridMonth(v: unknown): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T12:00:00Z") : new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const m = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", month: "numeric" }).format(d));
  return m >= 1 && m <= 12 ? m - 1 : null;
}
// "The Nook - Zurbarán (Chamberí)" -> "The Nook": the brand a customer knows,
// and no spaced hyphen in the copy.
export function studioLabel(v: unknown): string {
  return String(v ?? "").split(/\s+[-\u2013\u2014]\s+/)[0].replace(/\s+/g, " ").trim();
}
export function firstName(v: unknown): string {
  const w = String(v ?? "").trim().split(/\s+/)[0] || "";
  return /^[\p{L}'’.-]{1,40}$/u.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : "";
}
const escH = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The email itself (the same for all four; only the name, studio and month
// differ, and #67 goes in Spanish). Jordan approves the final text before the
// first send. Design "3. Postcard" (Jordan, 4 Dec 2026 pop-up): a postcard
// with a To and From side, a Massage Club stamp, two equal stamp-edged
// buttons. The English is the text Jordan was shown on 1 Dec, word for word.
// The Spanish says "tú", as the bot's Spanish customer copy does.
export const PERMISSION_EMAIL_COPY = {
  en: {
    subject: "One quick question from Massage Club",
    // The inbox snippet, hidden at the top of the HTML part.
    preheader: "Would you like occasional offers by email? Just answer yes or no.",
    to: "To",
    from: "From",
    fromLine: "Massage Club, Madrid",
    // The postmark reads ONE QUESTION.
    stamp: "stamp.png",
    stampAlt: "A Massage Club stamp from Madrid",
    hi: (n: string) => (n ? `Hi ${n},` : "Hi,"),
    // "You booked ... through us", not "your massage at": true for all four
    // even where the studio confirmed without a word from the customer (#110).
    who: (studio: string, month: string) => `This is Massage Club, the Madrid massage booking service. You booked a massage at ${studio} through us in ${month}.`,
    question: "Would you like us to email you occasional offers?",
    detail: "These would be deals that studios give Massage Club customers, and new studios you can book.",
    yes: "Yes, send me offers",
    no: "No thanks",
    // Not "we will not ask again": the Kelly rule asks at every booking, so a
    // customer who books again is asked again there. Only this email never repeats.
    nothing: "If you say no, or just ignore this email, nothing changes and we will not email you about this again.",
    stop: "If you say yes, you can stop any time: every offer email has an unsubscribe link, or you can write to support@massageclub.io.",
    privacy: "How we use your details",
    thanks: "Thanks,",
    footer: "Kinsol LLC, trading as Massage Club, 1500 N Grant St, Ste N, Denver, CO 80203, United States",
  },
  es: {
    // EN: "One quick question from Massage Club"
    subject: "Una pregunta rápida de Massage Club",
    // EN: "Would you like to get offers by email now and then? You only have to answer yes or no."
    preheader: "¿Quieres recibir ofertas por email de vez en cuando? Solo tienes que responder sí o no.",
    to: "Para",
    from: "De",
    fromLine: "Massage Club, Madrid",
    // The postmark reads UNA PREGUNTA (EN: ONE QUESTION).
    stamp: "stamp-es.png",
    // EN: "Massage Club stamp, Madrid" ("un sello ... desde Madrid" read as a
    // stamp sent from Madrid; this is shown in place of the image when images are off)
    stampAlt: "Sello de Massage Club, Madrid",
    hi: (n: string) => (n ? `Hola, ${n}:` : "Hola:"),
    // EN: "We are writing from Massage Club, the Madrid massage booking service. In <month> you booked a massage at <studio> through us."
    // "desde", not "de": "te escribimos de X" can also read "we are writing to you about X".
    who: (studio: string, month: string) => `Te escribimos desde Massage Club, el servicio de reservas de masajes en Madrid. En ${month} reservaste con nosotros un masaje en ${studio}.`,
    // EN: "Would you like us to send you offers by email now and then?"
    question: "¿Quieres que te enviemos ofertas por email de vez en cuando?",
    // EN: "These would be discounts that studios offer Massage Club customers, and new studios where you can book."
    detail: "Serían descuentos que los centros ofrecen a los clientes de Massage Club y nuevos centros donde puedes reservar.",
    // EN: "Yes, I want offers" / "No, thanks" (CLAUDE.md, the Kelly rule)
    yes: "Sí, quiero ofertas",
    no: "No, gracias",
    // EN: "If you say no, or simply pay no attention to this email, nothing changes and we will not write to you about this again."
    nothing: "Si dices que no, o simplemente no haces caso a este email, no cambia nada y no te volveremos a escribir sobre esto.",
    // EN: "If you say yes, you can unsubscribe whenever you like: every offer email has a link to do it, or you can write to us at support@massageclub.io."
    stop: "Si dices que sí, puedes darte de baja cuando quieras: todos los emails de ofertas llevan un enlace para hacerlo, o puedes escribirnos a support@massageclub.io.",
    // EN: "How we use your details"
    privacy: "Cómo usamos tus datos",
    // EN: "Thanks,"
    thanks: "Gracias,",
    // EN: "Kinsol LLC, trading as Massage Club, ..., United States". "con el
    // nombre comercial" is the phrase the live Spanish privacy page uses
    // (src/pages/Privacy.tsx), so the controller is named the same way in both.
    footer: "Kinsol LLC, que opera con el nombre comercial Massage Club, 1500 N Grant St, Ste N, Denver, CO 80203, Estados Unidos",
  },
} as const;
// The postcard's images, served by the website from public/email/permission-postcard
// (so they live on book.massageclub.io, like every link in the email). The
// email reads fine with images off: every image has alt text or is decoration.
export const POSTCARD_IMG = "https://book.massageclub.io/email/permission-postcard/";
// Ties the last word to the one before it, so it never sits alone on a line,
// unless the two words together are longer than `max` letters: then they could
// not wrap, and in a mail app that drops the head styles on a 320px phone the
// 29px headline's "occasional offers?" pushed the card 13px wider than the
// screen (4 Dec review). "en cuando?" (10) stays tied.
const tie = (s: string, max = 1000) => s.replace(/(\S+) (\S+)$/, (all, a: string, b: string) => (a.length + 1 + b.length <= max ? `${a}&nbsp;${b}` : all));
export function permissionEmail(v: { firstName: string; studio: string; month: number; yesUrl: string; noUrl: string; lang?: "en" | "es" }): { subject: string; text: string; html: string } {
  const L = v.lang === "es" ? "es" : "en";
  const c = PERMISSION_EMAIL_COPY[L];
  const month = MONTHS[L][v.month];
  const who = c.who(v.studio, month);
  const text = [
    c.hi(v.firstName), "", who, "", `${c.question} ${c.detail}`, "",
    `${c.yes}: ${v.yesUrl}`, `${c.no}: ${v.noUrl}`, "",
    c.nothing, "", c.stop, "",
    `${c.privacy}: ${PRIVACY_PAGE}`, "",
    c.thanks, "Massage Club",
  ].join("\n");
  // Every value is escaped where it is inserted. The two answers are the same
  // stamp-edged button (same size, colour and weight): neither is the "main" one.
  const e = escH;
  const toName = e(v.firstName) || "&nbsp;";
  // The studio's name stays on one line ("The Nook", "Calma Madrid Spa"), when
  // it is short enough to fit a phone's line; the sentence is escaped whole.
  const studioHtml = v.studio.length <= 24 ? e(v.studio).replace(/ /g, "&nbsp;") : e(v.studio);
  const whoHtml = tie(e(c.who("\u0001", month)).replace("\u0001", () => studioHtml));
  const stopHtml = e(c.stop).split("support@massageclub.io").join('<a class="terra" href="mailto:support@massageclub.io" style="color:#A8502C;text-decoration:underline;">support@massageclub.io</a>');
  const html = `<!DOCTYPE html>
<html lang="${L}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${e(c.subject)}</title>
<!--[if mso]>
<noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
<style>td,th,a,p,span{font-family:Georgia,'Times New Roman',serif !important;}</style>
<![endif]-->
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark;}
body{margin:0;padding:0;width:100% !important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}
img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;}
a{text-decoration:none;}
a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}
u + .body a{color:inherit;text-decoration:none;}
@media only screen and (max-width:480px){
.outer{padding:16px 10px 28px 10px !important;}
.card-pad{padding:22px 20px 26px 20px !important;}
.addr{width:46% !important;}
.stampcell{width:54% !important;}
.stampcell img{width:100% !important;max-width:176px !important;height:auto !important;}
.q{font-size:25px !important;line-height:32px !important;}
.btn-col{max-width:100% !important;}
.btn-pad{padding:0 0 12px 0 !important;}
.wm img{width:170px !important;height:auto !important;}
}
</style>
<style>
@media (prefers-color-scheme:dark){
.bg-page{background-color:#14100D !important;}
.bg-card{background-color:#201A16 !important;border-color:#3A302A !important;}
.ink{color:#F2EBE3 !important;}
.ink2{color:#D3C8BC !important;}
.mute{color:#A99D91 !important;}
.terra{color:#E8A07D !important;}
.rule{border-color:#3A302A !important;}
.perf{background-color:#2A231E !important;border-color:#6E6156 !important;}
.frame{border-color:#F2EBE3 !important;}
.btn-a{color:#F2EBE3 !important;}
.wm-light{display:none !important;}
.wm-dark{display:block !important;max-height:none !important;overflow:visible !important;}
}
</style>
<style>
[data-ogsc] .ink{color:#F2EBE3 !important;}
[data-ogsc] .ink2{color:#D3C8BC !important;}
[data-ogsc] .mute{color:#A99D91 !important;}
[data-ogsc] .terra{color:#E8A07D !important;}
[data-ogsc] .btn-a{color:#F2EBE3 !important;}
[data-ogsc] .frame{border-color:#F2EBE3 !important;}
[data-ogsb] .bg-page{background-color:#14100D !important;}
[data-ogsb] .bg-card{background-color:#201A16 !important;}
[data-ogsb] .perf{background-color:#2A231E !important;}
</style>
</head>
<body class="body bg-page" style="margin:0;padding:0;background-color:#F1EAE0;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${e(c.preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" class="bg-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F1EAE0" style="background-color:#F1EAE0;">
<tr>
<td class="outer" align="center" style="padding:28px 16px 36px 16px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;">

<!-- wordmark -->
<tr>
<td class="wm" align="center" style="padding:6px 0 22px 0;">
<img class="wm-light" src="${POSTCARD_IMG}wordmark-terracotta.png" width="200" height="17" alt="Massage Club" style="display:block;width:200px;height:auto;margin:0 auto;font-family:Georgia,'Times New Roman',serif;font-size:15px;letter-spacing:3px;color:#A8502C;">
<!--[if !mso]><!--><div class="wm-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all;"><img src="${POSTCARD_IMG}wordmark-cream.png" width="200" height="17" alt="Massage Club" style="display:block;width:200px;height:auto;margin:0 auto;font-family:Georgia,'Times New Roman',serif;font-size:15px;letter-spacing:3px;color:#F3ECE4;"></div><!--<![endif]-->
</td>
</tr>

<!-- the postcard -->
<tr>
<td class="bg-card" bgcolor="#FCF7EF" style="background-color:#FCF7EF;border:1px solid #E3D8CA;border-radius:6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td style="padding:0;line-height:6px;font-size:6px;border-radius:6px 6px 0 0;"><!--[if mso]><img src="${POSTCARD_IMG}airmail.png" width="598" height="6" alt="" style="display:block;"><![endif]--><!--[if !mso]><!--><img src="${POSTCARD_IMG}airmail.png" height="6" alt="" style="display:block;width:100%;height:6px;border-radius:6px 6px 0 0;"><!--<![endif]--></td>
</tr>
<tr>
<td class="card-pad" style="padding:28px 34px 34px 34px;">

<!-- address side: to / from, and the stamp -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="addr" valign="bottom" width="52%" style="width:52%;padding:0 10px 4px 0;">
<p class="mute" style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:10px;line-height:14px;letter-spacing:2px;text-transform:uppercase;color:#6E655D;">${e(c.to)}</p>
<p class="ink rule" style="margin:2px 0 0 0;padding:0 0 7px 0;border-bottom:1px solid #DCCFBF;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:21px;line-height:26px;color:#2B2B2B;">${toName}</p>
<p class="mute" style="margin:14px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:10px;line-height:14px;letter-spacing:2px;text-transform:uppercase;color:#6E655D;">${e(c.from)}</p>
<p class="ink rule" style="margin:2px 0 0 0;padding:0 0 7px 0;border-bottom:1px solid #DCCFBF;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:17px;line-height:22px;color:#2B2B2B;">${e(c.fromLine)}</p>
</td>
<td class="stampcell" valign="top" align="right" width="48%" style="width:48%;padding:0;">
<img src="${POSTCARD_IMG}${c.stamp}" width="200" height="120" alt="${e(c.stampAlt)}" style="display:block;width:200px;max-width:100%;height:auto;margin:0 0 0 auto;font-family:Georgia,'Times New Roman',serif;font-size:12px;color:#8A8177;">
</td>
</tr>
</table>

<!-- message -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td style="padding:26px 0 0 0;">
<p class="ink" style="margin:0;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:20px;line-height:28px;color:#2B2B2B;">${e(c.hi(v.firstName))}</p>
<p class="ink2" style="margin:10px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:26px;color:#4F4740;">${whoHtml}</p>
</td>
</tr>

<!-- the question -->
<tr>
<td align="center" style="padding:26px 0 0 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="rule" style="border-top:1px solid #DCCFBF;font-size:0;line-height:0;height:1px;">&nbsp;</td></tr>
<tr>
<td align="center" style="padding:26px 4px 0 4px;">
<h1 class="ink q" style="margin:0;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:29px;line-height:37px;letter-spacing:-0.2px;color:#2B2B2B;text-align:center;">${tie(e(c.question), 12)}</h1>
<p class="ink2" style="margin:12px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:25px;color:#4F4740;text-align:center;">${e(c.detail)}</p>
</td>
</tr>
</table>
</td>
</tr>

<!-- two equal answers: fluid hybrid columns, side by side when there is room
     for both (530px), stacked otherwise, with or without media query support -->
<tr>
<td align="center" style="padding:24px 0 0 0;font-size:0;line-height:0;">
<!--[if mso]><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="50%" valign="top"><![endif]-->
<div class="btn-col" style="display:inline-block;width:100%;max-width:265px;vertical-align:top;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="btn-pad" style="padding:0 6px 12px 6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="perf" align="center" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:2px dotted #BCAE9F;padding:4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="frame" align="center" style="border:1px solid #2B2B2B;mso-padding-alt:15px 8px;">
<a class="btn-a" href="${e(v.yesUrl)}" target="_blank" style="display:block;padding:15px 8px;font-family:Georgia,'Times New Roman',serif;font-size:17px;line-height:22px;font-weight:700;color:#2B2B2B;text-decoration:none;text-align:center;">${e(c.yes)}</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</td>
</tr>
</table>
</div>
<!--[if mso]></td><td width="50%" valign="top"><![endif]-->
<div class="btn-col" style="display:inline-block;width:100%;max-width:265px;vertical-align:top;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="btn-pad" style="padding:0 6px 12px 6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="perf" align="center" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:2px dotted #BCAE9F;padding:4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td class="frame" align="center" style="border:1px solid #2B2B2B;mso-padding-alt:15px 8px;">
<a class="btn-a" href="${e(v.noUrl)}" target="_blank" style="display:block;padding:15px 8px;font-family:Georgia,'Times New Roman',serif;font-size:17px;line-height:22px;font-weight:700;color:#2B2B2B;text-decoration:none;text-align:center;">${e(c.no)}</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</td>
</tr>
</table>
</div>
<!--[if mso]></td></tr></table><![endif]-->
</td>
</tr>

<tr>
<td align="center" style="padding:4px 6px 0 6px;">
<p class="ink2" style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:23px;color:#4F4740;text-align:center;">${tie(e(c.nothing))}</p>
</td>
</tr>

<!-- small print and sign-off -->
<tr>
<td style="padding:28px 0 0 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="rule" style="border-top:1px solid #DCCFBF;font-size:0;line-height:0;height:1px;">&nbsp;</td></tr>
</table>
<p class="ink2" style="margin:20px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:24px;color:#4F4740;">${stopHtml}</p>
<p class="ink" style="margin:22px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:24px;color:#2B2B2B;">${e(c.thanks)}</p>
<p class="terra" style="margin:2px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:22px;line-height:30px;color:#A8502C;">Massage Club</p>
</td>
</tr>
</table>

</td>
</tr>
</table>
</td>
</tr>

<!-- footer -->
<tr>
<td align="center" style="padding:22px 12px 0 12px;">
<p class="mute" style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:19px;color:#6E655D;text-align:center;"><a class="mute" href="https://book.massageclub.io/privacy" target="_blank" style="color:#6E655D;text-decoration:underline;">${e(c.privacy)}</a>&nbsp;&nbsp;&middot;&nbsp;&nbsp;<a class="mute" href="mailto:support@massageclub.io" style="color:#6E655D;text-decoration:underline;">support@massageclub.io</a></p>
<p class="mute" style="margin:6px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:19px;color:#6E655D;text-align:center;">${e(c.footer)}</p>
</td>
</tr>

</table>
<!--[if mso]></td></tr></table><![endif]-->
</td>
</tr>
</table>
</body>
</html>`;
  return { subject: c.subject, text, html };
}

function sameStr(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}
// The key the send action needs: start({ cronKey }), else app_secrets
// CRON_KEY (read once per worker), so the SQL editor can call it through
// pg_net with the key read inside the database.
let cronKeyChecked = false;
async function cronKey(): Promise<string> {
  if (CRON_KEY || cronKeyChecked) return CRON_KEY;
  const rows = await readRows("app_secrets?key=eq.CRON_KEY&select=value&limit=1");
  if (rows) { cronKeyChecked = true; CRON_KEY = String(rows[0]?.value || ""); }
  return CRON_KEY;
}
function madridHour(ms: number): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));
}
function maskEmail(e: string): string {
  const [l, d] = e.split("@");
  return `${l.slice(0, 1)}***@${d}`;
}
async function ipHash(req: Request): Promise<string | null> {
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const key = IP_KEY || (SIGN_KEY ? SIGN_KEY + ":ip" : "");
  if (!ip || !key) return null;
  return await hmacHex(key, ip, 16);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function cors(origin: string): Record<string, string> {
  return ALLOWED_ORIGINS.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : { Vary: "Origin" };
}
function out(body: Record<string, unknown>, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
}
const MAX_BODY = 16 * 1024;

export async function handleRequest(req: Request): Promise<Response> {
  const origin = req.headers.get("origin") || "";
  const h = cors(origin);
  // A browser on another site is refused outright.
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return out({ ok: false, error: "origin" }, 403, h);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return out({ ok: false, error: "method" }, 405, h);
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return out({ ok: false, error: "too_large" }, 413, h);
    body = JSON.parse(raw);
  } catch { return out({ ok: false, error: "bad_json" }, 400, h); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return out({ ok: false, error: "bad_json" }, 400, h);
  // A withdrawal is signed, so it may come from anywhere (a mail client's
  // own unsubscribe, a script Jordan runs). An answer comes only from the
  // site's own pages: a browser always sends Origin on this cross-site POST.
  if (body.action === "withdraw") return await withdraw(body, req, h);
  // Keyed (x-cron-key), called from the SQL editor through pg_net: no Origin.
  if (body.action === "permission_send") return await permissionSend(body, req, h);
  if (body.action !== undefined && body.action !== "stop") return out({ ok: false, error: "action" }, 400, h);
  if (!origin) return out({ ok: false, error: "origin" }, 403, h);
  if (body.action === "stop") return await typedStop(body, req, h);
  return await choice(body, req, h);
}

type Row = { email: string | null; phone: string | null; user_id: string | null; source: string; booking_ref: string | null; request_id: number | null; channel: string; action: "yes" | "no" | "withdraw"; wording: string; wording_lang: string | null; ip_hash: string | null };

// Rows from the REST API, or null when they could not be read.
async function readRows(path: string): Promise<Array<Record<string, unknown>> | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: H() });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    return Array.isArray(j) ? j as Array<Record<string, unknown>> : null;
  } catch { return null; }
}
const since = (ms: number) => new Date(Date.now() - ms).toISOString();
async function tooMany(ip: string | null): Promise<boolean> {
  if (!ip) return false;
  const recent = await readRows(`marketing_optins?ip_hash=eq.${ip}&created_at=gte.${since(3600e3)}&select=id&limit=${RATE_MAX + 1}`);
  return !!recent && recent.length >= RATE_MAX;
}
// The signed-in account behind a profile answer: { id, email }, "invalid"
// when the session is not one, or null when Auth could not be asked.
async function authUser(jwt: string): Promise<{ id: string; email: string | null } | "invalid" | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: svc(), Authorization: `Bearer ${jwt}` } });
    if (r.status === 401 || r.status === 403) return "invalid";
    if (!r.ok) return null;
    const j = await r.json().catch(() => null) as Record<string, unknown> | null;
    if (!j || typeof j.id !== "string") return "invalid";
    return { id: j.id, email: normEmail(j.email) };
  } catch { return null; }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One alert a while about a page whose copy or links have drifted from this
// function (wrong wording, a request id that does not match). Anyone can send
// those, so they are throttled; a failed save is never throttled.
let lastDriftAlert = 0;
// For tests/consent.mjs only: each case starts with the throttle clear.
export const _test = {
  resetThrottle: () => { lastDriftAlert = 0; },
  setNow: (f: () => number) => { nowMs = f; },
  resetCronKey: () => { CRON_KEY = ""; cronKeyChecked = false; },
  // A token for any claim, skipping sealPermission's checks (to prove the
  // server refuses what sealPermission never mints).
  sealPermissionUnchecked: (claim: Record<string, unknown>, key: string) => sealJson(PERM_LABEL, "y", claim, key),
};
async function driftAlert(row: Partial<Row>, why: string) {
  if (Date.now() - lastDriftAlert < 10 * 60e3) return;
  lastDriftAlert = Date.now();
  await alertFounder(row, why, { drift: true });
}

type Link = { email: string | null; phone: string | null; request_id: number | null; booking_ref: string | null };
// Ties a website answer to the request or booking it was given with. Only
// the addresses the row itself carries are kept.
async function linkChoice(source: string, email: string | null, phone: string | null, requestId: number | null, bookingRef: string | null): Promise<{ link?: Link; unread?: string; claimed: boolean }> {
  const isReq = REQUEST_SOURCES.includes(source);
  const table = isReq ? "whatsapp_requests" : "bookings";
  const emailCol = isReq ? "contact_email" : "client_email";
  const sel = isReq ? "id,contact_email,client_phone,created_at" : "id,booking_ref,client_email,client_phone,created_at";
  const match = (rows: Array<Record<string, unknown>>): Link | null => {
    for (const r of rows) {
      const re = normEmail(r[emailCol]);
      const rp = normPhone(r.client_phone);
      const e = email && re === email ? re : null;
      const p = phone && rp && samePhone(phone, rp) ? rp : null;
      if (e || p) {
        return isReq
          ? { email: e, phone: p, request_id: Number(r.id) || requestId, booking_ref: bookingRef }
          : { email: e, phone: p, request_id: requestId, booking_ref: String(r.booking_ref || r.id || bookingRef || "") || null };
      }
    }
    return null;
  };
  const claimed = isReq ? !!requestId : !!bookingRef;
  if (claimed) {
    const key = isReq ? `id=eq.${requestId}` : UUID_RE.test(String(bookingRef)) ? `id=eq.${encodeURIComponent(String(bookingRef))}` : `booking_ref=eq.${encodeURIComponent(String(bookingRef))}`;
    const rows = await readRows(`${table}?${key}&created_at=gte.${since(LINK_BY_ID_MS)}&select=${sel}&limit=1`);
    if (!rows) return { unread: `${table} lookup failed`, claimed };
    const m = match(rows);
    if (m) return { link: m, claimed };
  }
  const ors = [
    ...(email ? [`${emailCol}.eq.${encodeURIComponent(email)}`] : []),
    ...(phone ? [`client_phone.eq.${encodeURIComponent("+" + phone)}`, `client_phone.eq.${phone}`] : []),
  ];
  const rows = await readRows(`${table}?or=(${ors.join(",")})&created_at=gte.${since(LINK_RECENT_MS)}&order=created_at.desc&select=${sel}&limit=10`);
  if (!rows) return { unread: `${table} lookup failed`, claimed };
  const m = match(rows);
  return m ? { link: m, claimed } : { claimed };
}

async function choice(body: Record<string, unknown>, req: Request, h: Record<string, string>): Promise<Response> {
  const action = body.choice;
  if (action !== "yes" && action !== "no") return out({ ok: false, error: "choice" }, 400, h);
  const source = String(body.source || "");
  if (!CHOICE_SOURCES.includes(source)) return out({ ok: false, error: "source" }, 400, h);
  const wording = typeof body.wording === "string" ? body.wording.trim() : "";
  if (!wording || wording.length > 2000) return out({ ok: false, error: "wording" }, 400, h);
  if (source === PERMISSION_SOURCE) return await permissionChoice(body, req, h, action, wording);
  let bookingRef: string | null = null;
  if (body.booking_ref !== undefined && body.booking_ref !== null && body.booking_ref !== "") {
    const b = String(body.booking_ref);
    if (b.length > 64 || !/^[A-Za-z0-9_.:-]+$/.test(b)) return out({ ok: false, error: "booking_ref" }, 400, h);
    bookingRef = b;
  }
  let requestId: number | null = null;
  if (body.request_id !== undefined && body.request_id !== null && body.request_id !== "") {
    const n = Number(body.request_id);
    if (!Number.isSafeInteger(n) || n <= 0) return out({ ok: false, error: "request_id" }, 400, h);
    requestId = n;
  }
  // The words must be the approved notice: the row is our proof of what the
  // person saw, so a page whose copy has drifted is refused, and Jordan hears.
  const wl = approvedLang(wording);
  if (!wl) {
    await driftAlert({ action, source, wording, wording_lang: null, request_id: requestId, booking_ref: bookingRef }, "The page sent words that are not the approved notice, so the answer was refused. Check the page's copy against APPROVED_WORDING in the consent function.");
    return out({ ok: false, error: "wording" }, 400, h);
  }
  const lang = wl;
  const ip = await ipHash(req);
  if (await tooMany(ip)) return out({ ok: false, error: "rate" }, 429, h);
  let email: string | null = null, phone: string | null = null, name = "", userId: string | null = null;
  if (body.token !== undefined && body.token !== null && body.token !== "") {
    // The review page: the booking says who this is, not the browser.
    const token = String(body.token);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) return out({ ok: false, error: "token" }, 400, h);
    let rows: unknown = null, why = "";
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/bookings?action_token=eq.${encodeURIComponent(token)}&select=booking_ref,client_email,client_phone,client_name&limit=1`, { headers: H() });
      if (r.ok) rows = await r.json().catch(() => null); else why = `bookings lookup: HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`;
    } catch (e) { why = `bookings lookup: ${String(e).slice(0, 200)}`; }
    if (why || !Array.isArray(rows)) {
      await alertFounder({ action, source, wording, wording_lang: lang, email: null, phone: null, booking_ref: bookingRef, request_id: requestId, channel: CHANNEL, ip_hash: null }, why || "bookings lookup: unreadable answer", { token: true });
      return out({ ok: false }, 500, h);
    }
    const b = (rows as Array<Record<string, unknown>>)[0];
    if (!b) return out({ ok: false, error: "unknown_token" }, 404, h);
    email = normEmail(b.client_email);
    phone = normPhone(b.client_phone);
    bookingRef = b.booking_ref ? String(b.booking_ref) : bookingRef;
    name = String(b.client_name || "");
  } else {
    if (source === "review_page") return out({ ok: false, error: "token" }, 400, h);
    if (body.email !== undefined && body.email !== null && body.email !== "") {
      email = normEmail(body.email);
      if (!email) return out({ ok: false, error: "email" }, 400, h);
    }
    if (body.phone !== undefined && body.phone !== null && body.phone !== "") {
      phone = normPhone(body.phone);
      if (!phone) return out({ ok: false, error: "phone" }, 400, h);
    }
    if (!email && !phone) return out({ ok: false, error: "contact" }, 400, h);
    if (source === "profile") {
      // The account says who this is: its own email and id, never the body's.
      const jwt = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") || "")?.[1] || "";
      const user = jwt ? await authUser(jwt) : "invalid";
      if (user === null) {
        await alertFounder({ action, source, wording, wording_lang: lang, email, phone, booking_ref: null, request_id: null, channel: CHANNEL, ip_hash: ip }, "Supabase Auth could not be asked who is signed in, so the profile answer was not saved.");
        return out({ ok: false }, 500, h);
      }
      if (user === "invalid") return out({ ok: false, error: "session" }, 403, h);
      if (!user.email || (email && email !== user.email)) return out({ ok: false, error: "not_linked" }, 403, h);
      email = user.email; phone = null; userId = user.id;
    }
    if (REQUEST_SOURCES.includes(source) || BOOKING_SOURCES.includes(source)) {
      const l = await linkChoice(source, email, phone, requestId, bookingRef);
      if (l.unread) {
        if (!isTestContact({ email, phone })) await alertFounder({ action, source, wording, wording_lang: lang, email, phone, booking_ref: bookingRef, request_id: requestId, channel: CHANNEL, ip_hash: ip }, `${l.unread}, so the answer could not be tied to its ${REQUEST_SOURCES.includes(source) ? "request" : "booking"} and was not saved.`);
        return out({ ok: false }, 500, h);
      }
      if (!l.link) {
        // Nothing we hold ties this address to a request or booking. When the
        // page named one, its links have drifted from this function: say so.
        if (l.claimed && !isTestContact({ email, phone })) await driftAlert({ action, source, wording, wording_lang: lang, email, phone, booking_ref: bookingRef, request_id: requestId }, "The answer named a request or booking that does not carry this email or phone, so it was refused.");
        return out({ ok: false, error: "not_linked" }, 403, h);
      }
      ({ email, phone } = l.link);
      requestId = l.link.request_id;
      bookingRef = l.link.booking_ref;
    }
  }
  if (!email && !phone) return out({ ok: false, error: "contact" }, body.token ? 422 : 400, h);
  const row: Row = { email, phone, user_id: userId, source, booking_ref: bookingRef, request_id: requestId, channel: CHANNEL, action, wording, wording_lang: lang, ip_hash: ip };
  return await save([row], h, isTestContact({ email, phone, name }));
}

// The answer from the permission email's page. The sealed token says whose
// email and which request; the browser names nobody.
async function permissionChoice(body: Record<string, unknown>, req: Request, h: Record<string, string>, action: "yes" | "no", wording: string): Promise<Response> {
  const p = String(body.p ?? "").trim();
  if (!PERM_TOKEN_RE.test(p)) return out({ ok: false, error: "token" }, 400, h);
  const lang = permissionLang(wording);
  if (!SIGN_KEY) {
    await alertFounder({ action, source: PERMISSION_SOURCE, wording, wording_lang: lang, channel: PERMISSION_CHANNEL }, "MC_SIGN_KEY is not set on the consent function, so the permission email's link cannot be opened and the answer was not saved. Set it, then ask the person to tap the link again.");
    return out({ ok: false }, 500, h);
  }
  const claim = await openPermission(p, SIGN_KEY);
  if (!claim) {
    // A link of the right shape that does not open: MC_SIGN_KEY changed
    // after the send, or the link was damaged on the way. The page tells the
    // person to reply with their answer; Jordan hears (throttled, since
    // anyone can send one), so a real answer is never lost in silence.
    await driftAlert({ action, source: PERMISSION_SOURCE, wording, wording_lang: lang, channel: PERMISSION_CHANNEL }, "A permission email link had the right shape but did not open (MC_SIGN_KEY changed after the send, or the link was damaged), so the answer was refused. The page told them to reply to the email or write to support@massageclub.io: if they do, record their answer by hand.");
    return out({ ok: false, error: "token" }, 403, h);
  }
  if (!lang) {
    await driftAlert({ action, source: PERMISSION_SOURCE, wording, wording_lang: null, request_id: claim.r, channel: PERMISSION_CHANNEL }, "The permission page sent words that are not PERMISSION_WORDING, so the answer was refused. Check the page's copy against the consent function.");
    return out({ ok: false, error: "wording" }, 400, h);
  }
  const ip = await ipHash(req);
  if (await tooMany(ip)) return out({ ok: false, error: "rate" }, 429, h);
  // A yes must be fresh; a no is always taken (it can only stop messages).
  if (action === "yes" && nowMs() - claim.t * 1000 > PERMISSION_YES_DAYS * 86400e3) return out({ ok: false, error: "expired" }, 410, h);
  // Jordan's preview: every check above ran, nothing is written.
  if (claim.pv) return out({ ok: true, preview: true }, 200, h);
  const row: Row = { email: claim.e, phone: null, user_id: null, source: PERMISSION_SOURCE, booking_ref: claim.b, request_id: claim.r, channel: PERMISSION_CHANNEL, action, wording, wording_lang: lang, ip_hash: ip };
  const test = isTestContact({ email: claim.e });
  const res = await save([row], h, test);
  if (res.status === 200 && !test) {
    const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", dateStyle: "medium", timeStyle: "short" }).format(new Date(nowMs()));
    await mailFounder(`Permission email: request #${claim.r} said ${action === "yes" ? "YES" : "no"}`, [
      `Request #${claim.r} answered the one-time permission email: ${action === "yes" ? "Yes, send me offers" : "No thanks"} (${when}, Madrid time).`,
      "",
      action === "yes"
        ? "They may now get offer emails (email only, not WhatsApp). Every offer email is built with promoParts(), which adds the unsubscribe link."
        : "They get no offer emails, and the permission email never goes to them again. (If they book again, the booking path asks the usual question, as the Kelly rule says.)",
      "",
      "All four: select * from public.permission_email_status order by request_id;",
      "",
      "The consent function",
    ].join("\n"));
  }
  return res;
}

// Who the permission email for one of the four requests goes to, read from
// the request (and the booking that holds the email, when the request has
// none). Every doubt refuses: nothing is guessed.
type PermPerson = { email: string; phone: string | null; firstName: string; studio: string; studioStored: string; month: number; bookingRef: string | null; test: boolean };
async function permissionPerson(rid: number): Promise<PermPerson | { error: string; status: number; detail?: string }> {
  const rq = await readRows(`whatsapp_requests?id=eq.${rid}&select=id,first_name,contact_email,client_phone,studio_name,partner_id,confirmed_start,day1,market&limit=1`);
  if (!rq) return { error: "unread", status: 503, detail: "whatsapp_requests could not be read" };
  const r = rq[0];
  if (!r) return { error: "no_request", status: 404 };
  if (r.market !== undefined && r.market !== null && r.market !== "mad") return { error: "not_madrid", status: 409 };
  const bid = PERMISSION_REQUESTS[rid];
  let b: Record<string, unknown> | null = null;
  if (bid !== null) {
    const br = await readRows(`bookings?id=eq.${bid}&select=id,booking_ref,client_email,client_name,client_phone,spa_name,partner_id,booking_date,is_test&limit=1`);
    if (!br) return { error: "unread", status: 503, detail: "bookings could not be read" };
    b = br[0] || null;
    if (!b) return { error: "no_booking", status: 404 };
    if (b.is_test === true) return { error: "test_contact", status: 422 };
  }
  const raw = [r.contact_email, b?.client_email].map((x) => String(x ?? "").trim()).filter(Boolean);
  if (!raw.length) return { error: "no_email", status: 422 };
  const clean = raw.map(sendableEmail);
  if (clean.some((x) => !x)) return { error: "email_malformed", status: 422, detail: "an email on the request or booking is not sendable (a stray dot?); fix the row first" };
  if (new Set(clean).size > 1) return { error: "two_emails", status: 409, detail: "the request and the booking hold different emails; Jordan picks one" };
  const email = clean[0] as string;
  // The studio's name as stored in partners.business_name now (it may have
  // been corrected since the booking), else the name on the request or
  // booking. The email shows the part before " - ", the brand the customer
  // knows: "The Nook - Zurbarán (Chamberí)" reads "The Nook".
  const pid = String(r.partner_id || b?.partner_id || "");
  let stored = "";
  if (/^[0-9a-f-]{36}$/i.test(pid)) {
    const pr = await readRows(`partners?id=eq.${pid}&select=business_name&limit=1`);
    if (!pr) return { error: "unread", status: 503, detail: "partners could not be read" };
    stored = String(pr[0]?.business_name || "").trim();
  }
  if (!stored) stored = String(r.studio_name || b?.spa_name || "").trim();
  const studio = studioLabel(stored);
  if (!studio) return { error: "no_studio", status: 422 };
  const month = madridMonth(r.confirmed_start) ?? madridMonth(b?.booking_date);
  if (month === null) return { error: "no_date", status: 422 };
  const phone = normPhone(r.client_phone || b?.client_phone);
  const name = String(r.first_name || b?.client_name || "");
  return { email, phone, firstName: firstName(name), studio, studioStored: stored, month, bookingRef: b?.booking_ref ? String(b.booking_ref) : null, test: isTestContact({ email, phone, name }) };
}

// Every address of theirs we know of: the request's email and phone, every
// phone seen with that email and every email seen with those phones (an
// earlier answer, a request, a booking), as the unsubscribe path collects
// them. null when a lookup failed: then nothing is sent.
async function permissionAddresses(email: string, phone: string | null): Promise<{ emails: string[]; phones: string[] } | null> {
  const emails = new Set<string>([email]), phones = new Set<string>(phone ? [phone] : []);
  const byEmail = await linkedAddresses(email);
  if (byEmail.unread.length) return null;
  for (const x of byEmail.phones) phones.add(x);
  for (const ph of [...phones]) {
    const byPhone = await linkedAddresses(ph);
    if (byPhone.unread.length) return null;
    for (const x of byPhone.emails) emails.add(x);
  }
  return { emails: [...emails], phones: [...phones] };
}

// "no" when any of their addresses says no or stop, "yes" when the email
// already says yes, "open" otherwise, null when it cannot be read.
async function permissionStanding(email: string, all: { emails: string[]; phones: string[] }): Promise<"no" | "yes" | "open" | null> {
  const asks: Array<[string, string]> = [
    ...all.emails.map((e) => [e, `marketing_status?kind=eq.email&contact=eq.${encodeURIComponent(e)}&select=action&limit=1`] as [string, string]),
    ...all.phones.map((p) => [p, `marketing_status?kind=eq.phone&contact=eq.${encodeURIComponent(p)}&select=action&limit=1`] as [string, string]),
  ];
  let yes = false;
  for (const [addr, path] of asks) {
    const rows = await readRows(path);
    if (!rows) return null;
    const a = String(rows[0]?.action || "");
    if (a === "no" || a === "withdraw") return "no";
    if (addr === email && a === "yes") yes = true;
  }
  return yes ? "yes" : "open";
}

async function permissionSend(body: Record<string, unknown>, req: Request, h: Record<string, string>): Promise<Response> {
  const want = await cronKey();
  const got = req.headers.get("x-cron-key") || "";
  if (!want || !got || !sameStr(got, want)) return out({ ok: false, error: "forbidden" }, 403, h);
  const mode = body.mode === undefined || body.mode === "dry_run" ? "dry_run" : body.mode === "preview" ? "preview" : body.mode === "send" ? "send" : null;
  if (!mode) return out({ ok: false, error: "mode" }, 400, h);
  const rid = Number(body.request_id);
  if (!Number.isSafeInteger(rid) || !Object.hasOwn(PERMISSION_REQUESTS, String(rid))) return out({ ok: false, error: "not_one_of_the_four" }, 400, h);
  const lang = PERMISSION_LANG[rid];
  if (body.lang !== undefined && body.lang !== lang) {
    return out({ ok: false, request_id: rid, error: "lang_decided", detail: `request #${rid} goes in ${lang === "es" ? "Spanish" : "English"} (Jordan, 4 Dec); leave lang out` }, 400, h);
  }
  if (!SIGN_KEY) return out({ ok: false, error: "no_sign_key" }, 500, h);
  const who = await permissionPerson(rid);
  if ("error" in who) return out({ ok: false, request_id: rid, error: who.error, ...(who.detail ? { detail: who.detail } : {}) }, who.status, h);
  if (who.test) return out({ ok: false, request_id: rid, error: "test_contact" }, 422, h);
  const all = await permissionAddresses(who.email, who.phone);
  if (!all) return out({ ok: false, request_id: rid, error: "unread", detail: "their other addresses could not be looked up" }, 503, h);
  if (all.emails.some((e) => isTestContact({ email: e })) || all.phones.some((p) => isTestContact({ phone: p }))) {
    return out({ ok: false, request_id: rid, error: "test_contact", detail: "one of the addresses seen with this person is a test contact; Jordan checks the rows first" }, 422, h);
  }
  const standing = await permissionStanding(who.email, all);
  if (standing === null) return out({ ok: false, request_id: rid, error: "unread", detail: "marketing_status could not be read" }, 503, h);
  if (standing === "no") return out({ ok: false, request_id: rid, error: "said_no", detail: "a no or stop is on record for one of their addresses; this email never goes to them" }, 409, h);
  if (standing === "yes") return out({ ok: false, request_id: rid, error: "already_yes" }, 409, h);
  const sentRows = await readRows(`permission_email_sends?request_id=eq.${rid}&select=request_id,sent_at,error&limit=1`);
  if (!sentRows) return out({ ok: false, request_id: rid, error: "unread", detail: "permission_email_sends could not be read (is migration 20261202 applied?)" }, 503, h);
  const alreadySent = sentRows.length > 0;
  if (mode === "send" && alreadySent) return out({ ok: false, request_id: rid, error: "already_sent" }, 409, h);
  if (mode === "send") {
    const hr = madridHour(nowMs());
    if (hr < 9 || hr >= 21) return out({ ok: false, request_id: rid, error: "outside_hours", detail: "customer emails go 09:00-21:00 Madrid" }, 409, h);
  }
  const preview = mode === "preview";
  const token = await sealPermission({ email: preview ? FOUNDER_TO[0] : who.email, requestId: rid, bookingRef: who.bookingRef, preview }, SIGN_KEY);
  const links = permissionLinks(token, lang);
  const mail = permissionEmail({ firstName: who.firstName, studio: who.studio, month: who.month, yesUrl: links.yes, noUrl: links.no, lang });
  const facts = { request_id: rid, to: maskEmail(who.email), first_name: who.firstName, studio: who.studio, studio_stored: who.studioStored, month: MONTHS[lang][who.month], lang, subject: mail.subject, addresses_checked: { emails: all.emails.length, phones: all.phones.length } };
  if (mode === "dry_run") {
    const mask = (s: string) => s.split(token).join("<token>");
    const opened = await openPermission(token, SIGN_KEY);
    return out({ ok: true, mode, ...facts, already_sent: alreadySent, link_opens: !!opened && opened.e === who.email && opened.r === rid, text: mask(mail.text), html: mask(mail.html) }, 200, h);
  }
  if (preview) {
    const sent = await resendEmail({ to: FOUNDER_TO, subject: `[Preview] ${mail.subject}`, text: mail.text, html: mail.html });
    return out(sent.ok ? { ok: true, mode, ...facts, preview_to: FOUNDER_TO[0], resend_id: sent.id } : { ok: false, mode, ...facts, error: "resend", detail: sent.why }, sent.ok ? 200 : 502, h);
  }
  // The claim first: the primary key refuses a second one, so the email can
  // never go out twice, however often or by whom this is called.
  let claimWhy = "", claimStatus = 0;
  try {
    const c = await fetch(`${SUPABASE_URL}/rest/v1/permission_email_sends`, { method: "POST", headers: { ...H(), Prefer: "return=minimal" }, body: JSON.stringify({ request_id: rid }) });
    claimStatus = c.status;
    if (!c.ok) claimWhy = `HTTP ${c.status} ${(await c.text().catch(() => "")).slice(0, 200)}`;
  } catch (e) { claimWhy = String(e).slice(0, 200); }
  if (claimStatus === 409 || /23505|duplicate key/.test(claimWhy)) return out({ ok: false, request_id: rid, error: "already_sent" }, 409, h);
  if (claimWhy) return out({ ok: false, request_id: rid, error: "claim_failed", detail: claimWhy }, 500, h);
  const sent = await resendEmail({ to: [who.email], subject: mail.subject, text: mail.text, html: mail.html });
  const patch = sent.ok ? { sent_at: new Date(nowMs()).toISOString(), resend_id: sent.id } : { error: String(sent.why || "resend failed").slice(0, 300) };
  let marked = true;
  try {
    const m = await fetch(`${SUPABASE_URL}/rest/v1/permission_email_sends?request_id=eq.${rid}&sent_at=is.null`, { method: "PATCH", headers: { ...H(), Prefer: "return=minimal" }, body: JSON.stringify(patch) });
    marked = m.ok;
  } catch { marked = false; }
  if (!sent.ok) return out({ ok: false, mode, ...facts, error: "resend", detail: sent.why, note: "The claim stays, so nothing resends by accident. Check Resend; to retry, delete the permission_email_sends row by hand." }, 502, h);
  return out({ ok: true, mode, ...facts, resend_id: sent.id, ...(marked ? {} : { warning: "sent, but sent_at could not be written; the claim still blocks a second send" }) }, 200, h);
}

async function resendEmail(m: { to: string[]; subject: string; text: string; html: string }): Promise<{ ok: boolean; id?: string; why?: string }> {
  if (!RESEND_API_KEY) return { ok: false, why: "no Resend key" };
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM_EMAIL, to: m.to, reply_to: "support@massageclub.io", subject: m.subject, text: m.text, html: m.html }),
    });
    const j = await r.json().catch(() => ({})) as Record<string, unknown>;
    return r.ok ? { ok: true, id: String(j.id || "") } : { ok: false, why: `HTTP ${r.status} ${JSON.stringify(j).slice(0, 200)}` };
  } catch (e) { return { ok: false, why: String(e).slice(0, 200) }; }
}

// Every other address seen with this one: the phone that came with an email
// (or the email that came with a phone) in an earlier answer, a request or a
// booking. unread names the lookups that failed.
async function linkedAddresses(u: string): Promise<{ emails: string[]; phones: string[]; unread: string[] }> {
  const isEmail = u.includes("@");
  const emails = new Set<string>(), phones = new Set<string>(), unread: string[] = [];
  const pOr = `or=(client_phone.eq.${encodeURIComponent("+" + u)},client_phone.eq.${u})`;
  const asks: Array<[string, string, string]> = isEmail
    ? [
      ["marketing_optins", `marketing_optins?email=eq.${encodeURIComponent(u)}&phone=not.is.null&select=phone&limit=50`, "phone"],
      ["whatsapp_requests", `whatsapp_requests?contact_email=ilike.${encodeURIComponent(u)}&client_phone=not.is.null&select=client_phone&limit=50`, "client_phone"],
      ["bookings", `bookings?client_email=ilike.${encodeURIComponent(u)}&client_phone=not.is.null&select=client_phone&limit=50`, "client_phone"],
    ]
    : [
      ["marketing_optins", `marketing_optins?phone=eq.${u}&email=not.is.null&select=email&limit=50`, "email"],
      ["whatsapp_requests", `whatsapp_requests?${pOr}&contact_email=not.is.null&select=contact_email&limit=50`, "contact_email"],
      ["bookings", `bookings?${pOr}&client_email=not.is.null&select=client_email&limit=50`, "client_email"],
    ];
  for (const [name, path, col] of asks) {
    const rows = await readRows(path);
    if (!rows) { unread.push(name); continue; }
    for (const r of rows) {
      const v = isEmail ? normPhone(r[col]) : normEmail(r[col]);
      if (v && v !== u) (isEmail ? phones : emails).add(v);
    }
  }
  return { emails: [...emails].slice(0, MAX_LINKED), phones: [...phones].slice(0, MAX_LINKED), unread };
}

async function withdraw(body: Record<string, unknown>, req: Request, h: Record<string, string>): Promise<Response> {
  const raw = String(body.u ?? "").trim();
  const sig = String(body.s || "").toLowerCase();
  if (!raw) return out({ ok: false, error: "u" }, 400, h);
  if (!/^[0-9a-f]{32}$/.test(sig)) return out({ ok: false, error: "signature" }, 403, h);
  const sealed = TOKEN_RE.test(raw);
  const plain = sealed ? null : normContact(raw);
  if (!sealed && !plain) return out({ ok: false, error: "u" }, 400, h);
  const lang = typeof body.lang === "string" && /^[a-z]{2}$/i.test(body.lang) ? body.lang.toLowerCase() : "en";
  const pageWording = typeof body.wording === "string" ? body.wording.trim().slice(0, 2000) : "";
  const wording = pageWording || UNSUB_WORDING[lang] || UNSUB_WORDING.en;
  const wordingLang = pageWording ? lang : (UNSUB_WORDING[lang] ? lang : "en");
  const ip = await ipHash(req);
  const rowFor = (a: string): Row => ({ email: a.includes("@") ? a : null, phone: a.includes("@") ? null : a, user_id: null, source: "unsubscribe", booking_ref: null, request_id: null, channel: CHANNEL, action: "withdraw", wording, wording_lang: wordingLang, ip_hash: ip });
  if (!SIGN_KEY) {
    // A person asked to stop and we cannot even check the link. Loud.
    const r: Partial<Row> = plain ? rowFor(plain) : { action: "withdraw", source: "unsubscribe", wording, wording_lang: wordingLang };
    if (!plain || !isTestContact({ email: r.email, phone: r.phone })) await alertFounder(r, "MC_SIGN_KEY is not set on the consent function, so no unsubscribe link can be checked or opened. Set it, then ask the person to tap the link again.");
    return out({ ok: false }, 500, h);
  }
  let u: string | null;
  if (sealed) {
    if (!sameHex(sig, await signToken(raw, SIGN_KEY))) return out({ ok: false, error: "signature" }, 403, h);
    u = await openContact(raw, SIGN_KEY);
    if (!u) return out({ ok: false, error: "signature" }, 403, h);
  } else {
    u = plain as string;
    if (!sameHex(sig, await signContact(u, SIGN_KEY))) {
      // A well-formed address whose link does not check: most likely a sender
      // that signed it un-normalised. The person still asked to stop.
      if (!isTestContact({ email: u.includes("@") ? u : null, phone: u.includes("@") ? null : u })) await driftAlert(rowFor(u), "An unsubscribe link for this address failed its signature check (signed in another form, or with another key). They were told to write to support@massageclub.io; record the withdraw by hand if they meant it.");
      return out({ ok: false, error: "signature" }, 403, h);
    }
  }
  return await withdrawAll(u, rowFor, h);
}

// The page promises "by email or WhatsApp", so every address of theirs we
// know of is withdrawn too, not only the one given.
async function withdrawAll(u: string, rowFor: (a: string) => Row, h: Record<string, string>): Promise<Response> {
  const test = isTestContact({ email: u.includes("@") ? u : null, phone: u.includes("@") ? null : u });
  const linked = await linkedAddresses(u);
  const rows = [rowFor(u), ...linked.emails.map(rowFor), ...linked.phones.map(rowFor)];
  const res = await save(rows, h, test);
  if (res.status === 200 && linked.unread.length && !test) {
    await alertFounder(rows[0], `The unsubscribe was saved for this address, but its other addresses could not be looked up (${linked.unread.join(", ")}). Add a withdraw row by hand for any other email or phone of this person.`, { after: true });
  }
  return res;
}

// /unsubscribe without a link: the address the person typed.
async function typedStop(body: Record<string, unknown>, req: Request, h: Record<string, string>): Promise<Response> {
  const u = normContact(body.u);
  if (!u) return out({ ok: false, error: "u" }, 400, h);
  const ip = await ipHash(req);
  if (await tooMany(ip)) return out({ ok: false, error: "rate" }, 429, h);
  const lang = typeof body.lang === "string" && /^[a-z]{2}$/i.test(body.lang) ? body.lang.toLowerCase() : "en";
  const pageWording = typeof body.wording === "string" ? body.wording.trim().slice(0, 2000) : "";
  const wording = pageWording || UNSUB_WORDING[lang] || UNSUB_WORDING.en;
  const wordingLang = pageWording ? lang : (UNSUB_WORDING[lang] ? lang : "en");
  const rowFor = (a: string): Row => ({ email: a.includes("@") ? a : null, phone: a.includes("@") ? null : a, user_id: null, source: "unsubscribe", booking_ref: null, request_id: null, channel: CHANNEL, action: "withdraw", wording, wording_lang: wordingLang, ip_hash: ip });
  return await withdrawAll(u, rowFor, h);
}

async function save(rows: Row[], h: Record<string, string>, test: boolean): Promise<Response> {
  let why = "";
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/marketing_optins`, { method: "POST", headers: { ...H(), Prefer: "return=minimal" }, body: JSON.stringify(rows.length === 1 ? rows[0] : rows) });
    if (!r.ok) why = `HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 300)}`;
  } catch (e) { why = String(e).slice(0, 300); }
  if (!why) return out(test ? { ok: true, test: true } : { ok: true }, 200, h);
  const row = rows[0];
  console.log(`[consent] NOT saved (${row.source} ${row.action}${test ? ", test contact" : ""}): ${why}`);
  if (!test) await alertFounder(row, why, { others: rows.slice(1).map((x) => x.email || (x.phone ? "+" + x.phone : "")).filter(Boolean) });
  return out(test ? { ok: false, test: true } : { ok: false }, 500, h);
}

// One short email to Jordan for every answer that could not be written. Until
// it is written, that person counts as not answered, so nothing promotional
// goes to them; the alert is there so a yes, or a withdrawal, is not lost.
export function alertText(row: Partial<Row>, why: string, o: { token?: boolean; drift?: boolean; after?: boolean; others?: string[] } = {}): { subject: string; text: string } {
  const what = row.action === "withdraw" ? "An unsubscribe" : `A "${row.action}" to offers`;
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", dateStyle: "medium", timeStyle: "short" }).format(new Date());
  const who = [row.email, row.phone ? "+" + row.phone : ""].filter(Boolean).join(", ")
    || (o.token ? "a review page link (the booking could not be read)" : row.action === "withdraw" ? "a sealed unsubscribe link (the address cannot be read without the key)" : "unknown");
  const head = o.after ? `${what} was saved, with one gap (${when}, Madrid time).`
    : o.drift ? `${what} from ${row.source} was refused (${when}, Madrid time).`
    : `${what} from ${row.source} was NOT saved (${when}, Madrid time).`;
  const lines = [
    head,
    "",
    `${o.drift || o.after ? "Why" : "Database answer"}: ${why}`,
    "",
    `Who: ${who}`,
    ...(o.others && o.others.length ? [`Their other addresses: ${o.others.join(", ")}`] : []),
    ...(row.booking_ref ? [`Booking: ${row.booking_ref}`] : []),
    ...(row.request_id ? [`Request: #${row.request_id}`] : []),
    `Words shown (${row.wording_lang || "?"}): "${String(row.wording || "").slice(0, 400)}"`,
    "",
    row.action === "withdraw"
      ? "What to do: add a withdraw row for each of these addresses in marketing_optins by hand (the SQL is in the consent function's header), and send them nothing promotional."
      : o.drift
      ? "What to do: nothing was saved, so this person counts as not answered and gets no offers. Fix the page if its copy or links changed."
      : "What to do: add the row by hand in marketing_optins (Supabase), with the words above. Until then this person counts as not answered and gets no offers.",
    "",
    "The consent function",
  ];
  const subject = o.after ? `Unsubscribe saved, other addresses not checked`
    : o.drift ? `Consent refused: ${row.action} from ${row.source}`
    : `Consent NOT saved: ${row.action} from ${row.source}`;
  return { subject, text: lines.join("\n") };
}
async function alertFounder(row: Partial<Row>, why: string, o: { token?: boolean; drift?: boolean; after?: boolean; others?: string[] } = {}): Promise<void> {
  const { subject, text } = alertText(row, why, o);
  await mailFounder(subject, text);
}
async function mailFounder(subject: string, text: string): Promise<void> {
  try {
    if (!RESEND_API_KEY) { console.log("[consent] ALERT (no Resend key):", subject, text); return; }
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM_EMAIL, to: FOUNDER_TO, subject, text }),
    });
    if (!r.ok) console.log("[consent] ALERT email failed", r.status, subject, text);
  } catch (e) { console.log("[consent] ALERT email failed", String(e), subject, text); }
}

export function start(cfg: { resendKey?: string; signKey?: string; ipKey?: string; cronKey?: string } = {}) {
  if (cfg.resendKey) RESEND_API_KEY = cfg.resendKey;
  if (cfg.cronKey) CRON_KEY = cfg.cronKey;
  if (cfg.signKey) SIGN_KEY = cfg.signKey;
  if (cfg.ipKey) IP_KEY = cfg.ipKey;
  Deno.serve(handleRequest);
}
