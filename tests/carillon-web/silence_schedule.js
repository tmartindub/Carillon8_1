'use strict';
// Isolated synthetic schedules, stubbed media and intercepted HTTPS: no real mail.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const chromiumArgument=process.argv.indexOf('--chromium');
const executablePath=chromiumArgument<0?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':process.argv[chromiumArgument+1];
const gateway='https://silence-gateway.example.org';
const key='silence-test-key-012345678901234567890123456';
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json',
  '.webmanifest':'application/manifest+json','.mp3':'audio/mpeg','.png':'image/png','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{
  const route=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
  const file=path.resolve(root,'.'+route+(route.endsWith('/')?'index.html':''));
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(error,bytes)=>{
    if(error){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(bytes);
  });
});
const clock=({initial})=>{
  const NativeDate=Date;
  let wall=Number(sessionStorage.getItem('silence-test-wall'))||new NativeDate(initial).getTime(),mono=0;
  window.Date=class extends NativeDate{
    constructor(...args){super(...(args.length?args:[wall]));}
    static now(){return wall;}
  };
  Object.defineProperty(performance,'now',{value:()=>mono});
  const interval=window.setInterval;
  window.setInterval=function(fn,ms,...args){if(ms===250){window.silenceTestTick=fn;return 0;}return interval(fn,ms,...args);};
  window.advanceSilenceClock=function(value){
    const target=new NativeDate(value).getTime();
    if(target<wall)throw Error('Test clock cannot go backward');
    while(wall<target){const step=Math.min(4000,target-wall);wall+=step;mono+=step;window.silenceTestTick();}
    sessionStorage.setItem('silence-test-wall',String(wall));
    window.silenceTestTick();
  };
  // Media timing is deliberately controlled; the existing overnight suite covers real audio.
  HTMLMediaElement.prototype.play=function(){this.__silenceTestPlaying=true;return Promise.resolve();};
  HTMLMediaElement.prototype.pause=function(){this.__silenceTestPlaying=false;};
  Object.defineProperty(HTMLMediaElement.prototype,'paused',{get(){return !this.__silenceTestPlaying;}});
};
const readState=async p=>p.evaluate(async()=>{
  const db=await ChurchStore.open(ChurchStore.original);
  const state=await ChurchStore.get(db,'profile','emailDelivery');
  const history=await ChurchStore.all(db,'history');db.close();return {state,history};
});
async function waitState(p,predicate,label){
  const deadline=Date.now()+10000;let last;
  while(Date.now()<deadline){last=await readState(p);if(predicate(last))return last;await p.waitForTimeout(30);}
  throw Error(label+': '+JSON.stringify(last));
}
async function waitReady(p){await p.locator('#offline').filter({hasText:'Ready to open offline'}).waitFor();}

