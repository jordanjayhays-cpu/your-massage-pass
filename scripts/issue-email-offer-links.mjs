import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CONSENT_COPY } from '../lib/email-offer-consent-copy.js';

const language = process.env.MC_PERMISSION_LANG || 'en';
if (language !== 'en' && language !== 'es') throw Error('Unsupported invitation language.');

const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) throw Error('Set SUPABASE_SERVICE_ROLE_KEY in a private environment.');
const endpoint = 'https://jglftdstrowwckwqmpue.supabase.co/rest/v1/mc_email_offer_invites';
const base = process.env.MC_PERMISSION_ORIGIN || 'https://book.massageclub.io';
const url = new URL(base);
if (url.origin !== base || (url.hostname !== 'book.massageclub.io' && !url.hostname.endsWith('.vercel.app')) || url.protocol !== 'https:') throw Error('Invalid origin.');
const emails = readFileSync(0,'utf8').trim().split(/\r?\n/).map(x=>x.trim().toLowerCase());
if (!emails.length || emails.length>10 || new Set(emails).size!==emails.length || emails.some(x=>x.length>254||!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x))) throw Error('Enter 1–10 distinct eligible emails on stdin, one per line.');
const pairs = emails.map(email => ({email, yes:randomBytes(32).toString('base64url'), no:randomBytes(32).toString('base64url')}));
const digest = token => createHash('sha256').update(language === 'es' ? 'mc-email-consent/es/v1:' + token : token).digest('hex');
const res = await fetch(endpoint,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=minimal'},signal:AbortSignal.timeout(10000),body:JSON.stringify(pairs.map(x=>({email:x.email,yes_digest:digest(x.yes),no_digest:digest(x.no),notice:CONSENT_COPY[language].notice})))});
if(!res.ok) throw Error('No links printed: invitation insert failed ('+res.status+'). Check for existing invitations before retrying.');
const linkBase = base + (language === 'es' ? '/email-preferences?lang=es#es.' : '/email-preferences#');
console.log(JSON.stringify(pairs.map(x=>({email:x.email,yes:linkBase+'yes.'+x.yes,no:linkBase+'no.'+x.no})),null,2));
