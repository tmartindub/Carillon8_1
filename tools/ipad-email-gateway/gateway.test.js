import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {spawnSync} from 'node:child_process';
import {handleEmail,sendGmail} from './gateway.js';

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

test('authenticated operator-managed delivery accepts edited recipients without a server allowlist',async()=>{
  const env={...environment(),RECIPIENT_POLICY:'operator-managed'};delete env.ALLOWED_RECIPIENTS;
  const value=payload({to:['new.person@example.net','NEW.PERSON@example.net','second@example.com']});
  const storage=new Storage();let calls=0,actual;
  const send=async message=>{calls++;actual=message;};
  const first=await check(value,{env,storage,send});
  assert.equal(first.response.status,200);assert.deepEqual(actual.to,['new.person@example.net','second@example.com']);
  assert.equal((await check(value,{env,storage,send})).body.status,'sent');assert.equal(calls,1);
});

test('operator-managed recipients do not bypass access keys, origin checks or recipient validation',async()=>{
  const env={...environment(),RECIPIENT_POLICY:'operator-managed'};delete env.ALLOWED_RECIPIENTS;
  let calls=0;const send=async()=>{calls++;};
  const wrongKey=await check(payload({to:['new@example.net']}),{env,send,headers:{Origin:env.APP_ORIGIN,Authorization:'Bearer incorrect-key','Content-Type':'application/json'}});
  assert.equal(wrongKey.response.status,401);
  const wrongOrigin=await check(payload({to:['new@example.net']}),{env,send,headers:{Origin:'https://other.example',Authorization:'Bearer '+env.GATEWAY_KEY,'Content-Type':'application/json'}});
  assert.equal(wrongOrigin.response.status,403);
  for(const value of [payload({to:['not-an-address']}),payload({to:['new@example.net\r\nBcc:other@example.net']}),
    payload({to:Array(21).fill('new@example.net')}),payload({subject:'Report\r\nBcc:other@example.net'}),payload({attachments:[]})])
    assert.equal((await check(value,{env,send})).response.status,400);
  assert.equal(calls,0);
});

test('operator-managed delivery preserves the UTC-day attempt cap',async()=>{
  const env={...environment(),RECIPIENT_POLICY:'operator-managed'};delete env.ALLOWED_RECIPIENTS;
  const storage=new Storage();let calls=0;
  await storage.put('rate:day:'+new Date().toISOString().slice(0,10),100);
  const result=await check(payload({to:['new@example.net']}),{env,storage,send:async()=>{calls++;}});
  assert.equal(result.response.status,429);assert.equal(result.body.status,'retry');assert.equal(calls,0);
});

