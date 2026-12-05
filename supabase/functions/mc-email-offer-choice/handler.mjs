const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const reply = (status, body) => Response.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff'
} });

async function readJson(req) {
  const reader = req.body?.getReader();
  if (!reader) throw Error('missing');
  const bytes = new Uint8Array(256);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) throw Error('large');
      bytes.set(value, length);
      length += value.byteLength;
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
}

export function makeHandler({ supabaseUrl, serviceKey, fetchImpl = fetch }) {
  return async function handle(req) {
    // The unguessable, expiring, choice-specific invitation is the credential.
    // No browser CORS, cookies, or ability to pass an email/booking identifier.
    if (req.method !== 'POST') return reply(405, { error: 'method' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')) {
      return reply(415, { error: 'type' });
    }
    let b;
    try { b = await readJson(req); } catch { return reply(400, { error: 'invalid' }); }
    if (!b || Array.isArray(b) || Object.keys(b).length !== (b.language === 'es' ? 3 : 2) ||
      (b.choice !== 'yes' && b.choice !== 'no') ||
      typeof b.token !== 'string' || !TOKEN.test(b.token)) {
      return reply(400, { error: 'invalid' });
    }
    if (!supabaseUrl || !serviceKey) return reply(503, { error: 'unavailable' });
    const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(b.language === 'es' ? 'mc-email-consent/es/v1:' + b.token : b.token));
    const digest = Array.from(new Uint8Array(data), x => x.toString(16).padStart(2, '0')).join('');
    try {
      const r = await fetchImpl(supabaseUrl + '/rest/v1/rpc/mc_record_email_offer_choice', {
        method: 'POST',
        signal: AbortSignal.timeout(4000),
        headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_digest: digest, p_choice: b.choice }),
      });
      if (!r.ok) return reply(503, { error: 'unavailable' });
      const value = await r.json();
      if (value === b.choice) return reply(200, { saved: b.choice });
      if (value === 'declined') return reply(409, { error: 'declined' });
      if (value === 'invalid') return reply(410, { error: 'invalid' });
    } catch { /* Do not log request content, tokens, or service credentials. */ }
    return reply(503, { error: 'unavailable' });
  };
}
