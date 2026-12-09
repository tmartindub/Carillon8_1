import test from 'node:test';
import assert from 'node:assert/strict';
import {handleEmail} from './gateway.js';

class Storage{
  data=new Map();tail=Promise.resolve();
  async get(key){return structuredClone(this.data.get(key));}
  async put(key,value){this.data.set(key,structuredClone(value));}
  async transaction(action){
    const previous=this.tail;let release;this.tail=new Promise(resolve=>release=resolve);await previous;
    const snapshot=structuredClone(this.data);
    try{return await action(this);}catch(error){this.data=snapshot;throw error;}finally{release();}
  }
}
const environment=()=>({APP_ORIGIN:'https://tmartindub.github.io',GATEWAY_KEY:'test-key-'.repeat(8),
  SMTP_PASSWORD:'test-placeholder-never-used',SMTP_HOST:'smtp.gmail.com',SMTP_PORT:'465',
  SMTP_USER:'churchesite@gmail.com',SENDER_NAME:'Westminster Chimes',ALLOWED_RECIPIENTS:'recipient@example.org;other@example.org'});
const payload=(overrides={})=>({id:crypto.randomUUID(),kind:'report',createdAt:Date.now(),to:['recipient@example.org'],subject:'Carillon report',text:'The full report belongs in the email body.',...overrides});
function request(value,env,overrides={}){
  return new Request('https://gateway.example/send',{method:'POST',headers:{Origin:env.APP_ORIGIN,
    Authorization:'Bearer '+env.GATEWAY_KEY,'Content-Type':'application/json',...overrides.headers},body:JSON.stringify(value),...overrides});
}
async function check(value,{env=environment(),storage=new Storage(),send=async()=>{},...options}={}){
  const response=await handleEmail(request(value,env,options),env,storage,send);
  return {response,body:await response.json(),storage};
}

