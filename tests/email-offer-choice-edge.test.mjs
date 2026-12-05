import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeHandler } from '../supabase/functions/mc-email-offer-choice/handler.mjs';

const token = 'a'.repeat(43);
const valid = {token, choice:'yes'};
const req = (body, method='POST', type='application/json') => new Request('https://example.test/edge', {
  method, headers:{'content-type':type}, body:method==='POST'?JSON.stringify(body):undefined
});
function fixture(answer, status=200) {
 const calls=[];
 const handler=makeHandler({supabaseUrl:'https://example.test',serviceKey:'unit-test-secret',fetchImpl:async(url,init)=>{
   calls.push({url, data:JSON.parse(init.body)});
   return Response.json(answer,{status});
 }});
 return {handler,calls};
}
for(const choice of ['yes','no']){
 test('edge passes only a digest of the invitation to the database: '+choice,async()=>{
  const {handler,calls}=fixture(choice);
  const r=await handler(req({token,choice}));
  assert.deepEqual(await r.json(),{saved:choice});
  assert.equal(r.status,200);
  assert.deepEqual(calls,[{url:'https://example.test/rest/v1/rpc/mc_record_email_offer_choice',data:{
    p_digest:createHash('sha256').update(token).digest('hex'),p_choice:choice
  }}]);
 });
}
test('edge never writes on GET, arbitrary input, overlong body, or other content types',async()=>{
 const {handler,calls}=fixture('yes');
 for(const [request, expected] of [[req(null,'GET'),405],[req(valid,'POST','text/plain'),415],
  [req({...valid,email:'test@example.com'}),400],[req({...valid,token:'x'.repeat(400)}),400],[req({...valid,choice:'stop'}),400]]){
   assert.equal((await handler(request)).status,expected);
 }
 assert.equal(calls.length,0);
});
test('edge exposes only results verified by the database and fails closed',async()=>{
 for(const [answer, dbStatus, edgeStatus] of [['invalid',200,410],['declined',200,409],['no',200,503],['yes',500,503]]){
  assert.equal((await fixture(answer,dbStatus).handler(req(valid))).status,edgeStatus);
 }
});

test('Spanish proof cannot be reused under the legacy English digest',async()=>{
 const {handler,calls}=fixture('yes');
 assert.equal((await handler(req({...valid,language:'es'}))).status,200);
 assert.equal((await handler(req(valid))).status,200);
 assert.equal(calls[0].data.p_digest,createHash('sha256').update('mc-email-consent/es/v1:'+token).digest('hex'));
 assert.equal(calls[1].data.p_digest,createHash('sha256').update(token).digest('hex'));
 assert.notEqual(calls[0].data.p_digest,calls[1].data.p_digest);
 assert.equal((await handler(req({...valid,language:'xx'}))).status,400);
});
