'use strict';
// Both editions share one disposable origin: this catches folder-only isolation bugs.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..');
const screenshots=process.env.WINDOWS_SCREENSHOT_DIR;
const names={ipad:{db:'carillon-web-church-v1',catalog:'carillon-web-directory-v1',resume:'carillon.resume.'},win:{db:'carillon-win-web-church-v1',catalog:'carillon-win-web-directory-v1',resume:'carillon-win.resume.'}};
async function sourceHashes(){const folder=path.join(root,'carillon-web'),result={};for(const file of await fs.readdir(folder,{recursive:true})){const p=path.join(folder,file);if((await fs.stat(p)).isFile())result[file]=crypto.createHash('sha256').update(await fs.readFile(p)).digest('hex');}return result;}
const server=http.createServer(async(req,res)=>{try{const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!file.startsWith(root+path.sep))throw Error();const bytes=await fs.readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg','.png':'image/png','.webp':'image/webp','.webmanifest':'application/manifest+json'})[path.extname(file)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end();}});
async function ready(p){await p.locator('#offline').filter({hasText:'Ready to open offline'}).waitFor();}
async function seed(p,edition){await p.evaluate(async({spec,edition})=>{
  const db=await ChurchStore.open(spec.db),data=await(await fetch('test-chime.mp3')).arrayBuffer();
  await ChurchStore.copyAudio(db,'retained-fixture.mp3',new File([data],'Retained fixture.mp3'));
  const song={path:'@starter',custom:true,playlist:'Daily List',group:'Daily List',from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),times:['12:00:00'],repeats:1};
  await ChurchStore.write(db,['profile','played','history'],tx=>{
    const profile=tx.objectStore('profile');profile.put({revision:1,plan:{name:edition==='ipad'?'iPad isolation sample':'Windows isolation sample',playlistVersion:1,logging:false,songs:[song],rules:[],windows:[],groups:[],mail:{email_enabled:0,email_recipients:edition+'@example.org',morning_time:''}}},'current');
    profile.put(12,'historyOrder');profile.put({installation:edition+'-synthetic',alertQueueCoalesced:true,jobs:[],notice:'Sample data; no email sent.'},'emailDelivery');
    tx.objectStore('played').put(true,'fixture-'+edition);tx.objectStore('history').put('Sample retained '+edition+' activity',Date.now()+'-z00000000000000000001');
  });db.close();const catalog=await ChurchStore.open(spec.catalog,true);
  await ChurchStore.write(catalog,['settings'],tx=>tx.objectStore('settings').put({gateway_url:'https://'+edition+'-gateway.example.org',gateway_key:edition+'-synthetic-private-key-012345678901234567890'},'emailConnection'));catalog.close();
  localStorage.setItem(spec.resume+spec.db,'on');
},{spec:names[edition],edition});await p.reload();await ready(p);}
async function snapshot(p,edition){return p.evaluate(async spec=>{
  const encode=async value=>value instanceof Blob?{type:value.type,sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await value.arrayBuffer())))}:value;
  const db=await ChurchStore.open(spec.db),result={};
  for(const store of ['profile','played','history']){const [keys,values]=await Promise.all([new Promise(ok=>{const r=db.transaction(store).objectStore(store).getAllKeys();r.onsuccess=()=>ok(r.result);}),new Promise(ok=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>ok(r.result);})]);result[store]=await Promise.all(keys.map(async(key,i)=>[key,await encode(values[i])]));}db.close();
  const catalog=await ChurchStore.open(spec.catalog,true);result.connection=await ChurchStore.get(catalog,'settings','emailConnection');result.active=await ChurchStore.get(catalog,'settings','active');catalog.close();result.resume=localStorage.getItem(spec.resume+spec.db);return result;
},names[edition]);}
async function photo(p,file){if(!screenshots)return;await fs.mkdir(screenshots,{recursive:true});await p.screenshot({path:path.join(screenshots,file),fullPage:false});}
(async()=>{
  const before=await sourceHashes();await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio']});
  try{
    const context=await browser.newContext({viewport:{width:1280,height:800},timezoneId:'America/New_York'}),errors=[],blocked=[];
    await context.route('https://**/*',route=>{blocked.push(route.request().url());return route.abort();});
    await context.addInitScript(()=>{
      const ActualDate=Date;let wall=new ActualDate('2026-12-11T11:59:55-05:00').getTime(),extra=0;window.Date=class extends ActualDate{constructor(...args){super(...(args.length?args:[wall]));}static now(){return wall;}};
      const originalNow=performance.now.bind(performance);Object.defineProperty(performance,'now',{value:()=>originalNow()+extra});
      const timer=setInterval;window.setInterval=(fn,ms,...args)=>ms===250?(window.isolationTick=fn,0):timer(fn,ms,...args);window.advanceIsolation=ms=>{wall+=ms;extra+=ms;window.isolationTick();};
    });
    const ipad=await context.newPage();ipad.on('pageerror',e=>errors.push('iPad: '+e));await ipad.goto(base+'/carillon-web/');await ready(ipad);await seed(ipad,'ipad');const ipadBefore=await snapshot(ipad,'ipad');
    const win=await context.newPage();win.on('pageerror',e=>errors.push('Windows: '+e));await win.goto(base+'/carillon-win-web/');await ready(win);
    assert.equal(await win.locator('#heading').textContent(),'My organization');assert.equal(await win.evaluate(()=>ChurchStore.original),names.win.db);
    assert.equal(await win.evaluate(()=>localStorage.getItem('carillon-win.resume.'+ChurchStore.original)),null);
    await seed(win,'win');assert.equal(await win.locator('#heading').textContent(),'Windows isolation sample');
    assert.deepEqual(await snapshot(ipad,'ipad'),ipadBefore,'Windows initialization changed iPad data');
    // Translation labels are exercised locally; no translation provider receives data.
    const languages=await win.evaluate(async()=>{
      document.querySelector('.gtranslate_wrapper').innerHTML='<div class="gt_options"><a data-gt-lang="fr">Français</a><a data-gt-lang="de">Deutsch</a><a data-gt-lang="ar">العربية</a><a data-gt-lang="en">English</a></div>';
      await new Promise(ok=>setTimeout(ok,40));return [...document.querySelectorAll('.gtranslate_wrapper a')].map(a=>({text:a.textContent,aria:a.getAttribute('aria-label')}));
    });assert.deepEqual(languages.map(x=>x.text),['Arabic (العربية)','English','French (Français)','German (Deutsch)']);assert(languages.every(x=>x.text===x.aria));
    await win.evaluate(()=>document.querySelector('.gtranslate_wrapper').replaceChildren());
    const registrations=await win.evaluate(async()=>({scopes:(await navigator.serviceWorker.getRegistrations()).map(r=>r.scope),caches:await caches.keys()}));
    assert(registrations.scopes.includes(base+'/carillon-web/'));assert(registrations.scopes.includes(base+'/carillon-win-web/'));
    assert(registrations.caches.some(k=>k.startsWith('carillon-church-web:'+base+'/carillon-web/:')));
    assert(registrations.caches.includes('carillon-windows-web:'+base+'/carillon-win-web/:16'));
    const manifest=await win.evaluate(async()=>await(await fetch('manifest.webmanifest')).json());assert.equal(manifest.id,'./');assert.equal(manifest.scope,'./');assert.match(manifest.name,/Windows web edition/);
    await photo(win,'main-desktop.png');await win.locator('nav [data-panel="reportsPanel"]').click();await photo(win,'email-desktop.png');await win.locator('#closePanel').click();
    // Play/pause/stop uses a real decoded bundled chime, muted at browser level.
    const grid=await win.locator('.songsPane').boundingBox(),label=await win.locator('#audioPlayerLabel').boundingBox();
    const controls=await win.getByRole('group',{name:/audio player/i}).boundingBox();
    assert(label.x+label.width<controls.x && label.y<controls.y+controls.height && label.y+label.height>controls.y,'Audio player label belongs to the left of playback controls');
    assert(Math.abs(controls.x+controls.width/2-grid.x-grid.width/2)<1,'Center playback controls under the Songs pane');
    await win.locator('#play').click();await win.waitForFunction(()=>!document.getElementById('player').paused&&document.getElementById('player').currentTime>0);
    await win.locator('#pause').click();assert.equal(await win.locator('#player').evaluate(e=>e.paused),true);await win.locator('#pause').click();await win.locator('#stopAudio').click();
    assert.equal(await win.locator('#player').evaluate(e=>e.getAttribute('src')),null);
    assert.equal(await win.locator('#lastPlayedTime').isVisible(),true);
    assert.equal(await win.locator('.transport #playerTitle').count(),0);
    const future=await win.evaluate(()=>BellSchedule.timeKey(new Date(Date.now()+2000)));await win.locator('.timeGrid input').first().fill(future);await win.locator('#saveSong').click();await win.locator('#state').filter({hasText:'Schedule saved.'}).waitFor();
    await win.locator('#arm').check();await win.waitForFunction(()=>document.getElementById('player').ended);await win.locator('#blackout').click();assert.equal(await win.locator('#blackoutScreen').isVisible(),true);
    await context.setOffline(true);await win.evaluate(()=>advanceIsolation(2175));await win.waitForFunction(()=>!document.getElementById('player').paused&&document.getElementById('player').currentTime>0);
    const scheduled=await win.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original),keys=await new Promise(ok=>{const r=db.transaction('played').objectStore('played').getAllKeys();r.onsuccess=()=>ok(r.result);});db.close();return keys;});assert(scheduled.some(k=>k!=='fixture-win'));
    assert.equal(await win.locator('#arm').isChecked(),true);await win.locator('#blackoutScreen').click();assert.equal(await win.locator('#blackoutScreen').isVisible(),false);
    // Windows keeps its schedule armed in the background; explicit stop still works.
    await win.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
    assert.equal(await win.locator('#arm').isChecked(),true);await win.locator('#arm').uncheck();assert.equal(await win.locator('#player').evaluate(e=>e.paused),true);
    await win.reload();await ready(win);assert.equal(await win.locator('#heading').textContent(),'Windows isolation sample');
    const retained=await snapshot(win,'win');assert(retained.profile.some(([key,value])=>Array.isArray(key)&&key[0]==='audio'&&value.sha256));
    // SQLite round-trip and a new imported profile must retain the Windows namespace.
    const source=Buffer.from(await win.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original),current=await ChurchStore.get(db,'profile','current');db.close();return Array.from(new Uint8Array(await(await ChurchDatabase.exportFile(current.plan)).arrayBuffer()));}));
    await win.locator('nav [data-panel="databasePanel"]').click();await win.locator('#databaseFile').setInputFiles({name:'Windows sample.db',mimeType:'application/octet-stream',buffer:source});await Promise.all([win.waitForNavigation({waitUntil:'load'}),win.locator('#useImported').click()]);await ready(win);
    const active=await win.evaluate(async()=>{const catalog=await ChurchStore.open('carillon-win-web-directory-v1',true),id=await ChurchStore.get(catalog,'settings','active');catalog.close();return id;});assert(active.startsWith('carillon-win-web-church-'));assert.notEqual(active,names.win.db);
    await win.reload();await ready(win);assert.equal(await win.locator('#heading').textContent(),'Windows isolation sample');assert.deepEqual(await snapshot(ipad,'ipad'),ipadBefore,'Windows operations changed iPad data');
    const databases=await win.evaluate(async()=>(await indexedDB.databases()).map(d=>d.name));assert(databases.includes(names.ipad.catalog)&&databases.includes(names.win.catalog));
    assert(!blocked.some(url=>/\/send(?:\?|$)|\/sender-config(?:\?|$)/.test(url)),'Email transport was unexpectedly attempted');assert.deepEqual(errors,[]);await context.close();
    assert.deepEqual(await sourceHashes(),before,'Existing iPad source bytes changed');
    console.log('PASS same-origin Windows/iPad storage, audio, history, connection and resume isolation; independent scoped offline caches; Windows SQLite import/restart; real muted playback and scheduled blackout; background arm retained and explicit stop verified; bilingual sorted selector; iPad source bytes unchanged.');
  }finally{await browser.close();await new Promise(ok=>server.close(ok));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
