import { randomBytes } from 'node:crypto';
import { CONSENT_COPY } from '../lib/email-offer-consent-copy.js';

const BOOK = 'https://book.massageclub.io';
const SUPABASE = (process.env.MC_EMAIL_CONSENT_SUPABASE_URL || 'https://jglftdstrowwckwqmpue.supabase.co').replace(/\/$/, '');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const SUCCESS = new Set(['yes', 'no']);

function page(nonce, language) {
  const c = CONSENT_COPY[language];
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${c.title} | Massage Club</title>
  <style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px 16px;background:#eee4d9;color:#33251e;font-family:system-ui,sans-serif}.card{width:min(100%,500px);background:#fffaf4;border:1px solid #e8d5c6;border-radius:26px;box-shadow:0 18px 48px #562b1615;overflow:hidden}.mast{display:flex;align-items:center;gap:14px;padding:24px 32px;background:radial-gradient(ellipse at 98% 0%,#a3472d,#7c311d 77%);color:#fff3e8}.mast img{width:37px;height:37px;border:1px solid #f4cfaf80;border-radius:50%}.mast p{margin:0;font:19px Georgia,serif;letter-spacing:.18em}.body{padding:32px}.eyebrow{margin:0 0 11px;color:#8e3924;text-transform:uppercase;letter-spacing:.15em;font-size:12px;font-weight:700}h1{font:clamp(34px,8vw,48px)/1.02 Georgia,serif;letter-spacing:-.03em;margin:0 0 18px}.copy{font-size:16px;line-height:1.55;margin:0 0 20px;color:#45352c}.status{line-height:1.5;font-size:14px;color:#69554a;margin:0 0 16px}.confirm{width:100%;padding:14px 18px;border:1px solid #87341d;border-radius:14px;background:#923b23;color:#fffaf4;font:650 16px/1.35 system-ui,sans-serif;cursor:pointer}.confirm:hover{background:#79301e}.confirm:disabled{opacity:.55;cursor:default}.confirm:focus-visible{outline:2px solid #513326;outline-offset:3px}.confirm[hidden]{display:none}.foot{border-top:1px solid #ecded3;margin-top:25px;padding-top:17px;font-size:13px;color:#69554a}.foot a{color:#87341d}@media(max-width:440px){.mast{padding:20px 24px}.body{padding:24px}}</style></head>
  <body><main class="card"><header class="mast"><img src="/brand/mc-avatar-terracotta.png" alt="" width="37" height="37"><p>MASSAGE CLUB</p></header>
  <section class="body"><p class="eyebrow">${c.title}</p><h1>${c.heading}</h1><p class="copy">${c.notice}</p>
  <p id="status" class="status" role="status">${c.checking}</p><button class="confirm" id="confirm" type="button" disabled hidden>${c.confirm}</button>
  <footer class="foot"><a href="/privacy">${c.privacy}</a> · <a href="mailto:support@massageclub.io">${c.contact}</a></footer>
  <noscript>${c.noScript}</noscript></section></main>
  <script nonce="${nonce}">(()=>{
    const language=${JSON.stringify(language)};const c=${JSON.stringify(c)};
    const rx=language==='es'?/^#es\\.(yes|no)\\.([A-Za-z0-9_-]{43})$/:/^#(yes|no)\\.([A-Za-z0-9_-]{43})$/;
    const m=rx.exec(location.hash);const s=document.getElementById('status');const b=document.getElementById('confirm');
    if(!m){s.textContent=c.incomplete;return;}
    history.replaceState(null,'',location.pathname+(language==='es'?'?lang=es':''));
    const [,choice,token]=m;s.textContent=c.instruction[choice];b.textContent=c.button[choice];b.hidden=false;b.disabled=false;
    b.addEventListener('click',async()=>{b.disabled=true;s.textContent=c.saving;try{
      const payload=language==='es'?{choice,token,language}:{choice,token};
      const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
      const j=await r.json();if(r.ok&&j.saved===choice){s.textContent=c.saved[choice];b.hidden=true;return;}
      if(r.status===410||r.status===409){s.textContent=c.expired;b.hidden=true;return;}
    }catch{}s.textContent=c.retry;b.disabled=false;});})();</script></body></html>`;
}

async function saveChoice(token, choice, language) {
  const r = await fetch(SUPABASE + '/functions/v1/mc-email-offer-choice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify(language === 'es' ? { token, choice, language } : { token, choice }),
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
      res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(req.method === 'HEAD' ? '' : page(nonce, new URLSearchParams((req.url || '').split('?')[1] || '').get('lang') === 'es' ? 'es' : 'en'));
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
    if (!b || Array.isArray(b) || Object.keys(b).length !== (b.language === 'es' ? 3 : 2) || !SUCCESS.has(b.choice) || typeof b.token !== 'string' || !TOKEN.test(b.token)) {
      return res.status(400).json({ error: 'invalid' });
    }
    let result;
    try { result = await persist(b.token, b.choice, b.language === 'es' ? 'es' : 'en'); }
    catch { return res.status(503).json({ error: 'unavailable' }); }
    if (result === b.choice) return res.status(200).json({ saved: b.choice });
    if (result === 'declined') return res.status(409).json({ error: 'declined' });
    if (result === 'invalid') return res.status(410).json({ error: 'invalid' });
    return res.status(503).json({ error: 'unavailable' });
  };
}

const previewHost = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL;
export default makeHandler({ origin: previewHost ? 'https://' + previewHost : BOOK });