test('sends plain report text and acknowledges only after the SMTP operation resolves',async()=>{
  const value=payload();let calls=0;
  const {response,body}=await check(value,{send:async actual=>{calls++;assert.deepEqual(actual,value);assert.ok(!('attachments' in actual));}});
  assert.equal(calls,1);assert.equal(response.status,200);assert.deepEqual(body,{id:value.id,status:'sent'});
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://tmartindub.github.io');
});
test('lost responses and repeated requests do not send the same message again',async()=>{
  const storage=new Storage(),env=environment(),value=payload();let calls=0;
  const send=async()=>{calls++;};
  await check(value,{storage,env,send});const again=await check(value,{storage,env,send});
  assert.equal(calls,1);assert.equal(again.response.status,200);assert.equal(again.body.status,'sent');
});
test('a concurrently repeated request receives retry without a second SMTP attempt',async()=>{
  const storage=new Storage(),env=environment(),value=payload();let calls=0,release,started;
  const hasStarted=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
  const send=async()=>{calls++;started();await gate;};
  const first=check(value,{storage,env,send});await hasStarted;
  const second=await check(value,{storage,env,send});assert.equal(second.response.status,425);assert.equal(calls,1);
  release();assert.equal((await first).body.status,'sent');
});
test('reuse of an ID for different text is rejected',async()=>{
  const storage=new Storage(),env=environment(),value=payload();let calls=0;const send=async()=>{calls++;};
  await check(value,{storage,env,send});const result=await check({...value,text:'changed'},{storage,env,send});
  assert.equal(result.response.status,409);assert.equal(result.body.status,'failed');assert.equal(calls,1);
});
test('ambiguous SMTP outcomes are persisted and never automatically retried',async()=>{
  const storage=new Storage(),env=environment(),value=payload();let calls=0;
  const send=async()=>{calls++;throw Error('Lost server acknowledgment, includes no safe outcome');};
  assert.equal((await check(value,{storage,env,send})).body.status,'unknown');
  const again=await check(value,{storage,env,send});assert.equal(again.response.status,409);assert.equal(again.body.status,'unknown');assert.equal(calls,1);
});
test('a known connection failure is safe to retry under the same ID',async()=>{
  const storage=new Storage(),env=environment(),value=payload();let calls=0;
  const send=async()=>{calls++;if(calls===1){const failure=Error('Authentication unavailable');failure.deliveryStatus='retry';throw failure;}};
  assert.equal((await check(value,{storage,env,send})).response.status,503);
  assert.equal((await check(value,{storage,env,send})).body.status,'sent');assert.equal(calls,2);
});
test('a persisted interrupted send becomes uncertain, never a fresh attempt',async()=>{
  const storage=new Storage(),env=environment(),value=payload();let calls=0;
  await check(value,{storage,env,send:async()=>{calls++;}});
  const record=await storage.get('message:'+value.id);record.status='sending';record.startedAt=Date.now()-121000;await storage.put('message:'+value.id,record);
  assert.equal((await check(value,{storage,env,send:async()=>{calls++;}})).body.status,'unknown');assert.equal(calls,1);
});
test('authentication and website origin are required before any SMTP attempt',async()=>{
  const env=environment();let calls=0;const send=async()=>{calls++;};
  const missing=await handleEmail(new Request('https://gateway.example/send',{method:'POST'}),env,new Storage(),send);
  assert.equal(missing.status,401);
  const wrong=await check(payload(),{env,send,headers:{Origin:'https://other.example',Authorization:'Bearer '+env.GATEWAY_KEY,'Content-Type':'application/json'}});
  assert.equal(wrong.response.status,403);assert.equal(wrong.response.headers.get('Access-Control-Allow-Origin'),null);assert.equal(calls,0);
});
test('the health check is authenticated, does not send, and rejects missing configuration',async()=>{
  const env=environment();let calls=0;
  const health=()=>new Request('https://gateway.example/health',{headers:{Authorization:'Bearer '+env.GATEWAY_KEY}});
  const result=await handleEmail(health(),env,new Storage(),async()=>{calls++;});assert.equal(result.status,200);assert.deepEqual(await result.json(),{status:'ready'});
  delete env.SMTP_PASSWORD;assert.equal((await handleEmail(health(),env,new Storage())).status,503);assert.equal(calls,0);
});
test('grouped app-password configuration is accepted while whitespace-only passwords are rejected',async()=>{
  const env=environment();env.SMTP_PASSWORD='abcd efgh ijkl mnop';
  const health=()=>new Request('https://gateway.example/health',{headers:{Authorization:'Bearer '+env.GATEWAY_KEY}});
  assert.equal((await handleEmail(health(),env,new Storage())).status,200);
  env.SMTP_PASSWORD=' \t\r\n ';
  assert.equal((await handleEmail(health(),env,new Storage())).status,503);
});
test('CORS preflight allows only documented origin, headers and methods',async()=>{
  const env=environment();
  const preflight=method=>new Request('https://gateway.example/send',{method:'OPTIONS',headers:{Origin:env.APP_ORIGIN,'Access-Control-Request-Method':method,'Access-Control-Request-Headers':'authorization, content-type'}});
  const good=await handleEmail(preflight('POST'),env,new Storage());assert.equal(good.status,204);assert.equal(good.headers.get('Access-Control-Allow-Headers'),'Authorization, Content-Type');
  assert.equal((await handleEmail(preflight('DELETE'),env,new Storage())).status,403);
});
test('unapproved recipients, injected headers, arbitrary SMTP settings, and attachments are rejected',async()=>{
  let calls=0;const send=async()=>{calls++;};
  for(const value of [payload({to:['stranger@example.org']}),payload({to:['recipient@example.org\r\nBcc: stranger@example.org']}),
    payload({subject:'Report\r\nBcc: stranger@example.org'}),payload({attachments:[]}),payload({smtp_host:'attacker.example'}),payload({kind:'unknown'})]){
    assert.equal((await check(value,{send})).response.status,400);
  }
  assert.equal(calls,0);
});
test('recipient allowlisting is case-insensitive and duplicate addresses are collapsed',async()=>{
  const value=payload({to:['RECIPIENT@example.org','recipient@example.org']});let actual;
  const result=await check(value,{send:async message=>actual=message});assert.equal(result.response.status,200);assert.deepEqual(actual.to,['recipient@example.org']);
});
test('malformed JSON, oversized requests and oversized UTF-8 report bodies are rejected',async()=>{
  const env=environment(),headers={Authorization:'Bearer '+env.GATEWAY_KEY,'Content-Type':'application/json'};
  const invalid=await handleEmail(new Request('https://gateway.example/send',{method:'POST',headers,body:'{'}),env,new Storage());assert.equal(invalid.status,400);
  const large=await handleEmail(new Request('https://gateway.example/send',{method:'POST',headers,body:'x'.repeat(3*1024*1024+1)}),env,new Storage());assert.equal(large.status,413);
  assert.equal((await check(payload({text:'é'.repeat(1024*1024+1)}))).response.status,400);
});
test('old and future-dated messages and recipient lists over twenty are rejected',async()=>{
  for(const value of [payload({createdAt:Date.now()-8*86400000}),payload({createdAt:Date.now()+600000}),payload({to:Array(21).fill('recipient@example.org')})])
    assert.equal((await check(value)).response.status,400);
});
test('the per-minute sending cap rejects new messages and preserves safe retry status',async()=>{
  const storage=new Storage(),env=environment();let calls=0;
  // Seed the current bucket so the test never depends on crossing a clock minute.
  await storage.put('rate:minute:'+Math.floor(Date.now()/60000),10);
  const result=await check(payload(),{storage,env,send:async()=>{calls++;}});
  assert.equal(result.response.status,429);assert.equal(result.body.status,'retry');assert.equal(calls,0);
});
