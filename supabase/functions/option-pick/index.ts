// option-pick: carries on a pick of 1, 2 or 3 from the three-options email that
// a customer sent to the bot on WhatsApp (Jordan, 26 Dec: "Just get that done.
// That's so pivotal").
//
// The trigger on wa_messages (supabase/migrations/20261226_option_picks.sql)
// has read the pick and put the chat on a hold that keeps wa-bot silent. This
// function lets go of the chat, asks the picked studio through
// dispatch-studios (the usual ask, with its rules on hours, opt-outs and four
// studios at most) and answers the customer once. Nothing is booked here: the
// studio's yes comes back as an offer the customer has to tap Yes on.
//
// It holds no key: the service role comes with every Edge Function, and
// dispatch-studios takes it. RESEND_API_KEY is an Edge Function secret.
// verify_jwt is false because the database calls it with no key; a call can
// only make it work on rows that are already waiting, each one once.
//   POST { pick: <id> }     one pick, from the trigger
//   POST { sweep: true }    picks left waiting (studios were shut, a crash)
import { COPY, type L } from "./copy.ts";

const URL_ = "https://jglftdstrowwckwqmpue.supabase.co";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const JORDAN = ["jordan@massageclub.io", "support@massageclub.io"];
const OPEN = ["new", "dispatching", "needs_contact", "studio_asked", "studio_replied", "offered", "bidding"];
// wa-bot has read the chat's step twice and gone quiet well before this.
const HOLD_MS = 5000;

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const fakeNumber = (p: string) => /^3460000\d{4}$/.test(p);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function db(path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`db ${path.split("?")[0]} ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
const patch = (path: string, body: unknown) => db(path, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) });
async function dispatch(body: unknown): Promise<any> {
  const r = await fetch(`${URL_}/functions/v1/dispatch-studios`, { method: "POST", headers: H, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { error: `dispatch-studios ${r.status} ${t.slice(0, 120)}` }; }
}
async function tellJordan(phone: string, subject: string, lines: string[]): Promise<boolean> {
  if (fakeNumber(phone)) return true; // our own test numbers never write to Jordan
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY") ?? ""}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "Massage Club <support@massageclub.io>", to: JORDAN, subject, text: lines.filter(Boolean).join("\n\n") }),
  });
  if (!r.ok) console.log(`[option-pick] Jordan's email failed ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r.ok;
}
const madrid = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, mins: (Number(p.hour) % 24) * 60 + Number(p.minute) };
};

