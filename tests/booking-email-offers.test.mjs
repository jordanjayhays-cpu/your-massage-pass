import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBookingOfferToken, makeHandler, notices } from '../supabase/functions/mc-booking-email-offers/handler.mjs';
const key = 'synthetic-only';
const now = 1800000000;
const origin = 'https://book.massageclub.io';
const token = await makeBookingOfferToken(key, 123, 'test@example.invalid', now);
function req(body, from = origin, method = 'POST') {
  return new Request(origin, {method, headers:{origin:from, 'content-type':'application/json'},
    ...(method === 'POST' ? {body:JSON.stringify(body)} : {})});
}
const base = {token, choice:'yes', language:'en'};
test('records only the exact bilingual text against the signed booking and email', async () => {
  for (const [language, choice] of [['es','yes'],['en','no']]) {
    const handler = makeHandler({key,url:'https://test.example',serviceKey:'synthetic',now:()=>now,
      fetcher:async (url, opts) => {
        assert.match(url, /rpc\/mc_record_booking_email_offer$/);
        const b = JSON.parse(opts.body);
        assert.equal(b.p_request_id, 123);
        assert.equal(b.p_email_digest, token.split('.')[2]);
        assert.equal(b.p_language, language);
        assert.equal(b.p_notice, notices[language]);
        assert.equal(b.p_choice, choice);
        return Response.json(choice);
      }});
    const r = await handler(req({...base, language, choice}));
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {saved:choice});
  }
});
test('refuses another origin, expired token, changed request and extra email field before writing', async () => {
  const forbid = () => { throw Error('unexpected write'); };
  const make = (timestamp=now) => makeHandler({key,url:'https://test.example',serviceKey:'synthetic',now:()=>timestamp,fetcher:forbid});
  for (const [r,status] of [
    [await make()(req(base,'https://other.example')),403],
    [await make(now + 1800)(req(base)),410],
    [await make()(req({...base,token:token.replace(/^123/, '124')})),410],
    [await make()(req({...base,email:'other@example.invalid'})),400],
    [await make()(req(base,origin,'GET')),405],
  ]) assert.equal(r.status,status);
  assert.equal(await makeBookingOfferToken(key, 123, '', now), null);
});
test('UI notice matches the recorded notice word for word, and no booking draft contains permission', () => {
  const html = readFileSync(new URL('../public/go.html', import.meta.url), 'utf8');
  const copy = [...html.matchAll(/mkHeading: "([^"]+)",\s+mkQ: "([^"]+)"/g)].map(m=>m[1]+' '+m[2]);
  assert.deepEqual(copy, [notices.en,notices.es]);
  assert.match(html,/const { mk: _previousOffersChoice, \.\.\.draft } = v\.S;/);
});
