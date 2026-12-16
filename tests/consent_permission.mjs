// The one permission email (CLAUDE.md, the Kelly rule's one exception,
// Jordan, 1 Dec 2026): the four customers who had a massage before the rule
// (requests #50, #67, #110, #126) may each get ONE plain email asking whether
// they want offers by email.
//
// These checks run the real consent function (types stripped, imported) with
// fetch stubbed by an in-memory REST store, as tests/consent.mjs does: no
// database, no Resend, no network. They prove that
//   - the link carries a sealed token, never an address, and only in the
//     fragment; a token of another kind, key or request never opens;
//   - an answer is saved only through that token (the browser names nobody),
//     with the exact words, channel 'email', the request it came from;
//   - a yes needs a fresh link, a no is always taken, a preview saves nothing;
//   - the send refuses test contacts, a malformed or ambiguous email, anyone
//     who said no or stop, anyone already at yes, a second send (claim first),
//     and runs only 09:00-21:00 Madrid; a dry run sends nothing;
//   - the email has no offer, price or promotion, two equal buttons, links
//     to massageclub.io only, a way to say no, and no dashes.
// Invented addresses only (the repo is public).
//
// Run: node tests/consent_permission.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const src = fs.readFileSync(path.join(root, "supabase/functions/consent/index.ts"), "utf8");
const statusSrc = fs.readFileSync(path.join(root, "supabase/functions/consent/status.ts"), "utf8");

let pass = 0;
const failures = [];
function check(group, input, got, want, note = "") {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else failures.push({ group, input, got, want, note });
}
const DASH_RE = /[‒-―−]/;

// ---------------------------------------------------------------------------
// In-memory REST store
// ---------------------------------------------------------------------------
const DB = {};
function resetDb() {
  Object.assign(DB, { whatsapp_requests: [], bookings: [], partners: [], marketing_optins: [], marketing_status: [], permission_email_sends: [], app_secrets: [{ key: "CRON_KEY", value: "cron-key-not-a-secret" }] });
}
resetDb();
function cond(r, k, raw) {
  const dot = raw.indexOf(".");
  const op = raw.slice(0, dot), val = raw.slice(dot + 1);
  const v = r[k];
  if (op === "eq") return String(v ?? "") === val;
  if (op === "ilike") return String(v ?? "").toLowerCase() === val.toLowerCase();
  if (op === "is") return val === "null" ? v === null || v === undefined : true;
  if (op === "not" && val === "is.null") return v !== null && v !== undefined;
  if (op === "gte") return k === "created_at" ? Date.parse(v || 0) >= Date.parse(val) : String(v) >= val;
  return false;
}
function filt(rows, params) {
  let out = rows.slice();
  for (const [k, raw] of params) {
    if (["select", "limit", "order"].includes(k)) continue;
    if (k === "or") {
      // or=(col.eq.x,col.eq.y): no commas inside the values used here
      const parts = raw.replace(/^\(|\)$/g, "").split(",").map((x) => { const d = x.indexOf("."); return [x.slice(0, d), x.slice(d + 1)]; });
      out = out.filter((r) => parts.some(([c, rr]) => cond(r, c, rr)));
      continue;
    }
    out = out.filter((r) => cond(r, k, raw));
  }
  return out;
}
let failNext = {};
function rest(url, o) {
  const u = new URL(url);
  const table = u.pathname.replace("/rest/v1/", "");
  const method = o.method || "GET";
  if (failNext[`${method} ${table}`]) { const r = failNext[`${method} ${table}`]; delete failNext[`${method} ${table}`]; return r; }
  if (!(table in DB)) return { status: 404, body: { code: "42P01" } };
  if (method === "POST") {
    const body = JSON.parse(o.body);
    for (const r of Array.isArray(body) ? body : [body]) {
      if (table === "permission_email_sends" && DB[table].some((x) => x.request_id === r.request_id)) {
        return { status: 409, body: { code: "23505", message: "duplicate key value violates unique constraint \"permission_email_sends_pkey\"" } };
      }
      DB[table].push({ id: DB[table].length + 1, created_at: new Date().toISOString(), ...r });
    }
    return { status: 201, body: "" };
  }
  if (method === "PATCH") {
    const rows = filt(DB[table], u.searchParams);
    for (const r of rows) Object.assign(r, JSON.parse(o.body));
    return { status: 204, body: "" };
  }
  const rows = filt(DB[table], u.searchParams);
  const lim = Number(u.searchParams.get("limit") || 0);
  return { status: 200, body: lim ? rows.slice(0, lim) : rows };
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------
const KEY = "test-sign-key-not-a-secret-0123456789";
const env = { MC_SIGN_KEY: KEY, RESEND_API_KEY: "re_test", SUPABASE_SERVICE_ROLE_KEY: "svc" };
globalThis.Deno = { env: { get: (k) => env[k] }, serve: () => {} };
const calls = [];
let resendStatus = 200;
globalThis.fetch = async (u, o = {}) => {
  const url = String(u);
  calls.push({ url, method: o.method || "GET", body: o.body ? JSON.parse(o.body) : null, headers: o.headers || {} });
  let r;
  if (url === "https://api.resend.com/emails") r = { status: resendStatus, body: resendStatus === 200 ? { id: "re_" + calls.length } : { message: "down" } };
  else if (url.includes("/rest/v1/")) r = rest(url, o);
  else r = { status: 404, body: "" };
  return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status });
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-permission-"));
fs.writeFileSync(path.join(tmp, "consent.mjs"), stripTypeScriptTypes(src));
fs.writeFileSync(path.join(tmp, "status.mjs"), stripTypeScriptTypes(statusSrc));
const C = await import(pathToFileURL(path.join(tmp, "consent.mjs")).href);
const S = await import(pathToFileURL(path.join(tmp, "status.mjs")).href);

// 2 Dec 2026, 11:00 Madrid (10:00 UTC): inside the sending hours.
const T0 = Date.parse("2026-12-02T10:00:00Z");
let now = T0;
C._test.setNow(() => now);

