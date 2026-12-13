'use strict';
// Real app and retained synthetic MP3s, with disposable storage and intercepted resources.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..'),evidence=path.resolve(root,'../workspace-layout-review');
async function current(p){return p.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original),value=await ChurchStore.get(db,'profile','current');db.close();return value;});}
async function until(test,message){for(let i=0;i<100;i++){if(await test())return;await new Promise(ok=>setTimeout(ok,50));}throw Error(message);}
async function geometry(p){return p.evaluate(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};},q=s=>rect(document.querySelector(s));const controls=[...document.querySelectorAll('.songActions button')].map(e=>({id:e.id||e.dataset.jump,r:rect(e)}));return {left:q('.songsPane'),actions:q('.songActions'),editor:q('.editor'),heading:q('.editor h2'),fields:q('#fields'),transport:q('.transport'),controls,viewport:{width:innerWidth,height:innerHeight},pageWidth:document.documentElement.scrollWidth,pageHeight:document.documentElement.scrollHeight,gaps:[...document.getElementById('fields').children].map(rect).slice(1).map((r,i)=>r.y-document.getElementById('fields').children[i].getBoundingClientRect().bottom)};});}
async function layout(p){
// On narrow windows the Songs pane scrolls independently of the schedule.
if(p.viewportSize().width<1280)await p.locator('.songActions').scrollIntoViewIfNeeded();
const m=await geometry(p);
const group=await p.locator('#group').boundingBox(),repeat=await p.locator('#repeat').boundingBox();
assert(Math.abs(group.y-repeat.y)<1,'Playlist group and playback count must line up');
const countLabel=await p.locator('.groupPair label').last().boundingBox();
assert(Math.abs(group.width-countLabel.width)<1,'Keep room for the translated playback label');
assert(repeat.width>=52&&repeat.width<=76,'Playback count should fit one digit and the stepper');
if(m.viewport.width>=1280&&await p.locator('html').evaluate(e=>parseFloat(getComputedStyle(e).fontSize)<=16)){
  assert(await p.locator('#fields').evaluate(e=>e.scrollHeight<=e.clientHeight+1),'Desktop song schedule should fit without scrolling');
}
assert(m.pageWidth<=m.viewport.width+1,'Workspace has horizontal page overflow');assert(m.pageHeight<=m.viewport.height+1,'Workspace unexpectedly scrolls as a whole');assert(m.gaps.every(g=>g>=8),'Schedule field groups need visible vertical separation');for(const [i,a] of m.controls.entries()){assert(a.r.x>=m.left.x-1&&a.r.right<=m.left.right+1&&a.r.y>=m.left.y-1&&a.r.bottom<=m.left.bottom+1,a.id+' escapes the song pane');assert(a.r.bottom<=m.transport.y+1,a.id+' overlaps playback transport');for(const b of m.controls.slice(i+1))assert(!(Math.min(a.r.right,b.r.right)-Math.max(a.r.x,b.r.x)>1&&Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.y,b.r.y)>1),a.id+' overlaps '+b.id);}
for(const selector of ['#addFiles','#deleteSong','#cancelEdit','#saveSong','[data-jump=first]','[data-jump=last]']){const hit=await p.locator(selector).evaluate(e=>{const r=e.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return top===e||e.contains(top);});assert(hit,selector+' is covered');}return m;}
(async()=>{await fs.mkdir(evidence,{recursive:true});const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio']});
try{const context=await browser.newContext({viewport:{width:1590,height:900},serviceWorkers:'block'}),p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e)));await context.addInitScript(()=>{const interval=setInterval;window.setInterval=(fn,ms,...args)=>ms===250?0:interval(fn,ms,...args);});await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://workspace.test')return route.fulfill({body:'',contentType:'application/javascript'});try{const file=path.resolve(root,'.'+u.pathname);assert(file.startsWith(root+path.sep));return route.fulfill({body:await fs.readFile(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg'})[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404,body:''});}});
await p.goto('https://workspace.test/carillon-win-web/index.html');await p.waitForFunction(()=>!document.getElementById('blackout').disabled);await p.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original),song={path:'@starter',custom:true,playlist:'Daily List',group:'Daily List',from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),times:['23:59:59'],repeats:1};await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put({revision:1,plan:{name:'Workspace sample organization',font:{family:'Arial',size:14},playlistVersion:1,logging:false,songs:[song],groups:[],windows:[],rules:[],mail:{email_enabled:0,morning_time:''}}},'current'));db.close();});await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Workspace sample organization');
assert.equal(await p.locator('#libraryCount').textContent(),'(1 song)');assert(await p.locator('#libraryCount').evaluate(e=>!!e.closest('h2')));assert.equal(await p.locator('#saveSong').evaluate(e=>e.type+':'+e.form?.id),'submit:editSong');for(const id of ['addFiles','deleteSong','cancelEdit'])assert.equal(await p.locator('#'+id).getAttribute('type'),'button');assert.equal(await p.locator('#saveSong').evaluate(e=>!!e.closest('.songsPane')),true);
await p.evaluate(()=>{window.workspaceSubmits=[];document.getElementById('editSong').addEventListener('submit',e=>workspaceSubmits.push(e.submitter?.id));});const bytes=await fs.readFile(path.join(root,'carillon-win-web/test-chime.mp3')),digest=crypto.createHash('sha256').update(bytes).digest('hex');const chooser=p.waitForEvent('filechooser');await p.locator('#addFiles').click();await(await chooser).setFiles([{name:'Morning sample.mp3',mimeType:'audio/mpeg',buffer:bytes},{name:'Evening sample.mp3',mimeType:'audio/mpeg',buffer:bytes}]);await until(async()=>(await current(p)).plan.songs.length===3,'Add files did not save both actual MP3s');await p.locator('#libraryCount').filter({hasText:'(3 songs)'}).waitFor();assert.equal(await p.locator('#selectedTitle').textContent(),'Morning sample');assert.deepEqual(await p.evaluate(()=>workspaceSubmits),[],'Add files submitted the schedule');
await p.locator('#group').fill('Seasonal example');await p.locator('.timeGrid input').first().fill('09:15:00');const beforeSave=await current(p);await p.locator('#saveSong').click();await until(async()=>(await current(p)).revision===beforeSave.revision+1,'Moved Save did not submit the original form');assert.equal((await current(p)).plan.songs.find(s=>s.path==='Morning sample.mp3').group,'Seasonal example');assert.deepEqual(await p.evaluate(()=>workspaceSubmits),['saveSong']);
await p.locator('#group').fill('Unsaved group');await p.locator('#repeat').fill('4');await p.locator('#cancelEdit').click();assert.equal(await p.locator('#group').inputValue(),'Seasonal example');assert.equal(await p.locator('#repeat').inputValue(),'1');assert.equal((await current(p)).revision,beforeSave.revision+1,'Cancel unexpectedly saved edits');
await p.locator('#repeat').fill('3');const beforeEnter=await current(p),url=p.url();await p.locator('#group').press('Enter');await until(async()=>(await current(p)).revision===beforeEnter.revision+1,'Enter did not submit the externally associated Save button');assert.equal((await current(p)).plan.songs.find(s=>s.path==='Morning sample.mp3').repeats,3);assert.equal(p.url(),url);assert.deepEqual(await p.evaluate(()=>workspaceSubmits),['saveSong','saveSong'],'Enter must submit exactly once through Save');
p.once('dialog',d=>d.dismiss());await p.locator('#deleteSong').click();assert.equal((await current(p)).plan.songs.length,3);p.once('dialog',d=>d.accept());await p.locator('#deleteSong').click();await until(async()=>(await current(p)).plan.songs.length===2,'Delete did not remove selected playlist entry');assert.equal(await p.locator('#libraryCount').textContent(),'(2 songs)');const audio=await p.evaluate(async()=>{const db=await ChurchStore.open(ChurchStore.original),out=[];for(const key of ['morning sample.mp3','evening sample.mp3']){const blob=await ChurchStore.get(db,'profile',['audio',key]);out.push(blob?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join(''):null);}db.close();return out;});assert.deepEqual(audio,[digest,digest],'Playlist Delete must preserve retained source recordings');await p.locator('#search').fill('Evening');assert.equal(await p.locator('#libraryCount').textContent(),'(2 songs)','Count must show total library, not filtered result');await p.locator('#search').fill('');await p.locator('[data-jump=last]').click();assert.equal(await p.locator('#selectedTitle').textContent(),'Starter chime');await p.locator('[data-jump=first]').click();assert.equal(await p.locator('#selectedTitle').textContent(),'Evening sample');await p.locator('[data-jump=last]').click();await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Workspace sample organization');assert.equal(await p.locator('#libraryCount').textContent(),'(2 songs)');
console.log('PASS actual Add/imported audio, moved Save, Cancel, confirmed Delete, retained recordings, count updates/filter, native Enter submit exactly once, pagers and reload.');
// A long translated caption must not push its input below the playlist group.
await p.evaluate(()=>{
  document.getElementById('group').parentElement.firstChild.textContent='Playlist-Gruppe';
  document.getElementById('repeat').parentElement.firstChild.textContent='Anzahl der Songwiedergaben';
});
for(const [width,height] of [[1590,900],[1280,800],[1024,680],[768,920]])for(const size of [14,20]){
  await p.setViewportSize({width,height});
  await p.evaluate(size=>{document.documentElement.style.fontSize=size+'px';document.getElementById('fields').scrollTop=0;},size);
  await p.locator('#play').click();
  await p.waitForFunction(()=>document.getElementById('player').ended);
  const normal=await layout(p);
  await p.screenshot({path:path.join(evidence,'normal-'+width+'x'+height+'-'+size+'px.png')});
  await p.locator('#arm').check();
  await p.waitForFunction(()=>document.getElementById('player').ended);
  await p.waitForFunction(()=>document.fullscreenElement===document.documentElement);
  const full=await layout(p);
  const normalInset=normal.heading.y-normal.editor.y,fullInset=full.heading.y-full.editor.y;
  assert(fullInset>=normalInset-1,'Fullscreen must keep the normal schedule margin when space allows');
  assert(Math.abs((full.fields.y-full.heading.y)-(normal.fields.y-normal.heading.y))<1,'Schedule fields moved away from the heading');
  if(width===1590&&size===14){
    assert(normalInset>=20,'Regular window needs space above the schedule');
    assert(fullInset>=90&&fullInset<=100,'Desktop fullscreen should keep most of the previous 3 cm margin');
  }
  for(const k of ['x','y','width','height'])assert(Math.abs(normal.actions[k]-full.actions[k])<1,'Song actions moved in fullscreen');
  await p.locator('.timeGrid input').last().scrollIntoViewIfNeeded();
  assert(await p.locator('.timeGrid input').last().evaluate(e=>{const r=e.getBoundingClientRect(),f=document.getElementById('fields').getBoundingClientRect();return r.top>=f.top-1&&r.bottom<=f.bottom+1;}),'Last play time is unreachable');
  await p.locator('#fields').evaluate(e=>e.scrollTop=0);
  await p.screenshot({path:path.join(evidence,'fullscreen-'+width+'x'+height+'-'+size+'px.png')});
  await p.evaluate(()=>document.exitFullscreen());
  assert.equal(await p.locator('#arm').isChecked(),true,'Fullscreen exit stopped the schedule');
  await p.locator('#arm').uncheck();
  console.log('PASS workspace '+width+'x'+height+' '+size+'px normal/fullscreen: aligned schedule fields, reachable actions and play times.');
}
// Check the visible edges before interacting with any row, since a click can scroll it into view.
await p.setViewportSize({width:1590,height:744});
await p.evaluate(async()=>{
  const db=await ChurchStore.open(ChurchStore.original),profile=await ChurchStore.get(db,'profile','current');
  profile.plan.songs=Array.from({length:120},(_,i)=>({
    ...profile.plan.songs[0],group:'Group '+String(Math.floor(i/10)).padStart(2,'0'),
    path:'Sample '+String(i).padStart(3,'0')+(i===2?' extended title'.repeat(6):'')+'.mp3'
  }));
  await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put(profile,'current'));
  db.close();
});
await p.reload();
await p.waitForFunction(()=>document.querySelectorAll('.songRow').length===120);
for(const step of ['initial','PageDown','resize','fullscreen','End','Home','collapse','last','expand','filter']){
  if(step==='resize')await p.setViewportSize({width:1280,height:800});
  if(step==='fullscreen')await p.evaluate(()=>{document.documentElement.style.fontSize='20px';return document.documentElement.requestFullscreen();});
  if(['PageDown','End','Home'].includes(step))await p.locator('#songScrollbar').press(step);
  if(['collapse','expand'].includes(step))await p.locator('#'+step).click();
  if(step==='last')await p.locator('[data-jump=last]').click();
  if(step==='filter')await p.locator('#search').fill('Sample 119');
  const grid=await p.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const list=document.getElementById('songs'),box=list.getBoundingClientRect();
    const rows=[...list.querySelectorAll('summary,details[open] .songRow')].map(e=>e.getBoundingClientRect());
    const visible=rows.filter(r=>r.bottom>box.top+1&&r.top<box.bottom-1);
    const target=Math.floor(box.height/Math.max(24,1.65*parseFloat(getComputedStyle(list).fontSize)));
    if(visible.length<Math.min(rows.length,target))throw Error('The Songs grid wastes vertical space');
    return {top:visible[0].top-box.top,bottom:Math.min(rows.at(-1).bottom,box.bottom)-visible.at(-1).bottom,
      offset:list.scrollTop,remaining:list.scrollHeight-list.clientHeight-list.scrollTop};
  });
  assert(Math.abs(grid.top)<=1&&Math.abs(grid.bottom)<=1,step+' left a partial row '+JSON.stringify(grid));
  if(step==='End'||step==='last')assert(grid.remaining<=1,step+' did not show the last song');
  if(step==='PageDown')assert(grid.offset>0,'PageDown did not scroll');
  if(step==='Home'||step==='filter')assert.equal(grid.offset,0);
}
console.log('PASS Windows song grid shows complete rows through scrolling, resizing, fullscreen, grouping and search.');
assert.deepEqual(errors,[]);await context.close();}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
