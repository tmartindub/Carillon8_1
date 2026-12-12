'use strict';
// Disposable Chrome fixture; every request is intercepted and no email is sent.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{
    const context=await browser.newContext({timezoneId:'America/New_York',viewport:{width:1024,height:768},serviceWorkers:'block'}),errors=[],external=[];
    await context.addInitScript(()=>{
      const NativeDate=Date;let now=new NativeDate('2026-12-12T10:00:00-05:00').getTime(),extra=0;
      window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
      const mono=performance.now.bind(performance);Object.defineProperty(performance,'now',{value:()=>mono()+extra});
      const interval=setInterval;window.setInterval=(fn,ms,...args)=>ms===250?(window.scheduleViewTick=fn,0):interval(fn,ms,...args);
      window.setScheduleTime=value=>{const next=new NativeDate(value).getTime();extra+=next-now;now=next;window.scheduleViewTick();};
    });
    const p=await context.newPage();p.on('pageerror',e=>errors.push(String(e)));
    await p.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.href==='https://cdn.gtranslate.net/widgets/latest/float.js')return route.fulfill({contentType:'application/javascript',body:''});
      if(url.origin!=='https://schedule.test'){external.push(url.href);return route.abort();}
      try{const file=path.join(root,url.pathname);return route.fulfill({body:await fs.readFile(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg'})[path.extname(file)]||'application/octet-stream'});}
      catch{return route.fulfill({status:404,body:''});}
    });
    await p.goto('https://schedule.test/carillon-win-web/index.html');await p.waitForFunction(()=>!document.getElementById('blackout').disabled);
    await p.evaluate(async()=>{
      const common={playlist:'Daily List',group:'Daily List',custom:true,from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),repeats:1};
      const songs=[['Past sample','09:00:00'],['First future sample','10:06:00'],['Later sample','11:00:00'],['Covered sample','10:00:00']].map(([name,time])=>({...common,path:'./'+name+'.mp3',times:[time]}));
      const rules=[['Past quiet','08:00:00','08:30:00'],['Active quiet','09:55:00','10:05:00'],['Future quiet','10:30:00','10:45:00']].map(([label,start,end],id)=>({id:id+1,label,start,end,enabled:true,days:Array(7).fill(true)}));
      const db=await ChurchStore.open(ChurchStore.original);await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put({revision:1,plan:{name:'Synthetic schedule view',playlistVersion:1,logging:false,songs,rules,windows:[],groups:[],mail:{email_enabled:0,morning_time:''}}},'current'));db.close();
    });
    await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Synthetic schedule view');
    await p.locator('nav [data-panel="schedulePanel"]').click();
    assert.equal(await p.locator('#scheduleView').inputValue(),'remaining');
    const rows=()=>p.locator('#today').innerText();let text=await rows();
    assert(!text.includes('Past sample'));assert(!text.includes('Past quiet'));assert(!text.includes('Covered sample'));
    for(const value of ['First future sample','Later sample','Active quiet','Future quiet'])assert(text.includes(value),value);
    await p.locator('#scheduleView').selectOption('full');text=await rows();
    for(const value of ['Past sample','First future sample','Later sample','Past quiet','Active quiet','Future quiet'])assert(text.includes(value),value);
    assert(!text.includes('Covered sample'),'Silenced MP3 must remain excluded from both views');
    await p.locator('#scheduleView').selectOption('remaining');
    await p.evaluate(()=>setScheduleTime('2026-12-12T10:05:00-05:00'));text=await rows();assert(!text.includes('Active quiet'),'Silence ends exclusively');assert(text.includes('Future quiet'));
    await p.evaluate(()=>setScheduleTime('2026-12-12T11:00:00-05:00'));assert((await rows()).includes('Later sample'),'Exactly due song remains visible');
    await p.evaluate(()=>setScheduleTime('2026-12-12T11:00:01-05:00'));assert.match(await rows(),/No remaining songs or silence periods today/);
    // Report content comes from the full plan, never the selected list or its DOM.
    await p.locator('#closePanel').click();await p.locator('nav [data-panel="reportsPanel"]').click();
    await p.locator('#reportPreview >summary').click();await p.locator('#previewReport').click();
    await p.waitForFunction(()=>document.getElementById('reportText').textContent.includes("Today's schedule"));
    const report=await p.locator('#reportText').innerText();
    for(const value of ['Past sample','Later sample','Past quiet','Future quiet'])assert(report.includes(value),value+' missing from full-day report');
    assert(!report.includes('Remaining songs'));assert.equal(report.split('Past sample').length-1,1);
    await p.locator('#closePanel').click();await p.locator('nav [data-panel="schedulePanel"]').click();
    assert.match(await rows(),/No remaining songs or silence periods today/);
    await p.evaluate(()=>setScheduleTime('2026-12-13T00:00:00-05:00'));text=await rows();
    assert(text.includes('Past sample'),'New day refresh must restore that day\'s future song');assert(text.includes('Past quiet'));
    await p.locator('#scheduleView').selectOption('full');assert((await rows()).includes('First future sample'));
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(await p.locator('#arm').isChecked(),false);
    await context.close();console.log('PASS Windows schedule views: full/remaining, live and midnight refresh, active/future silence, exclusive end, exact due time, empty state, and unchanged complete report.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
