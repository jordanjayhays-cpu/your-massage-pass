import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { makeHandler } from '../api/email-preferences.js';

const origin='https://book.massageclub.io';
const yes='a'.repeat(43), no='b'.repeat(43);
const hash=x=>createHash('sha256').update(x).digest('hex');
function setup(){
  let choice, expired=false;
  const calls=[];
  const h=makeHandler({persist:async(token,c)=>{
    const d = hash(token);
    calls.push([d,c]);
    if(expired||d!==hash(c==='yes'?yes:no))return 'invalid';
    if(c==='yes'&&choice==='no')return 'declined';
    choice=c; return c;
  }});
  async function req(method,body,header={}){
    const headers={}; let status,value;
    const res={setHeader:(k,v)=>headers[k.toLowerCase()]=v,status:s=>{status=s;return res;},send:x=>{value=x;},json:x=>{value=x;}};
    await h({method,body,headers:{origin,'content-type':'application/json',...header}},res);
    return {status,value,headers};
  }
  return {req,calls,expire:()=>expired=true};
}
test('GET and HEAD are read-only and disallow caching and framing',async()=>{
  const {req,calls}=setup();
  const g=await req('GET',{choice:'yes',token:yes});
  assert.equal(g.status,200);assert.match(g.headers['cache-control'],/no-store/);
  assert.match(g.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.match(g.headers['content-security-policy'],/img-src 'self'/);
  assert.match(g.value,/<h1>One last step\.<\/h1>/);
  assert.match(g.value,/Your choice does not affect booking emails or WhatsApp messages\./);
  assert.equal((await req('HEAD')).value,'');
  assert.equal((await req('PUT')).status,405);assert.deepEqual(calls,[]);
});
for(const [choice,token] of [['yes',yes],['no',no]]){
 test('page renders and only an explicit click submits '+choice,async()=>{
  const {req,calls}=setup();
  const {value}=await req('GET');
  let clicked;const status={};const button={addEventListener:(name,cb)=>{assert.equal(name,'click');clicked=cb;}};
  vm.runInNewContext(value.match(/<script[^>]*>([\s\S]+?)<\/script>/)[1],{
    document:{getElementById:id=>id==='status'?status:button},
    location:{hash:'#'+choice+'.'+token,pathname:'/email-preferences'},
    history:{replaceState:(_a,_b,path)=>assert.equal(path,'/email-preferences')},
    fetch:async(path,options)=>{
      assert.equal(path,'/email-preferences');
      const r=await req(options.method,options.body);
      return {ok:r.status===200,status:r.status,json:async()=>r.value};
    }
  });
  assert.equal(calls.length,0);
  assert.match(button.textContent,choice==='yes'?/yes/:/no/);
  await clicked();
  assert.deepEqual(calls,[[hash(token),choice]]);assert.match(status.textContent,/^Saved/);
 });
}
test('invalid input, cross-site posts, extra fields and non-JSON do not reach storage',async()=>{
  const {req,calls}=setup();
  assert.equal((await req('POST',{choice:'yes',token:yes},{origin:'https://example.com'})).status,403);
  assert.equal((await req('POST',{choice:'yes',token:yes},{'content-type':'text/plain'})).status,415);
  for(const body of [{choice:'yes',token:'bad'},{choice:'yes',token:yes,email:'fake@example.com'},{choice:'withdraw',token:yes},null]){
    assert.equal((await req('POST',body)).status,400);
  }
  assert.equal(calls.length,0);
});
test('a Yes token cannot be repurposed as No and expired links are rejected',async()=>{
  const {req,expire}=setup();
  assert.equal((await req('POST',{choice:'no',token:yes})).status,410);
  expire();
  assert.equal((await req('POST',{choice:'yes',token:yes})).status,410);
});
test('retries are safe; a No confirmation overrides Yes, not the reverse',async()=>{
  const {req}=setup();
  for(const [choice,token] of [['yes',yes],['yes',yes],['no',no],['no',no]]){
    assert.deepEqual((await req('POST',{choice,token})).value,{saved:choice});
  }
  assert.equal((await req('POST',{choice:'yes',token:yes})).status,409);
});

test('Spanish invitations render and confirm in Spanish; changing the page language disables the link',async()=>{
  const stored=[];const fakeToken='s'.repeat(43);
  const handle=makeHandler({persist:async(...a)=>{stored.push(a);return a[1];}});
  async function req(method,url,body){
    let value,status;
    const res={setHeader(){},status(s){status=s;return this;},send(x){value=x;},json(x){value=x;}};
    await handle({method,url,body,headers:{origin,'content-type':'application/json'}},res);
    return {value,status};
  }
  const es=await req('GET','/email-preferences?lang=es');
  const en=await req('GET','/email-preferences');
  assert.match(es.value,/<html lang="es">/);
  assert.match(es.value,/Un último paso/);
  function open(source,hash){
    const button={addEventListener:(_event,fn)=>button.click=fn}; const status={};
    vm.runInNewContext(source.match(/<script[^>]*>([\s\S]+?)<\/script>/)[1],{
      document:{getElementById:x=>x==='status'?status:button},
      location:{hash,pathname:'/email-preferences'},history:{replaceState(){}},
      fetch:async(path,o)=>{const r=await req(o.method,path,o.body);return {ok:r.status===200,status:r.status,json:async()=>r.value};},
    });
    return {button,status};
  }
  const spanish=open(es.value,'#es.yes.'+fakeToken);
  assert.equal(spanish.button.textContent,'Sí, quiero recibir ofertas');
  assert.equal(typeof open(en.value,'#es.yes.'+fakeToken).button.click,'undefined');
  assert.equal(typeof open(es.value,'#yes.'+fakeToken).button.click,'undefined');
  assert.deepEqual(stored,[]);
  await spanish.button.click();
  assert.deepEqual(stored,[[fakeToken,'yes','es']]);
  assert.match(spanish.status.textContent,/Respuesta guardada/);
  const no=open(es.value,'#es.no.'+fakeToken);
  assert.equal(no.button.textContent,'No, gracias');
  await no.button.click();
  assert.deepEqual(stored[1],[fakeToken,'no','es']);
});
