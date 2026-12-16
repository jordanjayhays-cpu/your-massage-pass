// Adapt the independently deployed lead entrypoint without checking production
// source into the public repo. Pass the reviewed, locally exported index.ts.
import { readFileSync } from 'node:fs';
const path = process.argv[2];
if (!path) throw Error('Pass the exported lead entrypoint.');
const original = readFileSync(path, 'utf8');
const anchor = '  return json({ ok: true, id: saved?.id ?? null });';
if (original.split(anchor).length !== 2 || original.includes('makeBookingOfferToken')) throw Error('Lead entrypoint changed; review manually.');
const patched = `  const id = saved?.id ?? null;
  let emailOfferToken: string | null = null;
  if (b.email_offer_choice_v1 === true && source.startsWith("go-page-") && email) {
    try { emailOfferToken = await makeBookingOfferToken(svc, id, email); }
    catch { /* Never fail a saved booking because its optional token failed. */ }
  }
  return json({ ok: true, id, ...(emailOfferToken ? { email_offer_token: emailOfferToken } : {}) });`;
process.stdout.write('import { makeBookingOfferToken } from "./handler.mjs";\n' + original.replace(anchor, patched));