(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/carillon-web/';
  const browser=await chromium.launch({executablePath,args:['--no-sandbox']});
  const errors=[],unexpected=[],requests=[],accepted=new Set();let loseReply=false,nextUnknown=false;
  async function context(initial,timezoneId='UTC'){
    const c=await browser.newContext({viewport:{width:1024,height:768},hasTouch:true,timezoneId});
    await c.addInitScript(clock,{initial});
    await c.route('https://**/*',async route=>{
      if(route.request().url()!==gateway+'/send'){unexpected.push(route.request().url());await route.abort();return;}
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type',
        'Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json'};
      if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return;}
      const payload=route.request().postDataJSON();
      assert.equal(route.request().headers().authorization,'Bearer '+key);
      requests.push(payload);accepted.add(payload.id);
      if(loseReply){await route.abort('connectionreset');return;}
      if(nextUnknown){nextUnknown=false;await route.fulfill({status:409,headers,body:JSON.stringify({id:payload.id,status:'unknown'})});return;}
      await route.fulfill({status:200,headers,body:JSON.stringify({id:payload.id,status:'sent'})});
    });
    const p=await c.newPage();p.on('pageerror',error=>errors.push(String(error)));
    await p.goto(url);await waitReady(p);return {c,p};
  }
  async function seed(p,{rules,logging=true,songs,mail={}}){
    await p.evaluate(async fixture=>{
      const db=await ChurchStore.open(ChurchStore.original),base={playlist:'Daily List',group:'Daily List',
        from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),repeats:1};
      const plan={name:'Silence schedule regression',playlistVersion:1,logging:fixture.logging,
        songs:fixture.songs.map(s=>({...base,...s})),rules:fixture.rules,windows:[],
        mail:{gateway_url:fixture.gateway,gateway_key:fixture.key,email_enabled:1,email_recipients:'alerts@example.org',
          test_recipient:'operator@example.org',morning_report_recipients:'reports@example.org',morning_time:'',...fixture.mail}};
      const bytes=await(await fetch('test-chime.mp3')).arrayBuffer();
      for(const song of plan.songs)await ChurchStore.copyAudio(db,song.path.toLowerCase(),new File([bytes],song.path));
      await new Promise((ok,no)=>{const t=db.transaction(['profile','history'],'readwrite'),s=t.objectStore('profile');
        s.put({revision:1,plan},'current');s.delete('emailDelivery');s.delete('administrationHistory');t.objectStore('history').clear();
        t.oncomplete=ok;t.onabort=()=>no(t.error);});db.close();
    },{rules,logging,songs,mail,gateway,key});
    await p.reload();await waitReady(p);
  }
  try{
    const {c,p}=await context('2026-12-07T09:59:59Z');
    // Calendar-level assertions use actual exported scheduling functions.
    const actual=await p.evaluate(()=>{
      const day=new Date(2026,11,7),t=s=>new Date('2026-12-07T'+s),base={playlist:'Daily',group:'Daily List',
        from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),repeats:1};
      const r=(id,label,start,end,days=Array(7).fill(true))=>({id,label,start,end,days,enabled:true});
      const plan={songs:['08:59:59','09:30:00','10:00:00'].map((time,i)=>({...base,path:'Song '+i+'.mp3',times:[time,time]})),
        rules:[r(1,'Morning quiet','09:00:00','10:00:00')],windows:[]};
      const timeline=BellSchedule.dailyEvents(plan,day,true),queue=BellSchedule.dailyEvents(plan,day);
      const mon=[true,false,false,false,false,false,false];
      const night={songs:[],rules:[r(2,'Overnight quiet','23:00:00','06:00:00',mon)],windows:[]};
      const nightMon=BellSchedule.dailyEvents(night,day,true),nightTue=BellSchedule.dailyEvents(night,new Date(2026,11,8),true);
      const midnight={songs:[{...base,path:'Midnight.mp3',times:['00:00:00']}],rules:[r(3,'Ends midnight','22:00:00','00:00:00',mon)],windows:[]};
      const overlap={songs:[],rules:[r(4,'First quiet','09:00:00','10:00:00'),r(5,'Second quiet','09:30:00','10:30:00'),r(6,'First quiet','09:15:00','09:45:00')],windows:[]};
      const dated={songs:[],rules:[],windows:[{label:'Funeral',begin:'2026-12-07T23:30:00',end:'2026-12-08T01:00:00'},
        {label:'Invalid dated period',begin:'2026-12-07T12:00:00',end:'2026-12-07T11:00:00'}]};
      const holy={songs:[],rules:[],windows:ChurchDatabase.specialWindows({silence_enabled:1,holy_thu_begin:'2026-04-02',holy_sat_end:'2026-04-04'})};
      const inactive={songs:[],rules:[{...r(7,'Disabled','09:00:00','10:00:00'),enabled:false},r(8,'Equal','12:00:00','12:00:00'),
        r(9,'Cleared','',''),r(10,'No days','09:00:00','10:00:00',Array(7).fill(false))],windows:[]};
      const brief=rows=>rows.filter(x=>x.kind==='silence').map(x=>({label:x.label,time:x.time,endTime:x.endTime,
        before:x.continuesBefore,after:x.continuesAfter,key:x.key,at:x.at,endAt:x.endAt}));
      return {queue:queue.map(x=>({time:x.time,id:x.id,song:!!x.song,kind:x.kind})),timelineSongs:timeline.filter(x=>x.song).map(x=>x.id),
        regular:brief(timeline),start:BellSchedule.silence(plan,t('09:00:00')),end:BellSchedule.silence(plan,t('10:00:00')),
        nightMon:brief(nightMon),nightTue:brief(nightTue),midnightTue:brief(BellSchedule.dailyEvents(midnight,new Date(2026,11,8),true)),
        midnightSongs:BellSchedule.dailyEvents(midnight,new Date(2026,11,8)).map(x=>x.time),
        overlap:brief(BellSchedule.dailyEvents(overlap,day,true)),overlapReasons:BellSchedule.silence(overlap,t('09:30:00')),
        funeralMon:brief(BellSchedule.dailyEvents(dated,day,true)),funeralTue:brief(BellSchedule.dailyEvents(dated,new Date(2026,11,8),true)),
        holy:brief(BellSchedule.dailyEvents(holy,new Date(2026,3,3),true)),inactive:brief(BellSchedule.dailyEvents(inactive,day,true))};
    });
    assert.deepEqual(actual.queue.map(x=>x.time),['08:59:59','10:00:00']);
    assert(actual.queue.every(x=>x.song&&x.kind!=='silence'),'Execution queue contains a silence row');
    assert.deepEqual(actual.timelineSongs,actual.queue.map(x=>x.id));
    assert.equal(actual.regular.length,1);assert.equal(actual.regular[0].label,'Morning quiet');
    assert.equal(actual.start,'Morning quiet');assert.equal(actual.end,'');
    assert.deepEqual(actual.nightMon.map(x=>[x.time,x.endTime,x.before,x.after]),[['23:00:00','24:00:00',false,true]]);
    assert.deepEqual(actual.nightTue.map(x=>[x.time,x.endTime,x.before,x.after]),[['00:00:00','06:00:00',true,false]]);
    assert.equal(actual.nightMon[0].key,actual.nightTue[0].key,'Midnight split changed original occurrence identity');
    assert.equal(actual.midnightTue.length,0);assert.deepEqual(actual.midnightSongs,['00:00:00']);
    assert.equal(actual.overlap.length,3);assert.equal(actual.overlapReasons,'First quiet; Second quiet');
    assert.deepEqual(actual.funeralMon.map(x=>[x.label,x.time,x.endTime]),[['Funeral','23:30:00','24:00:00']]);
    assert.deepEqual(actual.funeralTue.map(x=>[x.label,x.time,x.endTime]),[['Funeral','00:00:00','01:00:00']]);
    assert.deepEqual(actual.holy.map(x=>[x.time,x.endTime,x.before,x.after]),[['00:00:00','24:00:00',true,true]]);
    assert.equal(actual.inactive.length,0);
    console.log('PASS regular/overnight/midnight, overlap labels, funeral/religious clipping, disabled/clear/equal windows and exclusive endpoints.');

    const allDays=Array(7).fill(true),rules=[{id:1,label:'Morning quiet',enabled:true,start:'10:00:00',end:'10:03:00',days:allDays},
      {id:2,label:'Service quiet',enabled:true,start:'10:01:00',end:'10:04:00',days:allDays}];
    await seed(p,{rules,songs:[{path:'Before quiet.mp3',times:['09:00:00']},{path:'Inside quiet.mp3',times:['10:02:00']},
      {path:'After quiet.mp3',times:['11:00:00']}]});
    await p.locator('nav [data-panel="schedulePanel"]').click();
    const today=await p.locator('#today li').allTextContents();
    assert.equal(today.length,4,today.join('\n'));
    assert.equal(today.filter(x=>x.includes('Morning quiet')).length,1);
    assert.equal(today.filter(x=>x.includes('Service quiet')).length,1);
    assert(!today.some(x=>x.includes('Inside quiet')),today.join('\n'));
    assert(today.some(x=>x.includes('After quiet')));
    await p.locator('#closePanel').click();
    assert.equal(await p.locator('#libraryCount').textContent(),'3 songs','Silence filtering removed a library recording');
    assert.match(await p.locator('#count').textContent(),/^2 today \/ 0 queued$/);
    await p.locator('nav [data-panel="reportsPanel"]').click();await p.locator('#reportPreview').evaluate(e=>e.open=true);await p.locator('#previewReport').click();
    await p.waitForFunction(()=>document.querySelector('#reportText').textContent.includes('Morning quiet'));
    const report=await p.locator('#reportText').textContent();
    for(const label of ['Morning quiet','Service quiet','Before quiet','After quiet'])assert.equal(report.split(label).length-1,1,label);
    assert(!report.includes('Inside quiet'));
    for(const heading of ["Today's schedule",'Administration — last 10 entries','Activity log — last 20 entries'])assert.equal(report.split(heading).length-1,1,heading);
    await p.locator('#closePanel').click();
    await p.locator('#play').click();assert.equal(await p.locator('audio').evaluate(e=>e.paused),false);
    await c.setOffline(true);await p.evaluate(()=>advanceSilenceClock('2026-12-07T10:00:00Z'));
    await waitState(p,x=>x.state?.jobs.length===1,'First quiet transition was not saved offline');
    assert.equal(await p.locator('audio').evaluate(e=>e.paused),true,'Quiet did not interrupt manual playback');
    assert.equal(await p.locator('audio').evaluate(e=>e.muted),true);
    assert.equal(requests.length,0,'Offline transition reached a gateway');
    await p.reload();await waitReady(p);await p.evaluate(()=>silenceTestTick());
    let state=await waitState(p,x=>x.state?.jobs.length===1,'Reload duplicated a quiet alert');
    const originalId=state.state.jobs[0].id;
    loseReply=true;await c.setOffline(false);
    await p.locator('nav [data-panel="reportsPanel"]').click();await p.locator('#retryEmail').click();
    await waitState(p,x=>x.state.jobs[0].attempts>=1&&x.state.jobs[0].status==='queued','Lost response was not retained');
    assert.equal(requests.length,1);assert.equal(requests[0].id,originalId);
    loseReply=false;await p.locator('#retryEmail').click();
    await waitState(p,x=>x.state.jobs[0].status==='sent','Original transition did not retry');
    assert.equal(requests.length,2);assert.equal(requests[1].id,originalId);assert.equal(accepted.size,1);
    assert.equal(requests[1].kind,'alert');assert.deepEqual(requests[1].to,['alerts@example.org']);
    assert.equal(requests[1].subject,'Westminster Chimes and Carillon Bells - System Alert');
    assert(requests[1].text.includes('Silence started: Morning quiet'));
    await p.locator('#closePanel').click();
    for(const [time,count] of [['10:01:00',2],['10:03:00',3],['10:04:00',4]]){
      await p.evaluate(value=>advanceSilenceClock('2026-12-07T'+value+'Z'),time);
      await waitState(p,x=>x.state.jobs.length===count&&x.state.jobs.every(j=>j.status==='sent'),'Missing combined-reason transition '+time);
    }
    state=await readState(p);
    assert.equal(state.history.filter(x=>x.includes('Silence started:')).length,3);
    assert.equal(state.history.filter(x=>x.includes('Silence ended; previous manual mute restored')).length,1);
    assert(requests.some(x=>x.text.includes('Silence started: Morning quiet; Service quiet')));
    assert.equal(await p.locator('audio').evaluate(e=>e.muted),false,'Previous unmuted state was not restored');
    const requestCount=requests.length;
    await p.evaluate(()=>{for(let i=0;i<100;i++)silenceTestTick();});
    await p.waitForTimeout(100);assert.equal(requests.length,requestCount,'Quarter-second checks spammed alerts');
    await c.close();
    console.log('PASS Today/report quiet rows once, covered MP3 exclusion with library retained, song-only counts, manual interruption, offline persistence, stable-ID retry and overlap transition notices.');

    // Logging does not gate silence email; one occurrence survives midnight and reload.
    const night=await context('2026-12-07T23:59:58Z');
    await seed(night.p,{logging:false,rules:[{id:8,label:'Midnight quiet',enabled:true,start:'23:59:59',end:'00:00:02',
      days:[true,false,false,false,false,false,false]}],songs:[{path:'Boundary song.mp3',times:['00:00:02']}]});
    await night.p.locator('#mute').click();assert.equal(await night.p.locator('audio').evaluate(e=>e.muted),true);
    const beforeNight=requests.length;
    await night.p.evaluate(()=>advanceSilenceClock('2026-12-07T23:59:59Z'));
    await waitState(night.p,x=>x.state?.jobs.length===1&&x.state.jobs[0].status==='sent','Logging-off start was not emailed');
    await night.p.evaluate(()=>advanceSilenceClock('2026-12-08T00:00:00Z'));
    await night.p.waitForTimeout(100);assert.equal(requests.length,beforeNight+1,'Midnight carry produced a duplicate start');
    await night.p.evaluate(()=>advanceSilenceClock('2026-12-08T00:00:02Z'));
    state=await waitState(night.p,x=>x.state?.jobs.length===2&&x.state.jobs[1].status==='sent','Exclusive endpoint did not send ended notice');
    assert.equal(state.history.length,0,'Playback logging off still appended activity');
    assert.equal(await night.p.locator('audio').evaluate(e=>e.muted),true,'Quiet exit discarded manual Mute');
    assert.match(await night.p.locator('#silence').textContent(),/No active silence/);
    await night.p.locator('nav [data-panel="schedulePanel"]').click();
    assert((await night.p.locator('#today li').allTextContents()).some(x=>x.includes('00:00:02')&&x.includes('Boundary song')));
    await night.c.close();
    // An imported profile can contain invalid mail settings: keep the activity
    // and original transition jobs, then bind once after a successful correction.
    const invalid=await context('2026-12-08T11:59:59Z');
    await seed(invalid.p,{logging:true,rules:[{id:9,label:'Retained quiet',enabled:true,start:'12:00:00',end:'12:00:02',days:allDays}],
      songs:[{path:'Retained song.mp3',times:['13:00:00']}],
      mail:{gateway_url:'http://invalid.example.org',gateway_key:'short',email_recipients:'invalid-address'}});
    const beforeInvalid=requests.length;
    await invalid.p.evaluate(()=>advanceSilenceClock('2026-12-08T12:00:00Z'));
    await waitState(invalid.p,x=>x.state?.jobs.length===1&&x.history.some(t=>t.includes('Silence started: Retained quiet')),
      'Invalid mail settings blocked the started activity entry');
    // A valid endpoint with an invalid recipient must remain an unbound silence
    // job, not be mislabeled as work held for an older gateway.
    await invalid.p.evaluate(async ({gateway,key})=>{
      const db=await ChurchStore.open(ChurchStore.original),saved=await ChurchStore.get(db,'profile','current');
      saved.plan.mail.gateway_url=gateway;saved.plan.mail.gateway_key=key;saved.revision++;
      await new Promise((ok,no)=>{const t=db.transaction('profile','readwrite');t.objectStore('profile').put(saved,'current');
        t.oncomplete=ok;t.onabort=()=>no(t.error);});db.close();
    },{gateway,key});
    await invalid.p.reload();await waitReady(invalid.p);
    await invalid.p.locator('nav [data-panel="reportsPanel"]').click();await invalid.p.locator('#retryEmail').click();
    state=await waitState(invalid.p,x=>x.state?.notice.includes('waiting for valid Alert recipients'),'Invalid-recipient notice was lost');
    assert(!state.state.notice.includes('previous gateway'));
    assert.equal(state.state.jobs[0].awaitingSilenceSettings,true);
    await invalid.p.locator('#closePanel').click();
    await invalid.p.evaluate(()=>advanceSilenceClock('2026-12-08T12:00:02Z'));
    state=await waitState(invalid.p,x=>x.state?.jobs.length===2&&x.history.some(t=>t.includes('Silence ended; previous manual mute restored')),
      'Invalid mail settings blocked the ended activity entry');
    assert(state.state.jobs.every(j=>j.status==='queued'&&j.awaitingSilenceSettings&&j.endpoint===''&&j.to.length===0));
    const pendingIds=state.state.jobs.map(j=>j.id);
    assert.equal(requests.length,beforeInvalid,'Invalid settings attempted a send');
    await invalid.p.reload();await waitReady(invalid.p);await invalid.p.evaluate(()=>silenceTestTick());
    state=await readState(invalid.p);assert.deepEqual(state.state.jobs.map(j=>j.id),pendingIds);
    await invalid.p.locator('nav [data-panel="reportsPanel"]').click();
    await invalid.p.locator('#emailConnectionSetup > summary').click();
    await invalid.p.locator('#gateway_url').fill(gateway);await invalid.p.locator('#gateway_key').fill(key);
    await invalid.p.locator('#email_recipients').fill('repaired-alerts@example.org');
    nextUnknown=true;await invalid.p.locator('#saveAdmin').click();
    await invalid.p.waitForFunction(()=>document.querySelector('#toolsMessage').textContent==='Administration settings saved.');
    await invalid.p.locator('#retryEmail').click();
    await waitState(invalid.p,x=>x.state.jobs[0].status==='unknown','Repaired first transition did not retain unknown outcome');
    await invalid.p.locator('#retryEmail').click();
    state=await waitState(invalid.p,x=>x.state.jobs[1].status==='sent','Repaired ended transition was not sent');
    assert.deepEqual(state.state.jobs.map(j=>j.id),pendingIds,'Repair replaced original transition IDs');
    assert(state.state.jobs.every(j=>!j.awaitingSilenceSettings&&j.endpoint===gateway+'/send'&&j.to.join()==='repaired-alerts@example.org'));
    assert.deepEqual(requests.slice(beforeInvalid).map(j=>j.id),pendingIds,'Unknown transition was resent during repair');
    await invalid.p.locator('#retryEmail').click();await invalid.p.waitForTimeout(100);
    assert.equal(requests.length,beforeInvalid+2,'Retry revived an uncertain transition');
    await invalid.c.close();

    // These are real timezone discontinuities, not large artificial timer gaps.
    for(const spec of [
      {name:'Spring quiet',initial:'2026-03-08T01:59:59-05:00',start:'02:30:00',end:'04:00:00',
        date:[2026,2,8],expected:[['2026-03-08T07:00:00.000Z','2026-03-08T08:00:00.000Z']],
        checkpoints:[['2026-03-08T03:00:00-04:00',1],['2026-03-08T03:05:00-04:00',1],['2026-03-08T03:30:00-04:00',1],['2026-03-08T04:00:00-04:00',2]]},
      {name:'Fall quiet',initial:'2026-11-01T01:14:59-04:00',start:'01:15:00',end:'01:45:00',
        date:[2026,10,1],expected:[['2026-11-01T05:15:00.000Z','2026-11-01T05:45:00.000Z'],['2026-11-01T06:15:00.000Z','2026-11-01T06:45:00.000Z']],
        checkpoints:[['2026-11-01T01:15:00-04:00',1],['2026-11-01T01:45:00-04:00',2],['2026-11-01T01:15:00-05:00',3],['2026-11-01T01:45:00-05:00',4]]}
    ]){
      const dst=await context(spec.initial,'America/New_York');
      await seed(dst.p,{logging:true,rules:[{id:10,label:spec.name,enabled:true,start:spec.start,end:spec.end,days:allDays}],
        songs:[{path:'DST song.mp3',times:['12:00:00']}]});
      const periods=await dst.p.evaluate(async date=>{
        const db=await ChurchStore.open(ChurchStore.original),saved=await ChurchStore.get(db,'profile','current');db.close();
        return BellSchedule.dailyEvents(saved.plan,new Date(...date),true).filter(x=>x.kind==='silence').map(x=>[new Date(x.at).toISOString(),new Date(x.endAt).toISOString()]);
      },spec.date);
      assert.deepEqual(periods,spec.expected,spec.name+' timeline does not match actual local clock intervals');
      const beforeDST=requests.length;
      for(const [at,count] of spec.checkpoints){
        await dst.p.evaluate(value=>advanceSilenceClock(value),at);
        state=await waitState(dst.p,x=>x.state?.jobs.length===count&&x.state.jobs.every(j=>j.status==='sent'),spec.name+' transition at '+at);
        const agreement=await dst.p.evaluate(async()=>{
          const db=await ChurchStore.open(ChurchStore.original),saved=await ChurchStore.get(db,'profile','current');db.close();
          const now=new Date(),rows=BellSchedule.dailyEvents(saved.plan,now,true).filter(x=>x.kind==='silence'&&x.at<=now.getTime()&&x.endAt>now.getTime());
          return {active:!!BellSchedule.silence(saved.plan,now),timelineActive:rows.length>0};
        });
        assert.equal(agreement.active,agreement.timelineActive,spec.name+' runtime and timeline disagree at '+at);
        assert.equal(requests.length,beforeDST+count,spec.name+' generated a duplicate start');
      }
      assert.equal(state.history.filter(x=>x.includes('Silence started:')).length,spec.expected.length);
      assert.equal(state.history.filter(x=>x.includes('Silence ended; previous manual mute restored')).length,spec.expected.length);
      await dst.c.close();
    }
    assert.deepEqual(unexpected,[],'Unexpected external network endpoint');assert.deepEqual(errors,[],'Browser script error');
    console.log('PASS logging-independent email, midnight identity, manual Mute restoration, invalid-settings retention/repair, unknown protection, and New York spring-gap/fall-fold timeline/runtime/email agreement. No real emails or user data used.');
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
