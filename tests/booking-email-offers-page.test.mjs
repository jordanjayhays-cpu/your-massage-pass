import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../public/go.html', import.meta.url), 'utf8');
for (const [language, choice, token, failedSave] of [
  ['en', 'yes', true, false], ['es', 'no', true, true], ['en', null, false, false], ['es', null, true, false],
]) {
  test(`request confirmation: ${language}, ${choice || 'skips'}, token=${token}, retry=${failedSave}`, async () => {
    const lead = [], writes = [];
    let invalid = null;
    const dom = new JSDOM(html, {
      url: 'https://book.massageclub.io/reserve?nt=1&lang=' + language,
      runScripts: 'dangerously',
      beforeParse(w) {
        w.scrollTo = () => {};
        w.AbortSignal = AbortSignal;
        w.localStorage.setItem('mc_consent', language === 'en' ? 'granted' : 'declined');
        w.IntersectionObserver = class {
          constructor(callback) { this.callback = callback; }
          observe() { this.callback([{intersectionRatio:1}]); }
          disconnect() {}
        };
        w.matchMedia = () => ({matches:false,addEventListener() {}});
        w.sessionStorage.setItem('mc_req_v1', JSON.stringify({
          v:1, cur:4,
          S:{massage:'Swedish',day:'Flexible',times:['12:00'],area:'Madrid',mk:'yes'},
          f:{name:'Example Person',email:'example@example.com'},
        }));
        w.addEventListener('error', e => { invalid ??= e.error || Error(e.message); });
        w.fetch = async (url, opts) => {
          if (url.endsWith('/functions/v1/lead')) {
            lead.push(JSON.parse(opts.body));
            return Response.json({ok:true,id:123,...(token?{email_offer_token:'synthetic'}:{})});
          }
          if (url.endsWith('/functions/v1/mc-booking-email-offers')) {
            writes.push(JSON.parse(opts.body));
            if (failedSave && writes.length === 1) return Response.json({error:'unavailable'},{status:503});
            return Response.json({saved:writes.at(-1).choice});
          }
          return Response.json({});
        };
      },
    });
    try {
      const d = dom.window.document;
      const flush = () => new Promise(resolve => setTimeout(resolve, 20));
      const form = d.getElementById('youForm');
      form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
      await flush();
      assert.ifError(invalid);
      assert.equal(lead.length,1);
      assert.equal(lead[0].email_offer_choice_v1,true);
      assert.equal(lead[0].choice,undefined);
      assert.ok(d.querySelector('[data-s=done].on'));
      assert.equal(d.getElementById('mkCard').hidden,!token);
      assert.equal(writes.length,0);
      const events = () => Array.from(dom.window.__mcTrack).filter(e => e.event?.startsWith('req_email_offers_')).map(e => e.event);
      assert.deepEqual(events(), language === 'en' && token ? ['req_email_offers_seen'] : []);
      if (choice) {
        const button = d.querySelector('[data-mk='+choice+']');
        button.click();
        await flush();
        if (failedSave) {
          assert.match(d.getElementById('mkStatus').textContent,/Tu solicitud ya está enviada/);
          assert.equal(d.querySelector('[data-mk=yes]').disabled,true);
          button.click();
          await flush();
        }
        assert.equal(d.getElementById('mkBtns').hidden,true);
        assert.equal(writes.length,failedSave?2:1);
        assert.deepEqual(writes.at(-1),{choice,language,token:'synthetic'});
        assert.equal(lead.length,1);
        assert.deepEqual(events(), language === 'en' ? [
          'req_email_offers_seen','req_email_offers_yes_tap','req_email_offers_yes_saved',
        ] : []);
      }
    } finally { dom.window.close(); }
  });
}