test('legacy allowlist mode remains explicit and unknown policies fail closed',async()=>{
  const value=payload({to:['new@example.net']});let calls=0;const send=async()=>{calls++;};
  assert.equal((await check(value,{env:{...environment(),RECIPIENT_POLICY:'allowlist'},send})).response.status,400);
  assert.equal((await check(value,{env:{...environment(),RECIPIENT_POLICY:'unrecognized'},send})).response.status,503);
  assert.equal(calls,0);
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

test('SMTP composition sends a formatted daily report with the exact plain-text fallback and no attachment MIME parts',async()=>{
  // Exercise the pinned package's real MIME generator; replace only its socket API.
  const require=createRequire(import.meta.url),entry=require.resolve('@workermailer/smtp'),directory=dirname(entry);
  const core=join(directory,readdirSync(directory).find(name=>/^mailer-.+\.js$/.test(name)));
  const coreExports={},packageExports={};
  runInNewContext(readFileSync(core,'utf8'),{exports:coreExports,require:specifier=>{
    assert.equal(specifier,'cloudflare:sockets');return {connect(){throw Error('A MIME test must never connect to SMTP.');}};
  },TextEncoder,TextDecoder,crypto,btoa,atob,setTimeout,clearTimeout,console});
  runInNewContext(readFileSync(entry,'utf8'),{exports:packageExports,require:specifier=>{
    assert.match(specifier,/^\.\/mailer-.+\.js$/);return coreExports;
  }});
  const env=environment();env.SMTP_PASSWORD='abcd efgh ijkl mnop';
  const value=payload({text:['CARILLON BELLS — DAILY REPORT','O\'Brien & Example Church','12/8/2026, 8:45:00 AM','',"── Today's schedule ──",
    '07:00:00 | Café & bells <img src=x onerror="send()"> | Daily | ×2','',
    '── Administration — last 10 entries ──','12/8/2026 · Admin: O\'Brien changed "time".','',
    '── Activity log — last 20 entries ──','12/8/2026 · Started Café & bells','.Literal &amp; remains literal.'].join('\n')});
  let options,connection,wire,closed=false;
  await sendGmail(value,env,{LogLevel:{NONE:4},WorkerMailer:{connect:async settings=>{
    connection=settings;return {send:async message=>{options=message;wire=new packageExports.Email(message).getEmailData();},
      close:async()=>{closed=true;throw Error('A failed QUIT after acceptance must not cause another send.');}};
  }}});
  assert.equal(options.text,value.text);assert.ok(!('attachments' in options));assert.equal(closed,true);
  assert.equal(connection.secure,true);assert.equal(connection.startTls,false);assert.equal(connection.port,465);
  assert.equal(connection.credentials.password,'abcdefghijklmnop');assert.equal(connection.logLevel,4);
  assert.match(options.html,/font-family:Arial,Helvetica,sans-serif/);assert.match(options.html,/font-size:18px/);
  assert.doesNotMatch(options.html,/font-weight:bold/);
  for(const tag of options.html.match(/<(?:h1|h2|th|td|li)\b[^>]*>/g)||[])assert.match(tag,/font-weight:normal/);
  assert.match(options.html,/line-height:1\.5/);assert.match(options.html,/&lt;img src=x onerror=&quot;send\(\)&quot;&gt;/);
  assert.match(options.html,/<h1[^>]*>Westminster Chimes and Carillon Bells — Daily Report<\/h1>/);
  assert.match(options.html,/<table\b/);assert.equal((options.html.match(/<th scope="col"/g)||[]).length,4);
  for(const label of ['Time','Song','Playlist','Repeats'])assert.match(options.html,new RegExp('<th[^>]*>'+label+'<\\/th>'));
  assert.match(options.html,/<td[^>]*>07:00:00<\/td>/);assert.match(options.html,/<td[^>]*>×2<\/td>/);
  assert.equal((options.html.match(/<ol\b/g)||[]).length,1);assert.equal((options.html.match(/<ul\b/g)||[]).length,1);
  const activity=options.html.split('>Activity Log — Last 20 Entries</h2>')[1];
  assert.match(activity,/^<ul style="[^"]*list-style:none;padding:0;/);assert.doesNotMatch(activity,/<ol\b/);
  assert.equal((options.html.match(/<li\b/g)||[]).length,3);
  assert.match(options.html,/O&#39;Brien/);assert.match(options.html,/Literal &amp;amp; remains literal/);
  assert.doesNotMatch(options.html,/<img\b|<script\b/i);
  const parsed=spawnSync('C:\\Users\\marti\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe',['-c',
    "import sys,json,re\nfrom email.parser import BytesParser\nfrom email import policy\nraw=sys.stdin.buffer.read().removesuffix(b'\\r\\n.\\r\\n')\nraw=re.sub(br'(?m)^\\.\\.',b'.',raw)\nmessage=BytesParser(policy=policy.default).parsebytes(raw)\nparts=list(message.walk())\nprint(json.dumps({'plain':message.get_body(preferencelist=('plain',)).get_content(),'html':message.get_body(preferencelist=('html',)).get_content(),'leaf_types':[part.get_content_type() for part in parts if not part.is_multipart()],'filenames':[part.get_filename() for part in parts],'dispositions':[part.get_content_disposition() for part in parts],'attachments':len(list(message.iter_attachments())),'defects':[type(defect).__name__ for part in parts for defect in part.defects]}))"
  ],{input:wire,encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}});
  assert.equal(parsed.status,0,parsed.stderr);
  const decoded=JSON.parse(parsed.stdout);
  assert.deepEqual(decoded.leaf_types,['text/plain','text/html']);assert.deepEqual(decoded.defects,[]);
  assert.equal(decoded.attachments,0);assert.ok(decoded.filenames.every(value=>value===null));
  assert.ok(decoded.dispositions.every(value=>value!=='attachment'));
  assert.equal(decoded.plain.replace(/\r\n/g,'\n').trimEnd(),value.text.trimEnd());
  assert.equal(decoded.html.replace(/\r\n/g,'\n').trimEnd(),options.html.trimEnd());
});

test('client-supplied HTML remains rejected even when the gateway emits its own HTML alternative',async()=>{
  const result=await check(payload({html:'<img src=x onerror="attack()">'}));
  assert.equal(result.response.status,400);assert.equal(result.body.status,'failed');
});

test('test and alert bodies use escaped paragraphs without assuming daily-report structure',async()=>{
  const value=payload({kind:'alert',subject:'Alert <unsafe> & details',text:'First line <script>attack()</script>\nNext line\n\nSecond paragraph & details'});
  let options;
  await sendGmail(value,environment(),{LogLevel:{NONE:4},WorkerMailer:{connect:async()=>({send:async message=>{options=message;},close:async()=>{}})}});
  assert.equal(options.text,value.text);assert.match(options.html,/Alert &lt;unsafe&gt; &amp; details/);
  assert.match(options.html,/First line &lt;script&gt;attack\(\)&lt;\/script&gt;<br>Next line/);
  assert.equal((options.html.match(/<p\b/g)||[]).length,2);assert.doesNotMatch(options.html,/<table\b|<script\b/);
  assert.doesNotMatch(options.html,/<br>\s*[\r\n]/);
});

test('ambiguous schedule separators preserve the whole row, while log pipes remain whole entries',async()=>{
  const row='09:00:00 | Bell | Song | Playlist | ×1';
  const text=['CARILLON BELLS — DAILY REPORT','Church <unsafe>','12/8/2026','',"── Today's schedule ──",row,'',
    '── Administration — last 10 entries ──','Admin changed A | B; wrote ── Activity log — last 20 entries ── in a note.','',
    '── Activity log — last 20 entries ──','Started Bell | Song <unsafe>'].join('\n');
  let options;await sendGmail(payload({text}),environment(),{LogLevel:{NONE:4},WorkerMailer:{connect:async()=>({send:async value=>{options=value;},close:async()=>{}})}});
  assert.match(options.html,/<td colspan="4"[^>]*>09:00:00 \| Bell \| Song \| Playlist \| ×1<\/td>/);
  assert.equal((options.html.match(/<li\b/g)||[]).length,2);
  assert.match(options.html,/Started Bell \| Song &lt;unsafe&gt;<\/li>/);
  assert.match(options.html,/<h1[^>]*>Westminster Chimes and Carillon Bells — Daily Report<\/h1>/);
});

test('incomplete or duplicated report markers safely fall back without losing text',async()=>{
  const title='CARILLON BELLS — DAILY REPORT';
  for(const text of [title+'\nChurch\nDate\n\n── Today\'s schedule ──\nNo scheduled songs today.',
    [title,'Church','Date','',"── Today's schedule ──",'No scheduled songs today.','',
      '── Administration — last 10 entries ──','No administration entries recorded yet.','',
      '── Activity log — last 20 entries ──','── Administration — last 10 entries ──'].join('\n')]){
    let options;await sendGmail(payload({text}),environment(),{LogLevel:{NONE:4},WorkerMailer:{connect:async()=>({send:async value=>{options=value;},close:async()=>{}})}});
    assert.equal(options.text,text);assert.doesNotMatch(options.html,/<table\b/);
    assert.match(options.html,/No scheduled songs today\./);
  }
});