const ORIGIN = "https://book.massageclub.io";
const post = (body, o = {}) => new Request("https://fn.invalid/consent", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...(o.origin === null ? {} : { origin: o.origin || ORIGIN }), ...(o.ip ? { "x-forwarded-for": o.ip } : {}), ...(o.cron ? { "x-cron-key": o.cron } : {}) },
  body: JSON.stringify(body),
});
async function run(body, o = {}) {
  calls.length = 0;
  C._test.resetThrottle();
  const res = await C.handleRequest(post(body, o));
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, json };
}
const inserts = (t = "marketing_optins") => calls.filter((c) => c.url.endsWith(`/rest/v1/${t}`) && c.method === "POST");
const rowsOf = (c) => (c ? (Array.isArray(c.body) ? c.body : [c.body]) : []);
const mails = () => calls.filter((c) => c.url === "https://api.resend.com/emails");
const WORD = C.PERMISSION_WORDING.en;
const WORD_ES = C.PERMISSION_WORDING.es;
const STD_EN = C.APPROVED_WORDING.en;
const fragOf = (u) => new URLSearchParams(new URL(u).hash.slice(1));
const CRON = "cron-key-not-a-secret";

function seed() {
  resetDb();
  DB.whatsapp_requests.push(
    { id: 50, first_name: "Cliente", contact_email: "cliente.cincuenta@correo.invalid", client_phone: "+34600500500", studio_name: "Centro Uno", confirmed_start: "2026-09-15 17:00:00+00", market: "mad" },
    { id: 67, first_name: "Persona", contact_email: null, client_phone: "+34600670670", studio_name: "Centro Dos", confirmed_start: "2026-09-09 14:00:00+00", market: "mad" },
    { id: 110, first_name: "otro", contact_email: "cliente.ciento@correo.invalid", client_phone: "+34600110110", studio_name: "Centro Tres - Barrio (Zona)", confirmed_start: "2026-10-09 12:00:00+00", market: "mad" },
    { id: 126, first_name: "Nombre Medio Apellido", contact_email: "cliente.veintiseis@correo.invalid", client_phone: null, studio_name: "Centro Cuatro", confirmed_start: "2026-11-19 12:30:00+00", market: "mad" },
  );
  DB.bookings.push(
    { id: "76", booking_ref: null, client_email: "persona.sesenta@correo.invalid", client_name: "Persona Apellido", client_phone: null, spa_name: "Centro Dos", booking_date: "2026-09-10", is_test: false },
    { id: "78", booking_ref: "wa-126", client_email: "Cliente.Veintiseis@Correo.invalid", client_name: "Nombre Medio Apellido", client_phone: null, spa_name: "Centro Cuatro", booking_date: "2026-11-19", is_test: false },
  );
}

// ---------------------------------------------------------------------------
// 1. The token and the links
// ---------------------------------------------------------------------------
{
  const G = "1 token";
  const tok = await C.sealPermission({ email: "Cliente.Cincuenta@Correo.invalid", requestId: 50, bookingRef: null }, KEY);
  check(G, "letters only: no address, no @, no digits", [/^y[a-p]+$/.test(tok), /@|\d|cliente|correo/i.test(tok)], [true, false]);
  check(G, "opens to the claim with the key", await C.openPermission(tok, KEY), { e: "cliente.cincuenta@correo.invalid", r: 50, b: null, t: Math.floor(T0 / 1000) });
  check(G, "another key: null", await C.openPermission(tok, "another-key-entirely-0000"), null);
  // Always a real change (the old version tested the LAST letter but replaced
  // the one before it, so about 1 run in 16 "changed" nothing and failed).
  const flip = tok.slice(0, -2) + (tok[tok.length - 2] === "a" ? "b" : "a") + tok.slice(-1);
  check(G, "a changed letter: null (AES-GCM)", await C.openPermission(flip, KEY), null);
  const unsub = new URL(await C.unsubscribeUrl("cliente.cincuenta@correo.invalid", KEY)).searchParams.get("u");
  check(G, "an unsubscribe token never opens as a permission token", await C.openPermission(unsub, KEY), null);
  check(G, "a permission token never opens as an unsubscribe token", await C.openContact(tok, KEY), null);
  check(G, "the same key, a different seal: an unsubscribe-labelled token with the y prefix does not open", await C.openPermission("y" + unsub.slice(1), KEY), null);
  let t1 = false; try { await C.sealPermission({ email: "x@correo.invalid", requestId: 51 }, KEY); } catch { t1 = true; }
  check(G, "never minted for a request outside the four", t1, true);
  let t2 = false; try { await C.sealPermission({ email: "x@hotmail.com.", requestId: 67 }, KEY); } catch { t2 = true; }
  check(G, "never minted for an email with a stray dot", t2, true);
  let t3 = false; try { await C.sealPermission({ email: "x@correo.invalid", requestId: 50 }, ""); } catch { t3 = true; }
  check(G, "never minted without MC_SIGN_KEY", t3, true);
  const forged = await C._test.sealPermissionUnchecked({ e: "x@correo.invalid", r: 51, b: null, t: 1 }, KEY);
  check(G, "a well-sealed token for request 51 still does not open", await C.openPermission(forged, KEY), null);
  const L = C.permissionLinks(tok, "en");
  const yu = new URL(L.yes), nu = new URL(L.no);
  check(G, "links: book.massageclub.io/offers-permission", [`${yu.origin}${yu.pathname}`, `${nu.origin}${nu.pathname}`], ["https://book.massageclub.io/offers-permission", "https://book.massageclub.io/offers-permission"]);
  check(G, "links: nothing in the query (the token stays out of server logs)", [yu.search, nu.search], ["", ""]);
  check(G, "links: the token, the answer and the language in the fragment", [fragOf(L.yes).get("p") === tok, fragOf(L.yes).get("c"), fragOf(L.no).get("c"), fragOf(L.yes).get("lang")], [true, "yes", "no", "en"]);
  check(G, "sendableEmail: a stray dot or double dot is refused", [C.sendableEmail("a@hotmail.com."), C.sendableEmail("a@hotmail..com"), C.sendableEmail(" A@Hotmail.com ")], [null, null, "a@hotmail.com"]);
  check(G, "studio label drops the branch after a spaced hyphen", [C.studioLabel("Centro Tres - Barrio (Zona)"), C.studioLabel("Sinergia38")], ["Centro Tres", "Sinergia38"]);
  check(G, "first name: first word, capitalised; nothing odd", [C.firstName("Nombre Medio Apellido"), C.firstName("otro"), C.firstName("+34 600"), C.firstName("")], ["Nombre", "Otro", "", ""]);
  check(G, "month in Madrid", [C.madridMonth("2026-09-10"), C.madridMonth("2026-10-31 23:30:00+00"), C.madridMonth("")], [8, 10, null], "23:30 UTC on 31 Oct is 1 Nov in Madrid");
}

