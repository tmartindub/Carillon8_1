'use strict';
// Synthetic, isolated browser data only. All external requests are intercepted.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const server=http.createServer((req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(e,bytes)=>{res.writeHead(e?404:200,{'Content-Type':({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg'})[path.extname(file)]||'application/octet-stream'});res.end(e?'':bytes);});
});
function clock(initial){
  const NativeDate=Date;let wall=Number(sessionStorage.getItem('automation-clock'))||new NativeDate(initial).getTime(),mono=0;
  window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[wall]));}static now(){return wall;}};
  Object.defineProperty(performance,'now',{value:()=>mono});
  const interval=setInterval;window.setInterval=(f,ms,...args)=>ms===250?(window.testTick=f,0):interval(f,ms,...args);
  window.moveClock=value=>{wall=new NativeDate(value).getTime();mono+=16000;sessionStorage.setItem('automation-clock',String(wall));window.testTick();};
  window.pulse=()=>{mono+=16000;window.testTick();};
  HTMLMediaElement.prototype.play=function(){if(window.rejectNextPlay){window.rejectNextPlay=false;return Promise.reject(Error('Synthetic playback refusal'));}this.testPlaying=true;return Promise.resolve();};
  HTMLMediaElement.prototype.pause=function(){this.testPlaying=false;};
  Object.defineProperty(HTMLMediaElement.prototype,'paused',{get(){return !this.testPlaying;}});
}
async function ready(p){await p.locator('#offline').filter({hasText:'Ready to open offline'}).waitFor();}
async function state(p){return p.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original);const result={current:await ChurchStore.get(db,'profile','current'),daily:await ChurchStore.get(db,'profile','dailyMaintenance'),email:await ChurchStore.get(db,'profile','emailDelivery'),history:await ChurchStore.all(db,'history')};db.close();return result;});}
async function wait(p,test,label){let last;for(let i=0;i<200;i++){last=await state(p);if(test(last))return last;await p.waitForTimeout(25);}throw Error(label+' '+JSON.stringify(last));}
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const url='http://127.0.0.1:'+server.address().port+'/carillon-web/index.html';
 const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',args:['--no-sandbox']});
 const errors=[],requests=[],unexpected=[];let outcome='sent';
 async function open(initial,options={}){
  const c=await browser.newContext({viewport:{width:1024,height:768},timezoneId:'America/New_York'});await c.addInitScript(clock,initial);
  await c.route('https://**/*',async r=>{
   if(r.request().url()!=='https://automation.example.org/send'){unexpected.push(r.request().url());await r.abort();return;}
   const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json'};
   if(r.request().method()==='OPTIONS'){await r.fulfill({status:204,headers});return;}
   const body=r.request().postDataJSON();requests.push(body);
   if(outcome==='offline'){await r.abort('connectionreset');return;}
   await r.fulfill({status:outcome==='unknown'?409:outcome==='auth'?401:outcome==='failed'?400:200,headers,body:JSON.stringify({id:body.id,status:outcome==='auth'?'failed':outcome,message:['failed','auth'].includes(outcome)?'Synthetic rejection':undefined})});
  });
  const p=await c.newPage();p.on('pageerror',e=>errors.push(String(e)));await p.goto(url);await ready(p);
  await p.evaluate(async options=>{
   const db=await ChurchStore.open(ChurchStore.original),bytes=await(await fetch('test-chime.mp3')).arrayBuffer();
   for(const name of ['First song.mp3','Second song.mp3'])await ChurchStore.copyAudio(db,name.toLowerCase(),new File([bytes],name));
   const base={from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),group:'Daily List',playlist:'Daily List',times:[],repeats:1};
   const plan={name:'Automation regression',playlistVersion:1,logging:true,rules:[],windows:[],groups:[],songs:[{...base,path:'First song.mp3',repeats:3},{...base,path:'Second song.mp3'}],mail:{email_enabled:1,gateway_url:'https://automation.example.org',gateway_key:'automation-test-key-012345678901234567890',email_recipients:'alerts@example.org',morning_report_recipients:'morning@example.org',morning_time:'',...options.mail},...options.plan};
   await new Promise((ok,no)=>{const tx=db.transaction(['profile','history'],'readwrite'),s=tx.objectStore('profile');s.put({revision:1,plan},'current');s.delete('dailyMaintenance');s.delete('emailDelivery');s.delete('lastPlayback');tx.objectStore('history').clear();if(options.email)s.put(options.email,'emailDelivery');tx.oncomplete=ok;tx.onabort=()=>no(tx.error);});db.close();
  },options);await p.reload();await ready(p);return {c,p};
 }
 try{
  const {c,p}=await open('2026-12-10T12:00:00-05:00');
  await p.locator('#play').click();await p.waitForFunction(()=>document.querySelector('#log').textContent.includes('Played Song: First song'));
  await p.locator('audio').evaluate(e=>e.dispatchEvent(new Event('ended')));await p.waitForTimeout(50);
  await p.locator('audio').evaluate(e=>e.dispatchEvent(new Event('ended')));await p.waitForTimeout(50);
  await p.locator('audio').evaluate(e=>e.dispatchEvent(new Event('ended')));
  let saved=await wait(p,s=>s.history.filter(x=>x.includes('Played Song:')).length===3,'Each successful repeat needs one entry');
  assert(saved.history.every(x=>!/(Started |Finished )/.test(x)));
  assert(saved.history.filter(x=>x.includes('Played Song:')).every(x=>/^12\/10\/2026 12:00:00 - Played Song: First song$/.test(x)));
  // Two different names at exactly one millisecond expose random-key ordering regressions.
  await p.locator('.songRow').filter({hasText:'Second song'}).click();await p.locator('#play').click();await p.waitForFunction(()=>document.querySelector('#log').textContent.includes('Played Song: Second song'));await p.locator('#stopAudio').click();
  await wait(p,s=>s.history.some(x=>x.endsWith('Played Song: Second song')),'Second actual playback missing');
  await p.reload();await ready(p);
  const visible=await p.locator('#log li').allTextContents();assert(visible.find(x=>x.includes('Played Song:')).endsWith('Second song'),'Same-ms playback ordering changed after reload');
  assert.equal(await p.locator('#log').evaluate(e=>e.tagName),'UL');assert.equal(await p.locator('#log').evaluate(e=>getComputedStyle(e).listStyleType),'none');
  await p.evaluate(()=>{window.rejectNextPlay=true;});await p.locator('#play').click();await p.waitForTimeout(60);
  assert.equal((await state(p)).history.filter(x=>x.includes('Played Song:')).length,4,'Failed play claimed success');
  await p.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original);await new Promise((ok,no)=>{const tx=db.transaction('history','readwrite'),s=tx.objectStore('history');s.clear();for(let i=0;i<35;i++){const at=Date.now()-i*1000;s.put(new Date(at).toLocaleString()+' · Started Legacy '+i,at+'-a');s.put(new Date(at).toLocaleString()+' · Finished Legacy '+i,at+'-b');}tx.oncomplete=ok;tx.onabort=no;});db.close();});
  await p.reload();await ready(p);const legacy=await p.locator('#log li').allTextContents();assert.equal(legacy.length,35);assert(legacy.every(x=>x.includes('Played Song: Legacy')&&!x.includes('Finished')));
  await p.locator('nav [data-panel="reportsPanel"]').click();await p.locator('#reportPreview').evaluate(e=>e.open=true);await p.locator('#previewReport').click();await p.waitForFunction(()=>document.querySelector('#reportText').textContent.includes('Legacy 19'));
  const legacyReport=await p.locator('#reportText').textContent();assert.deepEqual([...legacyReport.matchAll(/Played Song: Legacy (\d+)/g)].map(m=>Number(m[1])),Array.from({length:20},(_,i)=>i));assert.equal((await state(p)).history.length,70,'Reading legacy activity rewrote stored history');
  await p.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original);await new Promise((ok,no)=>{const tx=db.transaction('history','readwrite'),s=tx.objectStore('history');s.clear();for(let i=0;i<1025;i++)s.put('Played Song: Capacity '+i,(Date.now()-2000+i)+'-test');tx.oncomplete=ok;tx.onabort=no;});db.close();});await p.reload();await ready(p);await p.waitForFunction(()=>document.querySelector('#log').children.length===1000);assert((await p.locator('#log li').first().textContent()).endsWith('Capacity 1024'));assert((await p.locator('#log li').last().textContent()).endsWith('Capacity 25'));
  await c.close();console.log('PASS actual manual/repeated playback once, canonical timestamps, rejected-play honesty, same-ms durable ordering, legacy filtering before20 and unnumbered UI.');

  const off=await open('2026-12-10T12:00:00-05:00',{plan:{logging:false}});
  await off.p.locator('#play').click();await off.p.locator('audio').evaluate(e=>e.dispatchEvent(new Event('ended')));await off.p.waitForTimeout(70);
  assert.equal((await state(off.p)).history.length,0);assert.equal(await off.p.locator('#lastPlayed').textContent(),'First song');await off.p.reload();await ready(off.p);assert.equal(await off.p.locator('#lastPlayed').textContent(),'First song');await off.c.close();
  console.log('PASS logging off suppresses activity without losing Last played across reload.');

  const maintenance=await open('2026-12-10T00:04:59-05:00',{plan:{songs:[{path:'First song.mp3',from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),group:'Custom season',playlist:'Daily List',times:['12:00:00'],repeats:1}],groups:[{name:'Custom season',start:'2020-01-01',end:'2099-12-31',time:'12:00:00'}]}}),d=maintenance.p;
  await d.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original),at=new Date('2026-12-09T12:00:00-05:00').getTime();await new Promise((ok,no)=>{const tx=db.transaction('history','readwrite'),s=tx.objectStore('history');['Played Song: Canonical yesterday','Started Legacy yesterday','Played Manual yesterday','Finished Legacy yesterday'].forEach((text,i)=>s.put(ChurchStore.activityText(text,at)||'12/09/2026 12:00:00 - Finished Legacy yesterday',at+'-'+i));tx.oncomplete=ok;tx.onabort=no;});db.close();});
  await d.evaluate(()=>{const sync=ChurchCalendar.sync;ChurchCalendar.sync=plan=>{window.observedPlan=plan;return sync(plan);};});
  await d.locator('#arm').click();
  // Keep the confirmation audio busy and enter quiet: neither gates daily sync.
  await d.evaluate(()=>{window.observedPlan.groups[0].time='13:00:00';window.observedPlan.rules=[{id:1,label:'Maintenance quiet',enabled:true,start:'00:00:00',end:'00:09:00',days:Array(7).fill(true)}];});
  await d.evaluate(()=>moveClock('2026-12-10T00:05:00-05:00'));
  saved=await wait(d,s=>s.daily?.scheduleDate==='2026-12-10','00:05 schedule sync did not complete during silence/busy');
  assert.deepEqual(saved.current.plan.songs[0].times,['13:00:00']);assert(saved.history.some(x=>x.includes('Daily schedule maintenance completed')));
  assert(saved.history.some(x=>x.includes('Total Songs played yesterday: 3')),'Yesterday count included Finished or omitted actual playback');assert.match(await d.locator('#today').textContent(),/13:00:00/);
  await d.locator('#arm').click();
  // Insert expired history after startup to prove the daily trim did real work.
  await d.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original);await new Promise((ok,no)=>{const tx=db.transaction('history','readwrite');tx.objectStore('history').put('Expired retained entry',String(Date.now()-31*86400000)+'-old');tx.objectStore('history').put('Recent retained entry',String(Date.now()-86400000)+'-recent');tx.oncomplete=ok;tx.onabort=no;});db.close();});
  await d.evaluate(()=>moveClock('2026-12-10T00:09:59-05:00'));assert((await state(d)).history.includes('Expired retained entry'));
  await d.evaluate(()=>moveClock('2026-12-10T00:10:00-05:00'));
  saved=await wait(d,s=>s.daily?.trimDate==='2026-12-10','00:10 trim did not run while Schedule paused');
  assert(!saved.history.includes('Expired retained entry'));assert(saved.history.includes('Recent retained entry'));
  await d.reload();await ready(d);await d.evaluate(()=>pulse());await d.waitForTimeout(80);
  saved=await state(d);assert.equal(saved.history.filter(x=>x.includes('Daily schedule maintenance completed')).length,1);assert.equal(saved.history.filter(x=>x.includes('Daily 30-day log trim completed')).length,1);
  await d.evaluate(()=>moveClock('2026-12-11T00:12:00-05:00'));
  saved=await wait(d,s=>s.daily?.trimDate==='2026-12-11','Next-day foreground trim catch-up missing');
  assert.equal(saved.daily.scheduleDate,'2026-12-10','Paused schedule was falsely marked synchronized');
  await d.locator('#arm').click();await d.evaluate(()=>pulse());
  await wait(d,s=>s.daily?.scheduleDate==='2026-12-11','Schedule enable did not catch up after 00:05');
  await d.locator('#arm').click();
  await d.evaluate(()=>{const put=IDBObjectStore.prototype.put;window.restoreDailyWrites=()=>IDBObjectStore.prototype.put=put;IDBObjectStore.prototype.put=function(value,key){const result=put.apply(this,arguments);if(key==='dailyMaintenance'){const tx=this.transaction;queueMicrotask(()=>tx.abort());}return result;};});
  await d.evaluate(()=>moveClock('2026-12-12T00:12:00-05:00'));
  await wait(d,s=>s.history.some(x=>x.includes('Daily maintenance failed:')),'Aborted maintenance lacked honest failure notice');
  saved=await state(d);assert.equal(saved.daily.trimDate,'2026-12-11');assert.equal(saved.history.filter(x=>x.includes('Daily 30-day log trim completed')).length,2);
  await d.evaluate(()=>{restoreDailyWrites();for(let i=0;i<5;i++)pulse();});
  await wait(d,s=>s.daily?.trimDate==='2026-12-12','Failed trim did not retry successfully');
  await maintenance.c.close();console.log('PASS exact 00:05/00:10 maintenance, actual group sync and retention, quiet/busy/paused gates, durable once/date, foreground catch-up and honest aborted-write retry.');

  // Start the settings save and timer callback in one browser task, so the
  // maintenance transaction is queued behind a save whose JS continuation has
  // not yet updated the in-memory plan/revision. It must use the committed pair.
  const race=await open('2026-12-15T00:09:59-05:00'),r=race.p;
  await r.locator('nav [data-panel="themePanel"]').click();
  await r.evaluate(()=>{const theme=document.querySelector('#theme');theme.value='Cobalt Harbor';theme.dispatchEvent(new Event('change'));moveClock('2026-12-15T00:10:00-05:00');});
  let raced=await wait(r,s=>s.daily?.trimDate==='2026-12-15'&&s.current.plan.theme==='Cobalt Harbor','Queued trim lost concurrent theme save');
  assert.equal(await r.locator('#theme').inputValue(),'Cobalt Harbor');
  assert.equal(await r.evaluate(()=>document.documentElement.style.getPropertyValue('--canvas')),'#BBD1F3');
  const themeRevision=raced.current.revision;
  await r.locator('#theme').selectOption('Emerald Glass');
  raced=await wait(r,s=>s.current.plan.theme==='Emerald Glass','Following theme save failed after maintenance race');assert.equal(raced.current.revision,themeRevision+1);
  await r.locator('#tab-fontsPanel').click();await r.locator('#fontFamily').selectOption('Georgia');await r.locator('#fontSize').selectOption('18');await r.locator('#checkFont').click();
  await r.evaluate(()=>{document.querySelector('#applyFont').click();moveClock('2026-12-16T00:10:00-05:00');});
  raced=await wait(r,s=>s.daily?.trimDate==='2026-12-16'&&s.current.plan.font?.family==='Georgia','Queued trim lost concurrent font save');
  assert.equal(await r.evaluate(()=>document.documentElement.style.fontSize),'18px');assert.match(await r.evaluate(()=>document.documentElement.style.fontFamily),/Georgia/);
  const fontRevision=raced.current.revision;await r.locator('#defaultFont').click();
  raced=await wait(r,s=>s.current.plan.font===null,'Following font save failed after maintenance race');assert.equal(raced.current.revision,fontRevision+1);
  await race.c.close();console.log('PASS queued daily trim preserves concurrent theme/font saves, visible settings and current revision for the next edit.');

  const morning=await open('2026-12-11T04:59:59-05:00',{mail:{morning_time:'05:00:00'}}),m=morning.p;
  const before=requests.length;await m.evaluate(()=>pulse());await m.waitForTimeout(80);assert.equal(requests.length,before);
  await morning.c.setOffline(true);await m.evaluate(()=>moveClock('2026-12-11T05:00:00-05:00'));
  saved=await wait(m,s=>s.email?.jobs.some(j=>j.kind==='morning'),'5AM seconds-format report not queued');
  const job=saved.email.jobs.find(j=>j.kind==='morning');assert.equal(job.status,'queued');assert.deepEqual(job.to,['morning@example.org']);assert.equal(requests.length,before);
  await m.reload();await ready(m);await m.evaluate(()=>pulse());await m.waitForTimeout(80);assert.equal((await state(m)).email.jobs.filter(j=>j.kind==='morning').length,1);
  outcome='offline';await morning.c.setOffline(false);await m.evaluate(()=>pulse());await wait(m,s=>s.email.jobs.find(j=>j.id===job.id).attempts>0,'Morning retry not attempted');
  outcome='sent';await m.locator('nav [data-panel="reportsPanel"]').click();await m.locator('#retryEmail').click();
  await wait(m,s=>s.email.jobs.find(j=>j.id===job.id).status==='sent','Morning saved job not delivered');
  assert(requests.slice(before).every(r=>r.id===job.id&&r.text===job.text));
  const sentCount=requests.length;await m.reload();await ready(m);await m.evaluate(()=>moveClock('2026-12-11T06:00:00-05:00'));await m.waitForTimeout(80);assert.equal(requests.length,sentCount);
  outcome='unknown';await m.evaluate(()=>moveClock('2026-12-12T05:00:00-05:00'));await wait(m,s=>s.email.jobs.some(j=>j.kind==='morning'&&j.status==='unknown'),'Next-date report not protected as uncertain');
  const unknownCount=requests.length;await m.reload();await ready(m);await m.evaluate(()=>pulse());await m.waitForTimeout(80);assert.equal(requests.length,unknownCount);await morning.c.close();outcome='sent';
  console.log('PASS 5AM local seconds settings, correct recipients, offline/reload, identical-ID/body retry, future-day delivery and uncertain suppression.');
  const missing=await open('2026-12-13T05:00:00-05:00',{mail:{morning_time:'05:00',morning_report_recipients:''}});
  await missing.p.evaluate(()=>pulse());await wait(missing.p,s=>s.email?.morningStatus?.status==='missing-recipients','Missing recipients were silently ignored');
  const diagnosticCount=(await state(missing.p)).history.filter(x=>x.includes('enter Morning report recipients')).length;
  await missing.p.reload();await ready(missing.p);await missing.p.evaluate(()=>{for(let i=0;i<10;i++)pulse();});await missing.p.waitForTimeout(80);
  assert.equal((await state(missing.p)).history.filter(x=>x.includes('enter Morning report recipients')).length,diagnosticCount,'Same configuration issue spammed activity after reload');await missing.c.close();
  const orphan=await open('2026-12-13T05:00:00-05:00',{mail:{morning_time:'05:00'},email:{installation:'orphan-test',jobs:[],lastMorning:'2026-12-13',notice:'Imported queued marker',alertQueueCoalesced:true}});
  const beforeOrphan=requests.length;await orphan.p.evaluate(()=>pulse());await wait(orphan.p,s=>s.email?.morningStatus?.status==='orphaned','Old queued marker lacked visible diagnostic');
  assert.match(await orphan.p.locator('#emailDeliveryStatus').textContent(),/message record is unavailable/);assert.equal(requests.length,beforeOrphan);assert.equal((await state(orphan.p)).email.jobs.length,0);await orphan.c.close();
  outcome='auth';const rejected=await open('2026-12-14T05:00:00-05:00',{mail:{morning_time:'05:00'}}),a=rejected.p;
  const beforeAuth=requests.length;await a.evaluate(()=>pulse());let rejectedState=await wait(a,s=>s.email?.jobs.some(j=>j.authRejected),'Authentication rejection was not recorded');
  const rejectedJob=rejectedState.email.jobs[0];assert(!rejectedState.email.lastMorningSent,'Failed morning was labeled sent');
  await a.reload();await ready(a);outcome='sent';await a.evaluate(()=>moveClock('2026-12-14T05:01:00-05:00'));
  rejectedState=await wait(a,s=>s.email?.jobs[0]?.status==='sent','Rejected morning did not retry original saved message');
  assert.equal(rejectedState.email.lastMorningSent,'2026-12-14');assert.equal(rejectedState.email.jobs.length,1);assert(requests.slice(beforeAuth).every(x=>x.id===rejectedJob.id&&x.text===rejectedJob.text));await rejected.c.close();
  console.log('PASS visible missing-recipient diagnostics deduplicated across reload, orphan queued marker protected, rejected morning retries original message without a false sent claim.');
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();await new Promise(ok=>server.close(ok));}
})().catch(error=>{console.error(error);process.exitCode=1;});