async function handle(id: number): Promise<Record<string, unknown>> {
  // one run per pick, whoever calls
  const got = await patch(`wa_option_picks?id=eq.${id}&status=in.(new,queued)`, { status: "working", handled_at: new Date().toISOString() });
  const p = Array.isArray(got) ? got[0] : null;
  if (!p) return { pick: id, skipped: "not waiting" };
  const wasQueued = !!p.detail?.queued;
  const phone = String(p.phone);
  const nos: number[] = p.option_nos || [];

  const age = Date.now() - Date.parse(p.created_at);
  if (age < HOLD_MS) await sleep(HOLD_MS - age);

  const req = p.request_id ? (await db(`whatsapp_requests?id=eq.${p.request_id}&select=*`))[0] : null;
  const set = p.request_id ? (await db(`wa_option_sets?request_id=eq.${p.request_id}&select=picks`))[0] : null;
  const sess = (await db(`wa_sessions?phone=eq.${phone}&select=data`))[0];
  const lang = String(req?.languages || sess?.data?.lang || "").toLowerCase();
  const said = String(p.said || "");
  const L: L = lang.startsWith("es") || (!lang && /\b(hola|opci[oó]n|la (primera|segunda|tercera)|quiero|gracias|por favor|masaje)\b/i.test(said)) ? "es" : "en";
  const c = COPY[L];
  const first = String(req?.first_name || "").trim().split(/\s+/)[0] || "";
  const picks: Array<{ id: string; name: string; svc?: string; duration?: number; price?: number }> = set?.picks || [];
  const chosen = nos.length === 1 ? picks[nos[0] - 1] : undefined;

  // The chat goes back to the bot, knowing which request this is.
  await db("rpc/mc_option_pick_release", { method: "POST", body: JSON.stringify({ p_phone: phone, p_pick: id, p_data: { lang: L, ...(req ? { webRequest: req.id, ...(req.contact_email ? { email: req.contact_email } : {}), ...(req.first_name ? { name: String(req.first_name).slice(0, 80) } : {}) } : {}) } }) });

  const finish = async (reply: string, detail: Record<string, unknown>, status = "done") => {
    const out = reply ? await dispatch({ send: { phone, text: reply } }) : { ok: true };
    if (reply && !out?.ok && !fakeNumber(phone)) {
      await tellJordan(phone, `A pick on WhatsApp was not answered (+${phone})`, [`+${phone} wrote "${said}" and the bot's answer did not go out: ${JSON.stringify(out).slice(0, 200)}.`, `The answer was: ${reply}`]);
    }
    await patch(`wa_option_picks?id=eq.${id}`, { status, reply, detail: { ...(p.detail || {}), ...detail, sent: out }, handled_at: new Date().toISOString() });
    return { pick: id, status, reply, ...detail };
  };
  const who = `${first || "A customer"} (+${phone})`;
  const list = picks.map((x, i) => `${i + 1}. ${x.name}`).join("\n");

  if (!req) {
    await tellJordan(phone, `A pick from a number we cannot match (+${phone})`, [`+${phone} wrote "${said}" to the bot. It reads like a pick from a three-options email, but no request has this number.`, "The bot asked which email they booked with. If they answer with it, the bot carries on by itself."]);
    return await finish(COPY.both.unmatched, { why: "no request for this number" }, "waiting_email");
  }
  // Written from another phone than the one on the request, or none on it: only
  // a blank is filled in, never changed.
  if (!digits(req.client_phone)) await patch(`whatsapp_requests?id=eq.${req.id}&client_phone=is.null`, { client_phone: `+${phone}` });

  if (!OPEN.includes(String(req.stage))) {
    const booked = req.stage === "confirmed";
    await tellJordan(phone, `${first || "A customer"} picked an option on ${booked ? "a booked" : "a closed"} request, #${req.id}`, [`${who} wrote "${said}". Request #${req.id} is ${req.stage}, so no studio was asked.`, "The bot told them so."]);
    return await finish(booked ? c.booked(first) : c.closed(first), { why: `request is ${req.stage}` });
  }
  if (p.kind === "which") return await finish(c.which(nos.map((n) => picks[n - 1]).filter(Boolean).map((x) => `${picks.indexOf(x) + 1}. ${x.name}`).join("\n")), { why: "more than one" });
  if (p.kind === "bad_number" || !chosen) {
    await tellJordan(phone, `${first || "A customer"} picked an option that is not there, #${req.id}`, [`${who} wrote "${said}" about request #${req.id}. The email offered:`, list, "The bot sent them the list again."]);
    return await finish(c.badNumber(list), { why: "no such option" });
  }
  if (p.kind === "with_note") {
    await tellJordan(phone, `${first || "A customer"} picked ${chosen.name} and added something, #${req.id}`, [`${who} wrote: "${said}"`, `That is option ${nos[0]}, ${chosen.name}, for request #${req.id}. No studio was asked, because of what they added.`, "The bot told them it is being checked. Reply to them from the bot's inbox."]);
    return await finish(c.withNote(first, nos[0], chosen.name), { why: "the message says more than the pick" });
  }

  // Already with that studio?
  const row = (await db(`request_dispatch?request_id=eq.${req.id}&partner_id=eq.${chosen.id}&select=outcome,sent_at`))[0];
  if (row?.sent_at) {
    const no = ["declined", "no", "stood_down"].includes(String(row.outcome));
    return await finish(no ? c.saidNo(chosen.name, picks.filter((x) => x !== chosen).map((x) => `${picks.indexOf(x) + 1}. ${x.name}`).join("\n")) : c.already(first, chosen.name), { why: `already asked, ${row.outcome}` });
  }

  // Look before asking: the day, the studio's hours, and who would be asked.
  const ask = { request_id: req.id, extra: true, partner_ids: [chosen.id], customer_note: false };
  const look = (await dispatch({ ...ask, dry_run: true }))?.results?.[0] || {};
  const now = madrid();
  const t = String(req.time1 || "").match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  const gone = look.requestDate && (look.requestDate < now.day || (look.requestDate === now.day && !!t && Number(t[1]) * 60 + Number(t[2]) < now.mins + 60));
  if (gone) return await finish(c.dayGone(first), { why: "the time has passed", look });
  if (Array.isArray(look.skippedClosed) && look.skippedClosed.length) {
    return await finish(c.shut(chosen.name, picks.filter((x) => x !== chosen).map((x) => `${picks.indexOf(x) + 1}. ${x.name}`).join("\n")), { why: "the studio is shut then", look });
  }

  const out = await dispatch(ask);
  const r = out?.results?.[0] || {};
  await db("funnel_events", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ phone, event: "option_picked", meta: { request_id: req.id, option: nos[0], studio: chosen.name, sent: Number(r.sent) || 0 } }) }).catch(() => null);
  if (out?.deferred || r.deferred) {
    // Studios are never asked at night; the sweep asks at 09:00.
    if (wasQueued) { await patch(`wa_option_picks?id=eq.${id}`, { status: "queued" }); return { pick: id, status: "queued" }; }
    return await finish(c.tonight(first, nos[0], chosen.name), { queued: true }, "queued");
  }
  if (Number(r.sent) > 0) return await finish(wasQueued ? c.askedNow(first, chosen.name) : c.asked(first, nos[0], chosen.name), { asked: chosen.name });
  if (r.testCustomer) return await finish(c.asked(first, nos[0], chosen.name), { asked: `${chosen.name} (test customer: nobody was written to)`, test: true });
  await tellJordan(phone, `${first || "A customer"} picked ${chosen.name}, and it could not be asked, #${req.id}`, [`${who} picked option ${nos[0]}, ${chosen.name}, for request #${req.id}.`, `The studio was not asked: ${r.reason === "max_asks" ? "four studios have been asked already, the most the system asks by itself" : JSON.stringify(r.why || r.reason || r.skipped || r.failed || out?.error || "no answer").slice(0, 300)}.`, "The customer was told it is noted and nobody has been asked yet."]);
  return await finish(c.notYet(first, nos[0], chosen.name), { why: r.reason || r.skipped || out?.error || "not sent", result: JSON.stringify(r).slice(0, 400) });
}