// ---------------------------------------------------------------------------
// 2. The answer from the page
// ---------------------------------------------------------------------------
{
  const G = "2 answer";
  seed();
  const tok = await C.sealPermission({ email: "cliente.veintiseis@correo.invalid", requestId: 126, bookingRef: "wa-126" }, KEY);
  const y = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok, email: "otra.persona@correo.invalid", phone: "+34 600 999 999", request_id: 50 }, { ip: "203.0.113.4" });
  const row = rowsOf(inserts()[0])[0] || {};
  check(G, "yes: 200", [y.status, y.json], [200, { ok: true }]);
  check(G, "yes: the token's email and request, never the browser's", { email: row.email, phone: row.phone, user_id: row.user_id, request_id: row.request_id, booking_ref: row.booking_ref }, { email: "cliente.veintiseis@correo.invalid", phone: null, user_id: null, request_id: 126, booking_ref: "wa-126" });
  check(G, "yes: source, channel email, action, exact words, language", [row.source, row.channel, row.action, row.wording, row.wording_lang], ["permission_email", "email", "yes", WORD, "en"]);
  check(G, "yes: ip kept only as a keyed hash", /^[0-9a-f]{32}$/.test(String(row.ip_hash)) && !JSON.stringify(row).includes("203.0.113.4"), true);
  const told = mails();
  check(G, "yes: Jordan is told, once, by request number (no address)", [told.length, told[0]?.body?.to, /request #126 said YES/.test(told[0]?.body?.subject || ""), /@/.test(String(told[0]?.body?.subject) + String(told[0]?.body?.text).replace(/support@massageclub\.io/g, ""))], [1, ["jordan@massageclub.io"], true, false]);
  const n = await run({ choice: "no", source: "permission_email", wording: WORD_ES, lang: "es", p: tok });
  const nrow = rowsOf(inserts()[0])[0] || {};
  check(G, "no in Spanish: saved with the Spanish words", [n.status, nrow.action, nrow.wording_lang, nrow.wording], [200, "no", "es", WORD_ES]);
  // A yes needs a fresh link; a no is always taken.
  now = T0 + (C.PERMISSION_YES_DAYS + 1) * 86400e3;
  const oldYes = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok });
  check(G, "a yes on a link older than 90 days: 410, nothing written", [oldYes.status, oldYes.json?.error, inserts().length], [410, "expired", 0]);
  const oldNo = await run({ choice: "no", source: "permission_email", wording: WORD, lang: "en", p: tok });
  check(G, "a no on the same old link: saved", [oldNo.status, rowsOf(inserts()[0])[0]?.action], [200, "no"]);
  now = T0;
  // Refusals
  const cases = [
    ["no token", { p: undefined }, 400, "token"],
    ["a malformed token", { p: "yabc" }, 400, "token"],
    ["an unsubscribe token", { p: new URL(await C.unsubscribeUrl("cliente.veintiseis@correo.invalid", KEY)).searchParams.get("u") }, 400, "token"],
    ["a token sealed with another key", { p: await C.sealPermission({ email: "cliente.veintiseis@correo.invalid", requestId: 126 }, "another-key-entirely-0000") }, 403, "token"],
    ["a sealed token for request 51", { p: await C._test.sealPermissionUnchecked({ e: "x@correo.invalid", r: 51, b: null, t: Math.floor(T0 / 1000) }, KEY) }, 403, "token"],
    ["the booking notice instead of the permission words", { wording: STD_EN }, 400, "wording"],
    ["a one-word change", { wording: WORD.replace("occasional", "regular") }, 400, "wording"],
  ];
  for (const [name, patch, st, err] of cases) {
    const r = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok, ...patch });
    check(G, `refused: ${name}`, [r.status, r.json?.error, inserts().length], [st, err, 0]);
  }
  const tampered = [
    ["cut short by two letters", tok.slice(0, -2)],
    ["cut in half (odd length)", tok.slice(0, Math.floor(tok.length / 2) | 1)],
    ["one capital letter", tok.slice(0, 5) + tok[5].toUpperCase() + tok.slice(6)],
    ["the unsubscribe prefix z", "z" + tok.slice(1)],
    ["a letter outside a-p", tok.slice(0, 9) + "q" + tok.slice(10)],
  ];
  for (const [name, t] of tampered) {
    const r = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: t });
    check(G, `tampered token refused: ${name}`, [r.status >= 400 && r.status < 500, r.json?.error, inserts().length], [true, "token", 0]);
  }
  const swapped = tok.slice(0, 30) + (tok[30] === "a" ? "b" : "a") + tok.slice(31);
  const sw = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: swapped });
  check(G, "a well-formed token that does not open: 403 and Jordan is told (throttled)", [sw.status, sw.json?.error, inserts().length, mails().length, /refused/.test(mails()[0]?.body?.subject || ""), /did not open/.test(mails()[0]?.body?.text || "")], [403, "token", 0, 1, true, true]);
  const drift = await run({ choice: "yes", source: "permission_email", wording: STD_EN, lang: "en", p: tok });
  check(G, "drifted words: Jordan told once", [drift.status, mails().length, /refused/.test(mails()[0]?.body?.subject || "")], [400, 1, true]);
  const other = await run({ choice: "yes", source: "go_page", wording: WORD, lang: "en", email: "cliente.cincuenta@correo.invalid", request_id: 50 });
  check(G, "the permission words on a booking page are refused", [other.status, other.json?.error, inserts().length], [400, "wording", 0]);
  const noOrigin = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok }, { origin: null });
  check(G, "no Origin (a script, not the page): 403", [noOrigin.status, inserts().length], [403, 0]);
  const evil = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok }, { origin: "https://evil.invalid" });
  check(G, "another site: 403", [evil.status, inserts().length], [403, 0]);
  const maybe = await run({ choice: "maybe", source: "permission_email", wording: WORD, lang: "en", p: tok });
  check(G, "choice maybe: 400", [maybe.status, inserts().length], [400, 0]);
  // Rate limit
  DB.marketing_optins.length = 0;
  for (let i = 0; i < 30; i++) DB.marketing_optins.push({ id: 900 + i, ip_hash: "x", created_at: new Date().toISOString() });
  const ipq = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok }, { ip: "198.51.100.9" });
  const hashed = calls.find((c) => c.url.includes("marketing_optins?ip_hash"))?.url.match(/ip_hash=eq\.([0-9a-f]+)/)?.[1];
  DB.marketing_optins.forEach((r) => { r.ip_hash = hashed; });
  const rate = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok }, { ip: "198.51.100.9" });
  check(G, "30 answers from one IP in an hour: 429", [ipq.status, rate.status, rate.json?.error], [200, 429, "rate"]);
  // Preview: everything checked, nothing written, nobody told
  const pv = await C.sealPermission({ email: "jordan@massageclub.io", requestId: 126, bookingRef: "wa-126", preview: true }, KEY);
  const prev = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: pv });
  check(G, "a preview link: 200 preview, nothing written, no email", [prev.status, prev.json, inserts().length, mails().length], [200, { ok: true, preview: true }, 0, 0]);
  // Test contacts are written, flagged, never announced
  const tt = await C.sealPermission({ email: "persona@example.com", requestId: 50 }, KEY);
  const tr = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tt });
  check(G, "a test contact: written, flagged, Jordan not emailed", [tr.status, tr.json, inserts().length, mails().length], [200, { ok: true, test: true }, 1, 0]);
  // A failed insert is loud
  failNext["POST marketing_optins"] = { status: 400, body: { code: "23514", message: "new row violates check constraint \"marketing_optins_source_chk\"" } };
  const f = await run({ choice: "yes", source: "permission_email", wording: WORD, lang: "en", p: tok });
  const a = mails()[0]?.body || {};
  check(G, "insert refused (migration not applied): 500, Jordan told it was NOT saved", [f.status, f.json, mails().length, /NOT saved/.test(a.subject || ""), /23514/.test(a.text || ""), /#126/.test(a.text || "")], [500, { ok: false }, 1, true, true, true]);
}

// ---------------------------------------------------------------------------
// 3. The send action
// ---------------------------------------------------------------------------
{
  const G = "3 send";
  seed();
  C._test.resetCronKey();
  const send = (body, o = {}) => run({ action: "permission_send", ...body }, { origin: null, cron: CRON, ...o });
  check(G, "no key: 403", (await send({ request_id: 50 }, { cron: "" })).status, 403);
  check(G, "the key is read from app_secrets", calls.some((c) => c.url.includes("/rest/v1/app_secrets?key=eq.CRON_KEY")), true);
  check(G, "a wrong key: 403", (await send({ request_id: 50 }, { cron: "cron-key-not-a-secreT" })).status, 403);
  const out51 = await send({ request_id: 51 });
  check(G, "request 51: refused, nothing read or sent", [out51.status, out51.json?.error, mails().length], [400, "not_one_of_the_four", 0]);
  check(G, "a bad mode: 400", (await send({ request_id: 50, mode: "blast" })).status, 400);

  // dry run
  const d = await send({ request_id: 110 });
  check(G, "dry run: 200, nothing sent, nothing claimed", [d.status, d.json?.mode, mails().length, inserts("permission_email_sends").length], [200, "dry_run", 0, 0]);
  check(G, "dry run: the facts Jordan checks", [d.json?.to, d.json?.first_name, d.json?.studio, d.json?.month, d.json?.already_sent, d.json?.link_opens], ["c***@correo.invalid", "Otro", "Centro Tres", "October", false, true]);
  check(G, "dry run: the token is masked, the address is not in the output", [/<token>/.test(d.json?.text || ""), /y[a-p]{60}/.test(JSON.stringify(d.json)), JSON.stringify(d.json).includes("cliente.ciento@")], [true, false, false]);
  check(G, "dry run: the email speaks to them", [d.json?.text.startsWith("Hi Otro,"), d.json?.text.includes("You booked a massage at Centro Tres through us in October.")], [true, true]);
  const d67 = await send({ request_id: 67 });
  check(G, "#67: the email comes from the booking the request names", [d67.status, d67.json?.to, d67.json?.studio, d67.json?.month], [200, "p***@correo.invalid", "Centro Dos", "septiembre"]);
  const d126 = await send({ request_id: 126 });
  check(G, "#126: request and booking hold the same email (case aside): fine", [d126.status, d126.json?.first_name, d126.json?.month], [200, "Nombre", "November"]);

  // The language is Jordan's decision per request (4 Dec): #67 in Spanish,
  // the other three in English, whatever the caller passes.
  check(G, "the four languages", C.PERMISSION_LANG, { 50: "en", 67: "es", 110: "en", 126: "en" });
  check(G, "#67 goes in Spanish without being asked", [d67.json?.lang, d67.json?.subject, d67.json?.text.startsWith("Hola, Persona:"), d67.json?.text.includes("En septiembre reservaste con nosotros un masaje en Centro Dos.")], ["es", "Una pregunta rápida de Massage Club", true, true]);
  check(G, "...and its links open the Spanish page", (d67.json?.text.match(/https:\/\/book\.massageclub\.io\/offers-permission#\S+/g) || []).map((u) => fragOf(u).get("lang")), ["es", "es"]);
  check(G, "#126 goes in English", [d126.json?.lang, d126.json?.subject], ["en", "One quick question from Massage Club"]);
  const l67 = await send({ request_id: 67, lang: "en" });
  check(G, "#67 asked for in English: refused, nothing sent", [l67.status, l67.json?.error, mails().length], [400, "lang_decided", 0]);
  const l50 = await send({ request_id: 50, mode: "send", lang: "es" });
  check(G, "#50 asked for in Spanish: refused, nothing claimed or sent", [l50.status, l50.json?.error, inserts("permission_email_sends").length, mails().length], [400, "lang_decided", 0, 0]);
  check(G, "#67 with lang es (the same as decided): fine", (await send({ request_id: 67, lang: "es" })).status, 200);

  // The studio's name is read from partners.business_name at send time; the
  // email shows the part before " - " (no spaced hyphen in the copy).
  const PID = "11111111-2222-3333-4444-555555555555";
  DB.whatsapp_requests.find((r) => r.id === 110).partner_id = PID;
  DB.partners.push({ id: PID, business_name: "Centro Tres Nuevo - Barrio (Zona)" });
  const dp = await send({ request_id: 110 });
  check(G, "partners.business_name wins over the name on the request", [dp.status, dp.json?.studio, dp.json?.studio_stored, dp.json?.text.includes("You booked a massage at Centro Tres Nuevo through us in October.")], [200, "Centro Tres Nuevo", "Centro Tres Nuevo - Barrio (Zona)", true]);
  failNext["GET partners"] = { status: 500, body: { message: "down" } };
  const dpu = await send({ request_id: 110, mode: "send" });
  check(G, "partners cannot be read: refused, nothing sent", [dpu.status, dpu.json?.error, mails().length], [503, "unread", 0]);
  DB.partners.length = 0;
  const dpn = await send({ request_id: 110 });
  check(G, "no partner row: the name on the request", [dpn.status, dpn.json?.studio], [200, "Centro Tres"]);
  delete DB.whatsapp_requests.find((r) => r.id === 110).partner_id;

  // refusals
  DB.bookings.find((b) => b.id === "76").client_email = "persona.sesenta@hotmail.com.";
  const dot = await send({ request_id: 67 });
  check(G, "a stray trailing dot: refused until the row is fixed", [dot.status, dot.json?.error], [422, "email_malformed"]);
  DB.bookings.find((b) => b.id === "76").client_email = "persona.sesenta@correo.invalid";
  DB.whatsapp_requests.find((r) => r.id === 126).contact_email = "otra.direccion@correo.invalid";
  const two = await send({ request_id: 126 });
  check(G, "request and booking with different emails: refused", [two.status, two.json?.error], [409, "two_emails"]);
  DB.whatsapp_requests.find((r) => r.id === 126).contact_email = "cliente.veintiseis@correo.invalid";
  DB.whatsapp_requests.find((r) => r.id === 50).contact_email = "jordan@massageclub.io";
  const tc = await send({ request_id: 50, mode: "send" });
  check(G, "a test contact: refused, nothing sent", [tc.status, tc.json?.error, mails().length], [422, "test_contact", 0]);
  DB.whatsapp_requests.find((r) => r.id === 50).contact_email = "cliente.cincuenta@correo.invalid";
  DB.marketing_status.push({ kind: "phone", contact: "34600500500", action: "withdraw" });
  const stop = await send({ request_id: 50, mode: "send" });
  check(G, "a stop on their WhatsApp: refused (this email never goes to them)", [stop.status, stop.json?.error, mails().length], [409, "said_no", 0]);
  DB.marketing_status.length = 0;
  // A stop given under ANOTHER address of theirs: an email seen with their
  // phone on a later request, a phone seen with their email on a booking.
  DB.whatsapp_requests.push({ id: 140, first_name: "Cliente", contact_email: "otra.cliente@correo.invalid", client_phone: "+34600500500", market: "mad" });
  DB.marketing_status.push({ kind: "email", contact: "otra.cliente@correo.invalid", action: "no" });
  const linked = await send({ request_id: 50, mode: "send" });
  check(G, "a no on another email seen with their phone: refused", [linked.status, linked.json?.error, mails().length, inserts("permission_email_sends").length], [409, "said_no", 0, 0]);
  DB.marketing_status.length = 0;
  const dl = await send({ request_id: 50 });
  check(G, "dry run counts every address it checked", dl.json?.addresses_checked, { emails: 2, phones: 1 });
  DB.bookings.push({ id: "990", booking_ref: "x-990", client_email: "cliente.cincuenta@correo.invalid", client_phone: "+34 600 777 777", spa_name: "Otro", booking_date: "2026-11-01", is_test: false });
  DB.marketing_status.push({ kind: "phone", contact: "34600777777", action: "withdraw" });
  const linkedP = await send({ request_id: 50, mode: "send" });
  check(G, "a stop on another phone seen with their email: refused", [linkedP.status, linkedP.json?.error, mails().length], [409, "said_no", 0]);
  DB.marketing_status.length = 0;
  DB.bookings.find((b) => b.id === "990").client_phone = "+1 562 235 5063";
  const linkedT = await send({ request_id: 50, mode: "send" });
  check(G, "a test contact among their other addresses: refused", [linkedT.status, linkedT.json?.error, mails().length], [422, "test_contact", 0]);
  DB.bookings.splice(DB.bookings.findIndex((b) => b.id === "990"), 1);
  DB.whatsapp_requests.splice(DB.whatsapp_requests.findIndex((r) => r.id === 140), 1);
  failNext["GET bookings"] = { status: 500, body: { message: "down" } };
  const lu = await send({ request_id: 50, mode: "send" });
  check(G, "their other addresses cannot be looked up: refused, nothing sent", [lu.status, lu.json?.error, mails().length], [503, "unread", 0]);
  DB.marketing_status.push({ kind: "email", contact: "cliente.cincuenta@correo.invalid", action: "yes" });
  const yes = await send({ request_id: 50, mode: "send" });
  check(G, "already a yes: refused (nothing to ask)", [yes.status, yes.json?.error], [409, "already_yes"]);
  DB.marketing_status.length = 0;
  DB.whatsapp_requests.find((r) => r.id === 50).market = "mnl";
  check(G, "a request outside Madrid: refused", (await send({ request_id: 50 })).json?.error, "not_madrid");
  DB.whatsapp_requests.find((r) => r.id === 50).market = "mad";
  failNext["GET permission_email_sends"] = { status: 404, body: { code: "42P01" } };
  const nomig = await send({ request_id: 50, mode: "send" });
  check(G, "migration not applied: refused before anything is sent", [nomig.status, nomig.json?.error, mails().length], [503, "unread", 0]);
  now = Date.parse("2026-12-02T20:30:00Z");   // 21:30 Madrid
  const late = await send({ request_id: 50, mode: "send" });
  check(G, "21:30 Madrid: refused, nothing claimed", [late.status, late.json?.error, inserts("permission_email_sends").length], [409, "outside_hours", 0]);
  now = Date.parse("2026-12-02T07:30:00Z");   // 08:30 Madrid
  check(G, "08:30 Madrid: refused", (await send({ request_id: 50, mode: "send" })).json?.error, "outside_hours");
  now = T0;
  check(G, "a dry run at night is fine (it sends nothing)", (await (async () => { now = Date.parse("2026-12-02T22:00:00Z"); const r = await send({ request_id: 50 }); now = T0; return r.status; })()), 200);

  // preview
  const pv = await send({ request_id: 50, mode: "preview" });
  const pm = mails()[0]?.body || {};
  check(G, "preview: to Jordan only, marked, nothing claimed", [pv.status, pm.to, pm.subject, inserts("permission_email_sends").length], [200, ["jordan@massageclub.io"], "[Preview] One quick question from Massage Club", 0]);
  const pvTok = fragOf(pm.text.match(/https:\/\/book\.massageclub\.io\/offers-permission#\S+/)[0]).get("p");
  const pvClaim = await C.openPermission(pvTok, KEY);
  check(G, "preview link: a preview token for Jordan's address (a tap saves nothing)", [pvClaim?.pv, pvClaim?.e], [1, "jordan@massageclub.io"]);

  // send
  const s1 = await send({ request_id: 50, mode: "send" });
  const sm = mails()[0]?.body || {};
  check(G, "send: 200 with Resend's id", [s1.status, s1.json?.ok, typeof s1.json?.resend_id], [200, true, "string"]);
  check(G, "send: the claim went in BEFORE Resend was called", calls.findIndex((c) => c.url.endsWith("/rest/v1/permission_email_sends") && c.method === "POST") < calls.findIndex((c) => c.url === "https://api.resend.com/emails"), true);
  check(G, "send: from, to, reply-to", [sm.from, sm.to, sm.reply_to], ["Massage Club <support@massageclub.io>", ["cliente.cincuenta@correo.invalid"], "support@massageclub.io"]);
  check(G, "send: sent_at and the Resend id recorded", [!!DB.permission_email_sends[0]?.sent_at, DB.permission_email_sends[0]?.resend_id === s1.json?.resend_id], [true, true]);
  const sTok = fragOf(sm.text.match(/https:\/\/book\.massageclub\.io\/offers-permission#\S+/)[0]).get("p");
  check(G, "send: the link opens to their email and request", await C.openPermission(sTok, KEY), { e: "cliente.cincuenta@correo.invalid", r: 50, b: null, t: Math.floor(T0 / 1000) });
  const s2 = await send({ request_id: 50, mode: "send" });
  check(G, "a second send for the same request: refused, nothing sent", [s2.status, s2.json?.error, mails().length], [409, "already_sent", 0]);
  const d2 = await send({ request_id: 50 });
  check(G, "a dry run after the send says so", d2.json?.already_sent, true);
  // a race: the read said not sent, the claim says otherwise
  DB.permission_email_sends.push({ request_id: 110 });
  failNext["GET permission_email_sends"] = { status: 200, body: [] };
  const race = await send({ request_id: 110, mode: "send" });
  check(G, "two sends at once: the primary key stops the second", [race.status, race.json?.error, mails().length], [409, "already_sent", 0]);
  // Resend down: the claim stays, nothing is retried
  resendStatus = 500;
  const down = await send({ request_id: 126, mode: "send" });
  resendStatus = 200;
  const claim126 = DB.permission_email_sends.find((r) => r.request_id === 126);
  check(G, "Resend down: 502, the claim keeps the error, no sent_at", [down.status, down.json?.error, !!claim126?.error, !!claim126?.sent_at], [502, "resend", true, false]);
  check(G, "...and a later send is refused until Jordan clears the claim by hand", (await send({ request_id: 126, mode: "send" })).json?.error, "already_sent");
}

// ---------------------------------------------------------------------------
// 4. The email's words
// ---------------------------------------------------------------------------
{
  const G = "4 copy";
  for (const lang of ["en", "es"]) {
    const m = C.permissionEmail({ firstName: "Nombre", studio: "Centro Uno", month: 8, yesUrl: "https://book.massageclub.io/offers-permission#p=yab&c=yes&lang=" + lang, noUrl: "https://book.massageclub.io/offers-permission#p=yab&c=no&lang=" + lang, lang });
    const all = `${m.subject}\n${m.text}\n${m.html}`;
    // What the HTML shows: no comments, styles or tags (links joined to their sentence).
    const shown = m.html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<\/?a\b[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
    check(G, `${lang}: no em or en dash, no spaced hyphen`, [DASH_RE.test(all), / - /.test(m.text)], [false, false], "CLAUDE.md: no em dashes");
    check(G, `${lang}: no price, percent, euro, discount, free or promotion words`, /€|\beur\b|%|\d+ ?euros?|\bdiscount|\bdescuento \d|\bfree\b|gratis|\bpromo|\bsale\b|rebaja/i.test(`${m.subject}\n${m.text}\n${shown}`), false, "the Kelly rule exception: no offer, price or promotion");
    const hrefs = [...m.html.matchAll(/href="([^"]+)"/g)].map((x) => x[1].replace(/&amp;/g, "&"));
    check(G, `${lang}: every link is book.massageclub.io (or a mailto to support@massageclub.io)`, [hrefs.filter((u) => u.startsWith("https://book.massageclub.io/")).length >= 3, hrefs.every((u) => u.startsWith("https://book.massageclub.io/") || u === "mailto:support@massageclub.io")], [true, true]);
    const textUrls = m.text.match(/https?:\/\/\S+/g) || [];
    check(G, `${lang}: every link in the text part is book.massageclub.io`, textUrls.every((u) => u.startsWith("https://book.massageclub.io/")), true);
    // The postcard's two stamp-edged buttons: same anchor style, same frames.
    const btns = [...m.html.matchAll(/<a class="btn-a" href="([^"]+)" target="_blank" style="([^"]+)">([^<]+)<\/a>/g)];
    check(G, `${lang}: two buttons, identical style (neither is pre-selected or bigger)`, [btns.length, btns[0]?.[2] === btns[1]?.[2], btns.map((b) => b[3])], [2, true, [C.PERMISSION_EMAIL_COPY[lang].yes, C.PERMISSION_EMAIL_COPY[lang].no]]);
    const frames = [...m.html.matchAll(/<td class="(?:perf|frame)"[^>]*>/g)].map((x) => x[0]);
    check(G, `${lang}: the frames round the two buttons are identical too`, [frames.length, frames[0] === frames[2], frames[1] === frames[3]], [4, true, true]);
    check(G, `${lang}: the buttons go to the two answers`, btns.map((b) => fragOf(b[1].replace(/&amp;/g, "&")).get("c")), ["yes", "no"]);
    // Images: only the website's own copies (public/email/permission-postcard),
    // never storage on supabase.co; each with alt text or marked as decoration.
    const imgs = [...m.html.matchAll(/<img\b[^>]*>/g)].map((x) => x[0]);
    const srcs = imgs.map((t) => (t.match(/ src="([^"]+)"/) || [])[1]);
    check(G, `${lang}: every image is served from book.massageclub.io/email/permission-postcard/`, [imgs.length >= 5, srcs.every((u) => typeof u === "string" && u.startsWith(C.POSTCARD_IMG)), /supabase\.co/.test(m.html)], [true, true, false]);
    check(G, `${lang}: every image has an alt`, imgs.every((t) => / alt="[^"]*"/.test(t)), true);
    check(G, `${lang}: every image it names is in public/email/permission-postcard`, [...new Set(srcs)].every((u) => fs.existsSync(path.join(root, "public/email/permission-postcard", u.slice(C.POSTCARD_IMG.length)))), true);
    check(G, `${lang}: the stamp in its language`, srcs.includes(C.POSTCARD_IMG + (lang === "es" ? "stamp-es.png" : "stamp.png")), true);
    // With images off the email still reads: every line of it is text.
    const cc = C.PERMISSION_EMAIL_COPY[lang];
    check(G, `${lang}: every line is text, so it reads with images off`, [cc.question, cc.detail, cc.yes, cc.no, cc.nothing, cc.stop, cc.privacy, cc.thanks, cc.footer, cc.hi("Nombre"), cc.who("Centro Uno", lang === "en" ? "September" : "septiembre")].map((x) => shown.includes(x)), Array(11).fill(true));
    check(G, `${lang}: language, title and inbox preview`, [m.html.includes(`<html lang="${lang}"`), m.html.includes(`<title>${cc.subject}</title>`), m.html.includes(`>${cc.preheader}&#847;`), m.subject], [true, true, true, cc.subject]);
    check(G, `${lang}: no spaced hyphen in what the HTML shows`, / - /.test(shown), false);
    check(G, `${lang}: both answers and a way to stop`, [m.text.includes(C.PERMISSION_EMAIL_COPY[lang].yes), m.text.includes(C.PERMISSION_EMAIL_COPY[lang].no), m.text.includes("support@massageclub.io"), m.text.includes("https://book.massageclub.io/privacy")], [true, true, true, true]);
    check(G, `${lang}: signed Massage Club, never Jordan`, [/Massage Club$/.test(m.text), /jordan/i.test(all)], [true, false]);
    check(G, `${lang}: names Massage Club, the studio and the month`, [m.text.includes("Massage Club"), m.text.includes("Centro Uno"), m.text.includes(lang === "en" ? "September" : "septiembre")], [true, true, true]);
  }
  for (const lang of ["en", "es"]) {
    const m = C.permissionEmail({ firstName: "Nombre", studio: "Centro Uno", month: 8, yesUrl: "https://book.massageclub.io/a", noUrl: "https://book.massageclub.io/b", lang });
    const all = `${m.subject}\n${m.text}\n${m.html}`;
    check(G, `${lang}: no promise never to ask again (the booking paths ask), no "one tap" (the page needs Save)`, /ask again|volveremos a preguntar|one tap|un toque/i.test(all), false);
    check(G, `${lang}: says the booking, not that a massage happened`, [/your massage at/i.test(all), m.text.includes(lang === "en" ? "You booked a massage at Centro Uno through us in September." : "En septiembre reservaste con nosotros un masaje en Centro Uno.")], [false, true]);
  }
  const Y0 = "https://book.massageclub.io/x", N0 = "https://book.massageclub.io/y";
  const plain = C.permissionEmail({ firstName: "", studio: "Centro Uno", month: 0, yesUrl: Y0, noUrl: N0 });
  check(G, "no first name: a plain greeting", plain.text.split("\n")[0], "Hi,");
  check(G, "no first name: the postcard's To line stays empty, not 'undefined'", [/undefined/.test(plain.html + plain.text), plain.html.includes('color:#2B2B2B;">&nbsp;</p>')], [false, true]);
  const xss = C.permissionEmail({ firstName: "<b>", studio: "A & B <script>", month: 0, yesUrl: "https://book.massageclub.io/x\"><script>", noUrl: "https://book.massageclub.io/y" });
  check(G, "names and links are escaped in the HTML", [/<script>|<b>/.test(xss.html), xss.html.includes("A&nbsp;&amp;&nbsp;B&nbsp;&lt;script&gt;"), xss.html.includes("&lt;b&gt;</p>"), xss.html.includes('href="https://book.massageclub.io/x&quot;&gt;&lt;script&gt;"'), xss.text.includes("A & B <script>")], [false, true, true, true, true]);
  // Where a line may break: a short studio name stays whole, a long one may
  // wrap; the headline's last word never sits alone. The text part is untouched.
  const nook = C.permissionEmail({ firstName: "Nombre", studio: "Centro de Dos", month: 9, yesUrl: Y0, noUrl: N0 });
  check(G, "a short studio name stays on one line (HTML only)", [nook.html.includes("at Centro&nbsp;de&nbsp;Dos through us in&nbsp;October."), nook.text.includes("at Centro de Dos through us in October.")], [true, true]);
  const long = C.permissionEmail({ firstName: "Nombre", studio: "Centro con un nombre muy largo", month: 9, yesUrl: Y0, noUrl: N0 });
  check(G, "a long studio name may wrap", long.html.includes("at Centro con un nombre muy largo through us"), true);
  // The headline ties its last two words only when they fit a 320px phone at
  // 29px with no head styles: "en cuando?" yes, "occasional offers?" no (it
  // made the card 13px wider than the screen).
  check(G, "the headline ties a short last pair only", [nook.html.includes("occasional offers?</h1>"), nook.html.includes("occasional&nbsp;offers?"), C.permissionEmail({ firstName: "N", studio: "C", month: 9, yesUrl: Y0, noUrl: N0, lang: "es" }).html.includes("de vez en&nbsp;cuando?</h1>")], [true, false, true]);

  // The plain-text part, word for word: English as Jordan was shown it on
  // 1 Dec (emails.md), Spanish as written for #67 on 4 Dec.
  const Y = "https://book.massageclub.io/offers-permission#p=yab&c=yes", N = "https://book.massageclub.io/offers-permission#p=yab&c=no";
  check(G, "en: the plain text, word for word", C.permissionEmail({ firstName: "Nombre", studio: "Centro Uno", month: 8, yesUrl: Y, noUrl: N, lang: "en" }).text, [
    "Hi Nombre,", "",
    "This is Massage Club, the Madrid massage booking service. You booked a massage at Centro Uno through us in September.", "",
    "Would you like us to email you occasional offers? These would be deals that studios give Massage Club customers, and new studios you can book.", "",
    `Yes, send me offers: ${Y}`, `No thanks: ${N}`, "",
    "If you say no, or just ignore this email, nothing changes and we will not email you about this again.", "",
    "If you say yes, you can stop any time: every offer email has an unsubscribe link, or you can write to support@massageclub.io.", "",
    "How we use your details: https://book.massageclub.io/privacy", "",
    "Thanks,", "Massage Club",
  ].join("\n"));
  check(G, "es: the plain text, word for word", C.permissionEmail({ firstName: "Nombre", studio: "Centro Uno", month: 8, yesUrl: Y, noUrl: N, lang: "es" }).text, [
    "Hola, Nombre:", "",
    "Te escribimos desde Massage Club, el servicio de reservas de masajes en Madrid. En septiembre reservaste con nosotros un masaje en Centro Uno.", "",
    "¿Quieres que te enviemos ofertas por email de vez en cuando? Serían descuentos que los centros ofrecen a los clientes de Massage Club y nuevos centros donde puedes reservar.", "",
    `Sí, quiero ofertas: ${Y}`, `No, gracias: ${N}`, "",
    "Si dices que no, o simplemente no haces caso a este email, no cambia nada y no te volveremos a escribir sobre esto.", "",
    "Si dices que sí, puedes darte de baja cuando quieras: todos los emails de ofertas llevan un enlace para hacerlo, o puedes escribirnos a support@massageclub.io.", "",
    "Cómo usamos tus datos: https://book.massageclub.io/privacy", "",
    "Gracias,", "Massage Club",
  ].join("\n"));
  const es = C.PERMISSION_EMAIL_COPY.es;
  check(G, "es: subject, inbox preview and the postcard's own words", [es.subject, es.preheader, es.to, es.from, es.stamp, es.stampAlt, es.footer], ["Una pregunta rápida de Massage Club", "¿Quieres recibir ofertas por email de vez en cuando? Solo tienes que responder sí o no.", "Para", "De", "stamp-es.png", "Sello de Massage Club, Madrid", "Kinsol LLC, que opera con el nombre comercial Massage Club, 1500 N Grant St, Ste N, Denver, CO 80203, Estados Unidos"]);
  check(G, "the footer names the controller as CLAUDE.md does", C.PERMISSION_EMAIL_COPY.en.footer, "Kinsol LLC, trading as Massage Club, 1500 N Grant St, Ste N, Denver, CO 80203, United States");

  // The page saves PERMISSION_COPY[lang].notice; the function refuses any
  // other words. The two must be the same, letter for letter.
  const optIn = fs.readFileSync(path.join(root, "src/lib/marketingOptIn.ts"), "utf8");
  const pageCopy = optIn.slice(optIn.indexOf("export const PERMISSION_COPY"));
  const notices = [...pageCopy.matchAll(/\bnotice:\s*"([^"]+)"/g)].slice(0, 2).map((x) => x[1]);
  check(G, "the page's notices are PERMISSION_WORDING, letter for letter", notices, [WORD, WORD_ES]);
  check(G, "the page's stamps are the same files as the email's", [...pageCopy.matchAll(/\bstamp:\s*"([^"]+)"/g)].slice(0, 2).map((x) => x[1]), ["/email/permission-postcard/" + C.PERMISSION_EMAIL_COPY.en.stamp, "/email/permission-postcard/" + C.PERMISSION_EMAIL_COPY.es.stamp]);
  check(G, "the page's stamp alt texts are the email's", [...pageCopy.matchAll(/\bstampAlt:\s*"([^"]+)"/g)].slice(0, 2).map((x) => x[1]), [C.PERMISSION_EMAIL_COPY.en.stampAlt, C.PERMISSION_EMAIL_COPY.es.stampAlt]);
  const privacyPage = fs.readFileSync(path.join(root, "src/pages/Privacy.tsx"), "utf8");
  check(G, "es footer names the controller with the privacy page's phrase", [privacyPage.includes("que opera con el nombre comercial"), C.PERMISSION_EMAIL_COPY.es.footer.startsWith("Kinsol LLC, que opera con el nombre comercial Massage Club, ")], [true, true]);
  check(G, "the permission words: no dashes", DASH_RE.test(WORD + WORD_ES), false);
}

// ---------------------------------------------------------------------------
// 5. Who may get a promotion afterwards (status.ts)
// ---------------------------------------------------------------------------
{
  const G = "5 canMarket";
  check(G, "permission_email is a verified source", S.VERIFIED_SOURCES.includes("permission_email"), true);
  check(G, "the consent function takes it as a choice source", C.CHOICE_SOURCES.includes("permission_email"), true);
  const st = (rows) => async (url) => {
    const u = new URL(url);
    const kind = (u.searchParams.get("kind") || "").replace("eq.", "");
    const list = (u.searchParams.get("contact") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, ""));
    return { ok: true, status: 200, json: async () => rows.filter((r) => r.kind === kind && list.includes(r.contact)) };
  };
  const E = "cliente.cincuenta@correo.invalid", P = "34600500500";
  const yesE = { kind: "email", contact: E, action: "yes", source: "permission_email" };
  check(G, "an email offer to someone who said yes by the permission email: yes", await S.canMarket("https://db.invalid", {}, { emails: [E] }, st([yesE])), true);
  check(G, "a check that also names their phone: no (WhatsApp was never asked)", await S.canMarket("https://db.invalid", {}, { emails: [E], phones: [P] }, st([yesE])), false);
  check(G, "a later unsubscribe wins", await S.canMarket("https://db.invalid", {}, { emails: [E] }, st([{ ...yesE, action: "withdraw", source: "unsubscribe" }])), false);
}

// ---------------------------------------------------------------------------
// 6. Source hygiene
// ---------------------------------------------------------------------------
check("6 source", "no em or en dash in consent/index.ts", DASH_RE.test(src), false);
check("6 source", "no customer email in the function (only the CLAUDE.md test contacts)", /@(gmail|hotmail|yahoo|outlook|icloud)\./i.test(src.split("\n").filter((l) => !l.startsWith("const TEST_EMAILS")).join("\n")), false, "the repo is public");
const cfg = fs.readFileSync(path.join(root, "supabase/config.toml"), "utf8");
check("6 source", "config.toml: verify_jwt = false (the send action carries its own key)", /\[functions\.consent\]\s*\nverify_jwt = false/.test(cfg), true);

if (failures.length) {
  for (const f of failures) console.log(`FAIL [${f.group}] ${f.input}\n  got:  ${JSON.stringify(f.got)}\n  want: ${JSON.stringify(f.want)}${f.note ? "\n  note: " + f.note : ""}`);
  console.log(`\nconsent permission: ${failures.length} failed, ${pass} passed`);
  process.exit(1);
}
console.log(`consent permission: all ${pass} pass`);
