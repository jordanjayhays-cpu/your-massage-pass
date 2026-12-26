// option-pick and the options email, run whole against a stubbed database and
// network. Nothing leaves this machine. Run:
//   node --experimental-strip-types tests/option_picks/flow.mjs
import assert from "node:assert/strict";
const env = { SUPABASE_SERVICE_ROLE_KEY: "svc", RESEND_API_KEY: "re" };
let handler = null;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };
let W; // the world a case runs in
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url), body = init.body ? JSON.parse(init.body) : null, m = init.method || "GET";
  if (u === "https://api.resend.com/emails") { W.mails.push(body); return W.mailFails ? J({}, 500) : J({ id: "x" }); }
  if (u.includes("/functions/v1/dispatch-studios")) {
    assert.equal(init.headers.Authorization, "Bearer svc");
    if (body.send) { W.said.push(body.send); return J({ ok: true }); }
    assert.equal(body.customer_note, false); assert.equal(body.extra, true);
    if (body.dry_run) return J({ results: [W.look || {}] });
    W.asked.push(body.partner_ids[0]); return J(W.out || { results: [{ sent: 1 }] });
  }
  if (u.includes("rpc/mc_option_pick_release")) { W.log.push("release"); return J(true); }
  if (u.includes("rpc/match_studios")) return J(W.studios);
  if (u.includes("/wa_option_picks")) { if (m === "PATCH") { if (/status=in/.test(u)) { if (W.pick.status !== "new" && W.pick.status !== "queued") return J([]); } Object.assign(W.pick, body); return J([{ ...W.pick }]); } return J([W.pick]); }
  if (u.includes("/wa_option_sets")) { if (m === "POST") { W.set = body; return J([{ code: "abc123" }]); } return J([{ picks: W.picks }]); }
  if (u.includes("/request_dispatch")) return J(W.row ? [W.row] : []);
  if (u.includes("/wa_sessions")) return J([{ data: W.sess || {} }]);
  if (u.includes("/whatsapp_requests")) { if (m === "PATCH") { W.patched.push(body); if (/alternatives_sent_at=is.null/.test(u)) return J(W.claimed ? [] : [{ id: 1 }]); return J([{}]); } return J(/customer_flag\.eq|ilike/.test(u) ? [] : [W.req]); }
  if (u.includes("/funnel_events")) return J(null);
  if (u.includes("/wa_messages")) return J([]);
  throw new Error("unexpected " + u);
};
const picks = [{ id: "a", name: "Alba" }, { id: "b", name: "Bosque" }, { id: "c", name: "Calma" }];
const world = (o = {}) => { W = { mails: [], said: [], asked: [], log: [], patched: [], picks, req: { id: 7, first_name: "Ana Ruiz", client_phone: "+34611000001", contact_email: "ana@x.co", stage: "studio_asked", languages: "en", time1: "16:00", market: "mad" }, pick: { id: 1, request_id: 7, phone: "34611000001", option_nos: [2], kind: "pick", said: "2", status: "new", detail: {}, created_at: "2026-01-01T00:00:00Z" }, ...o }; };
const post = async (b) => (await handler(new Request("https://x/", { method: "POST", body: JSON.stringify(b) }))).json();
await import("../../supabase/functions/option-pick/index.ts");
let n = 0;
const run = async (name, o, f) => { world(o); if (o?.p) Object.assign(W.pick, o.p); if (o?.r) Object.assign(W.req, o.r); await post({ pick: 1 }); assert.ok(W.said.length <= 1, name + ": one answer at most"); for (const s of W.said) assert.ok(!/—|–|undefined|\bnull\b/.test(s.text), name + ": copy"); await f(W); n++; };
await run("asks the picked studio and says so", {}, (w) => { assert.deepEqual(w.asked, ["b"]); assert.match(w.said[0].text, /Got it, Ana\. Option 2, Bosque\. I'm asking them now/); assert.match(w.said[0].text, /can't guarantee/); assert.equal(w.mails.length, 0); assert.equal(w.pick.status, "done"); assert.deepEqual(w.log, ["release"]); });
await run("in Spanish", { r: { languages: "es" } }, (w) => assert.match(w.said[0].text, /Perfecto, Ana\. Opción 2, Bosque/));
await run("never twice", { p: { status: "working" } }, (w) => assert.equal(w.said.length + w.asked.length, 0));
await run("at night it waits", { out: { deferred: true } }, (w) => { assert.equal(w.pick.status, "queued"); assert.match(w.said[0].text, /9:00 in the morning/); });
await run("and asks in the morning", { p: { status: "queued", detail: { queued: true } } }, (w) => { assert.deepEqual(w.asked, ["b"]); assert.match(w.said[0].text, /Good morning/); });
await run("a studio that is shut then", { look: { skippedClosed: ["Bosque"] } }, (w) => { assert.equal(w.asked.length, 0); assert.match(w.said[0].text, /closed at the time.*1\. Alba\n3\. Calma/s); });
await run("a day that has passed", { look: { requestDate: "2020-01-01" } }, (w) => { assert.equal(w.asked.length, 0); assert.match(w.said[0].text, /has passed/); });
await run("a studio already asked", { row: { sent_at: "x", outcome: "pending" } }, (w) => { assert.equal(w.asked.length, 0); assert.match(w.said[0].text, /already has your request/); });
await run("a studio that said no", { row: { sent_at: "x", outcome: "declined" } }, (w) => assert.match(w.said[0].text, /can't take this one.*1\. Alba/s));
await run("four asked already: Jordan hears", { out: { results: [{ sent: 0, reason: "max_asks" }] } }, (w) => { assert.equal(w.mails.length, 1); assert.match(w.said[0].text, /haven't been able to ask/); });
await run("a condition: Jordan hears, nobody is asked", { p: { kind: "with_note", said: "option 2 but at 17:00" } }, (w) => { assert.equal(w.asked.length, 0); assert.equal(w.mails.length, 1); });
await run("no such option", { p: { kind: "bad_number", option_nos: [5] } }, (w) => { assert.equal(w.asked.length, 0); assert.equal(w.mails.length, 1); assert.match(w.said[0].text, /1\. Alba\n2\. Bosque\n3\. Calma/); });
await run("two at once", { p: { kind: "which", option_nos: [1, 3] } }, (w) => { assert.equal(w.asked.length, 0); assert.match(w.said[0].text, /1\. Alba\n3\. Calma/); });
await run("nobody we know: Jordan hears", { p: { request_id: null, kind: "unmatched" } }, (w) => { assert.equal(w.asked.length, 0); assert.equal(w.mails.length, 1); assert.equal(w.pick.status, "waiting_email"); assert.match(w.said[0].text, /Which email did you book with/); });
await run("closed request", { r: { stage: "cancelled" } }, (w) => { assert.equal(w.asked.length, 0); assert.equal(w.mails.length, 1); });
await run("booked request", { r: { stage: "confirmed" } }, (w) => { assert.equal(w.asked.length, 0); assert.match(w.said[0].text, /already have a confirmed booking/); });
await run("no phone on the request: filled in", { r: { client_phone: null } }, (w) => assert.deepEqual(w.patched, [{ client_phone: "+34611000001" }]));
await run("a fake number never writes to Jordan", { p: { phone: "34600000321", kind: "bad_number", option_nos: [9] } }, (w) => assert.equal(w.mails.length, 0));

// the options email
const { start } = await import("../../supabase/functions/stuck-booking-rescue/index.ts");
start({ cronKey: "k", resendKey: "re", optionsOnly: true });
const studios = ["Alba", "Bosque", "Calma"].map((x, i) => ({ id: "abc"[i], business_name: x, area: "Sol", svc: "Relax", duration: 60, price: 50 }));
const go = async (o) => { world({ studios, ...o }); if (o?.r) Object.assign(W.req, o.r); return (await handler(new Request("https://x/?key=k&id=7"))).json(); };
await go({});
assert.equal(W.mails.length, 1); const mail = W.mails[0];
assert.deepEqual(W.set.picks.map((x) => x.name), ["Alba", "Bosque", "Calma"]);
for (const i of [1, 2, 3]) assert.ok(mail.html.includes(`https://wa.me/34613977900?text=${encodeURIComponent(`Hi, I'd like option ${i} for my massage request (#7-abc123)`)}`.replace(/'/g, "'")), "button " + i);
assert.ok(!/612\D?474\D?827/.test(JSON.stringify(mail)));
await go({ claimed: true }); assert.equal(W.mails.length, 0, "claimed: never twice");
await go({ r: { contact_email: null } }); assert.equal(W.mails.length, 0, "no email: the rescue's WhatsApp list");
await go({ mailFails: true }); assert.deepEqual(W.patched.at(-1), { alternatives_sent_at: null }, "a failed send is handed back");
assert.equal((await handler(new Request("https://x/?key=nope"))).status, 403);
if (process.env.OUT) (await import("node:fs")).writeFileSync(process.env.OUT, mail.html);
console.log(`all ${n + 5} option pick flows pass`);