async function run(id: number) {
  try { return await handle(id); } catch (e) {
    console.log(`[option-pick] ${id} failed`, String(e));
    const p = (await db(`wa_option_picks?id=eq.${id}&select=phone,said,request_id`).catch(() => []))?.[0];
    await patch(`wa_option_picks?id=eq.${id}`, { status: "failed", detail: { error: String(e).slice(0, 300) } }).catch(() => null);
    if (p) {
      await db("rpc/mc_option_pick_release", { method: "POST", body: JSON.stringify({ p_phone: p.phone, p_pick: id }) }).catch(() => null);
      await tellJordan(p.phone, `A pick on WhatsApp needs you (+${p.phone})`, [`+${p.phone} wrote "${p.said}"${p.request_id ? ` about request #${p.request_id}` : ""} and the bot could not carry it on: ${String(e).slice(0, 200)}.`, "They may not have had an answer yet."]).catch(() => null);
    }
    return { pick: id, status: "failed" };
  }
}

Deno.serve(async (req: Request) => {
  const body = await req.json().catch(() => ({}));
  const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { "Content-Type": "application/json" } });
  if (Number(body?.pick) > 0) return json(await run(Number(body.pick)));
  if (body?.sweep === true) {
    // a run that died half way: say so, never ask a studio twice
    const stuck = await db(`wa_option_picks?status=eq.working&handled_at=lt.${new Date(Date.now() - 5 * 60e3).toISOString()}&select=id,phone,said&limit=10`);
    for (const p of stuck) {
      const mine = await patch(`wa_option_picks?id=eq.${p.id}&status=eq.working`, { status: "failed" });
      if (!mine?.length) continue;
      await db("rpc/mc_option_pick_release", { method: "POST", body: JSON.stringify({ p_phone: p.phone, p_pick: p.id }) }).catch(() => null);
      await tellJordan(p.phone, `A pick on WhatsApp needs you (+${p.phone})`, [`+${p.phone} wrote "${p.said}" and the bot stopped half way. Check the chat: they may not have had an answer, and the studio may already have been asked.`]);
    }
    const old = await db(`wa_option_picks?status=eq.new&created_at=lt.${new Date(Date.now() - 60e3).toISOString()}&select=id&order=id.asc&limit=10`);
    const m = madrid().mins;
    const queued = m >= 9 * 60 && m < 21 * 60 ? await db("wa_option_picks?status=eq.queued&select=id&order=id.asc&limit=10") : [];
    const done = [];
    for (const p of [...old, ...queued]) done.push(await run(p.id));
    return json({ ok: true, stuck: stuck.length, done });
  }
  return json({ ok: true });
});
