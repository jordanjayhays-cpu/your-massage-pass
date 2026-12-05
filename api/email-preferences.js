import { randomBytes } from 'node:crypto';

const BOOK = 'https://book.massageclub.io';
const SUPABASE = (process.env.MC_EMAIL_CONSENT_SUPABASE_URL || 'https://jglftdstrowwckwqmpue.supabase.co').replace(/\/$/, '');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NOTICE = 'Would you like occasional offers from Massage Club by email? You can unsubscribe any time. Your choice does not affect booking emails or WhatsApp messages.';
const SUCCESS = new Set(['yes', 'no']);

function page(nonce) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Email preferences | Massage Club</title>
  <style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#eee5da;color:#302720;font:17px/1.5 system-ui,sans-serif}main{max-width:510px;margin:6vh auto;padding:32px;background:#fcf9f5;border-radius:20px}h1{font:36px Georgia,serif}button{background:#292019;color:#fff;border:0;border-radius:30px;padding:14px 24px;font:inherit;cursor:pointer}button:disabled{opacity:.55}a{color:#924322}.brand{color:#924322;text-transform:uppercase;letter-spacing:.18em}</style></head>
  <body><main><p class="brand">Massage Club</p><h1>Email preferences</h1><p>${NOTICE}</p><p id="status" role="status">Checking your link…</p><button id="confirm" type="button" disabled hidden>Confirm</button><p><a href="/privacy">Privacy</a> · <a href="mailto:support@massageclub.io">Contact us</a></p><noscript>JavaScript is required to confirm. Nothing has been saved.</noscript></main>
  <script nonce="${nonce}">(()=>{const m=/^#(yes|no)\\.([A-Za-z0-9_-]{43})$/.exec(location.hash);const s=document.getElementById('status');const b=document.getElementById('confirm');if(!m){s.textContent='This link is incomplete. No choice was saved.';return;}history.replaceState(null,'',location.pathname);const [,choice,token]=m;s.textContent=choice==='yes'?'Confirm that you want email offers.':'Confirm that you do not want email offers.';b.textContent=choice==='yes'?'Confirm yes, send me email offers':'Confirm no, thanks';b.hidden=false;b.disabled=false;b.addEventListener('click',async()=>{b.disabled=true;s.textContent='Saving…';try{const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({choice,token}),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});const j=await r.json();if(r.ok&&j.saved===choice){s.textContent=choice==='yes'?'Saved. You can unsubscribe any time.':'Saved. You won’t get email offers from this invitation.';b.hidden=true;return;}if(r.status===410||r.status===409){s.textContent='This link has expired or is no longer available. No change was made.';b.hidden=true;return;}}catch{}s.textContent='We could not confirm that your answer was saved. You can try again.';b.disabled=false;});})();</script></body></html>`;
}

async function saveChoice(token, choice) {
  const r = await fetch(SUPABASE + '/functions/v1/mc-email-offer-choice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify({ token, choice }),
  });
  const result = await r.json();
  if (r.ok && result.saved === choice) return choice;
  if (r.status === 409 && result.error === 'declined') return 'declined';
  if (r.status === 410 && result.error === 'invalid') return 'invalid';
  throw new Error('Email preference storage unavailable');
}

export function makeHandler({ persist = saveChoice, origin = BOOK } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method === 'GET' || req.method === 'HEAD') {
      const nonce = randomBytes(18).toString('base64');
      res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(req.method === 'HEAD' ? '' : page(nonce));
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, HEAD, POST');
      return res.status(405).json({ error: 'method' });
    }
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'origin' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'type' });
    let b = req.body;
    if (typeof b === 'string') {
      if (b.length > 200) return res.status(400).json({ error: 'invalid' });
      try { b = JSON.parse(b); } catch { return res.status(400).json({ error: 'invalid' }); }
    }
    if (!b || Array.isArray(b) || Object.keys(b).length !== 2 || !SUCCESS.has(b.choice) || typeof b.token !== 'string' || !TOKEN.test(b.token)) {
      return res.status(400).json({ error: 'invalid' });
    }
    let result;
    try { result = await persist(b.token, b.choice); }
    catch { return res.status(503).json({ error: 'unavailable' }); }
    if (result === b.choice) return res.status(200).json({ saved: b.choice });
    if (result === 'declined') return res.status(409).json({ error: 'declined' });
    if (result === 'invalid') return res.status(410).json({ error: 'invalid' });
    return res.status(503).json({ error: 'unavailable' });
  };
}

const previewHost = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL;
export default makeHandler({ origin: previewHost ? 'https://' + previewHost : BOOK });
