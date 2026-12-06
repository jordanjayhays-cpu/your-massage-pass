const text = new TextEncoder();
const origins = new Set(['https://book.massageclub.io', 'https://massageclub.io', 'https://www.massageclub.io']);
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const time = () => Math.floor(Date.now() / 1000);
const bytes = s => Uint8Array.from(s.match(/../g), h => parseInt(h, 16));
const hex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
const importKey = key => crypto.subtle.importKey('raw', text.encode(key), {name:'HMAC', hash:'SHA-256'}, false, ['sign', 'verify']);
export const notices = Object.freeze({
  en: 'Want a better deal on your next massage? Get occasional emails with offers we find from Madrid studios. We do the calling around. Unsubscribe anytime.',
  es: '¿Quieres una mejor oferta para tu próximo masaje? Recibe correos ocasionales con ofertas que encontramos en estudios de Madrid. Nosotros nos encargamos de llamar. Puedes darte de baja cuando quieras.'
});
export async function makeBookingOfferToken(key, id, email, now = time()) {
  if (!key || !Number.isSafeInteger(Number(id)) || Number(id) <= 0 ||
      typeof email !== 'string' || email.length > 200 || !emailPattern.test(email)) return null;
  const digest = hex(await crypto.subtle.digest('SHA-256', text.encode(email.trim().toLowerCase())));
  const part = `${Number(id)}.${now + 1800}.${digest}`;
  return part + '.' + hex(await crypto.subtle.sign('HMAC', await importKey(key), text.encode('mc-booking-email-v1:' + part)));
}
export function makeHandler({ key, url, serviceKey, fetcher = fetch, now = time }) {
  return async request => {
    const origin = request.headers.get('origin') || '';
    const allowed = origins.has(origin);
    const headers = {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', Vary:'Origin',
      ...(allowed ? {'Access-Control-Allow-Origin':origin, 'Access-Control-Allow-Methods':'POST, OPTIONS',
        'Access-Control-Allow-Headers':'Content-Type'} : {})};
    const reply = (status, data) => Response.json(data, {status, headers});
    if (!allowed) return reply(403, {error:'origin'});
    if (request.method === 'OPTIONS') return new Response(null, {status:204, headers});
    if (request.method !== 'POST') return reply(405, {error:'method'});
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return reply(415, {error:'type'});
    if (!key || !url || !serviceKey) return reply(503, {error:'unavailable'});
    let body;
    try {
      const reader = request.body?.getReader();
      if (!reader) throw Error();
      const buf = new Uint8Array(512);
      let offset = 0;
      try {
        for (;;) {
          const {value, done} = await reader.read();
          if (done) break;
          if (offset + value.length > buf.length) { await reader.cancel(); throw Error(); }
          buf.set(value, offset); offset += value.length;
        }
      } finally { reader.releaseLock(); }
      body = JSON.parse(new TextDecoder().decode(buf.subarray(0, offset)));
    } catch { return reply(400, {error:'invalid'}); }
    if (!body || Object.keys(body).length !== 3 || !['yes','no'].includes(body.choice) ||
        !Object.hasOwn(notices, body.language) || typeof body.token !== 'string') return reply(400, {error:'invalid'});
    const m = /^([1-9]\d{0,15})\.(\d{10})\.([0-9a-f]{64})\.([0-9a-f]{64})$/.exec(body.token);
    if (!m || !Number.isSafeInteger(Number(m[1])) || Number(m[2]) <= now()) return reply(410, {error:'expired'});
    const part = m.slice(1,4).join('.');
    if (!await crypto.subtle.verify('HMAC', await importKey(key), bytes(m[4]), text.encode('mc-booking-email-v1:' + part))) {
      return reply(410, {error:'expired'});
    }
    try {
      const r = await fetcher(url + '/rest/v1/rpc/mc_record_booking_email_offer', {
        method:'POST', signal:AbortSignal.timeout(5000),
        headers:{apikey:serviceKey, Authorization:'Bearer ' + serviceKey, 'Content-Type':'application/json'},
        body: JSON.stringify({p_request_id:Number(m[1]), p_email_digest:m[3], p_choice:body.choice,
          p_language:body.language, p_notice:notices[body.language]})
      });
      if (r.ok) {
        const value = await r.json();
        if (value === body.choice) return reply(200, {saved:value});
        if (value === 'conflict') return reply(409, {error:'already_saved'});
        if (value === 'invalid') return reply(410, {error:'expired'});
      }
    } catch { /* No request bodies or tokens in logs. */ }
    return reply(503, {error:'unavailable'});
  };
}
