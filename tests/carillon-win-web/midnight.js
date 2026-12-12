'use strict';
// Isolated browser storage and local assets only; no account or email traffic.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..');
const server=http.createServer(async(req,res)=>{
  try{
    const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));
    if(!file.startsWith(root+path.sep))throw Error('Outside fixture root');
    res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg','.webmanifest':'application/manifest+json'})[path.extname(file)]||'application/octet-stream');
    res.end(await fs.readFile(file));
  }catch{res.writeHead(404);res.end();}
});
async function state(p){return p.evaluate(async()=>{
  const db=await ChurchStore.open(ChurchStore.original);
  const played=await new Promise((ok,no)=>{const q=db.transaction('played').objectStore('played').getAllKeys();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);});
  db.close();return {played,count:document.getElementById('count').textContent,armed:document.getElementById('arm').checked};
});}
(async()=>{
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio']});
    const context=await browser.newContext({timezoneId:'America/New_York',viewport:{width:1280,height:800}}),errors=[],outbound=[];
    await context.route('https://**/*',route=>{outbound.push(route.request().url());return route.abort();});
    await context.addInitScript(()=>{
      const NativeDate=Date;let wall=new NativeDate('2026-12-11T23:59:30-05:00').getTime(),extra=0,hidden=false;
      window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[wall]));}static now(){return wall;}};
      const mono=performance.now.bind(performance);Object.defineProperty(performance,'now',{value:()=>mono()+extra});
      const interval=setInterval;window.setInterval=(fn,ms,...args)=>ms===250?(window.midnightTick=fn,0):interval(fn,ms,...args);
      window.advanceMidnight=ms=>{wall+=ms;extra+=ms;window.midnightTick();};
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
      window.hideMidnight=()=>{hidden=true;document.dispatchEvent(new Event('visibilitychange'));};
    });
    const p=await context.newPage();p.on('pageerror',e=>errors.push(String(e)));
    await p.goto('http://127.0.0.1:'+server.address().port+'/carillon-win-web/');
    const ready=()=>p.locator('#offline').filter({hasText:'Ready to open offline'}).waitFor();await ready();
    const expected=await p.evaluate(async()=>{
      const db=await ChurchStore.open(ChurchStore.original),bytes=await(await fetch('test-chime.mp3')).arrayBuffer();
      const common={custom:true,playlist:'Daily List',group:'Daily List',from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),repeats:1};
      const songs=[{...common,path:'./Before midnight.mp3',to:'2026-12-11',times:['23:59:45']},{...common,path:'./After midnight.mp3',from:'2026-12-12',times:['00:00:15']}];
      for(const name of ['Before midnight.mp3','After midnight.mp3'])await ChurchStore.copyAudio(db,name.toLowerCase(),new File([bytes],name,{type:'audio/mpeg'}));
      const plan={name:'Synthetic midnight sample',playlistVersion:1,logging:true,songs,groups:[],windows:[],rules:[],mail:{email_enabled:0,morning_time:''}};
      await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put({revision:1,plan},'current'));db.close();
      return [BellSchedule.dailyEvents(plan,new Date('2026-12-11T23:59:30-05:00')).find(e=>e.time==='23:59:45').id,
        BellSchedule.dailyEvents(plan,new Date('2026-12-12T00:00:30-05:00')).find(e=>e.time==='00:00:15').id];
    });
    await p.reload();await ready();await p.locator('#arm').check();await p.waitForFunction(()=>document.getElementById('player').ended);
    await p.evaluate(()=>hideMidnight());assert.equal((await state(p)).armed,true);
    await p.evaluate(()=>advanceMidnight(60000));
    await p.waitForFunction(()=>!document.getElementById('player').paused);await p.evaluate(()=>advanceMidnight(1000));await p.waitForFunction(()=>document.getElementById('player').ended);
    assert.match(await p.locator('#playerTitle').textContent(),/Before midnight/);
    let snapshot=await state(p);assert.deepEqual(snapshot.played,[expected[0]]);assert.equal(snapshot.count,'1 today / 1 queued');
    await p.evaluate(()=>advanceMidnight(1000));
    await p.waitForFunction(()=>!document.getElementById('player').paused);await p.evaluate(()=>advanceMidnight(1000));await p.waitForFunction(()=>document.getElementById('player').ended);
    assert.match(await p.locator('#playerTitle').textContent(),/After midnight/);
    snapshot=await state(p);assert.deepEqual(snapshot.played,expected);assert.equal(snapshot.count,'1 today / 0 queued');
    for(let i=0;i<3;i++)await p.evaluate(()=>advanceMidnight(1000));
    snapshot=await state(p);assert.deepEqual(snapshot.played,expected);assert.equal(snapshot.armed,true);
    assert.deepEqual(errors,[]);assert(outbound.every(url=>url==='https://cdn.gtranslate.net/widgets/latest/float.js'),'Unexpected outgoing request');
    await context.close();console.log('PASS hidden midnight: previous-day due MP3 plays before current-day due MP3, original IDs claimed once, today total excludes carry, repeated ticks do not replay; no email sent.');
  }finally{await browser?.close();await new Promise(ok=>server.close(ok));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
