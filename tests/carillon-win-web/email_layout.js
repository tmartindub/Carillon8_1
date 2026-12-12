'use strict';
// Geometry and screenshots use fictional fixture data and intercepted requests only.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..');
const imageDirectory=process.env.EMAIL_LAYOUT_SCREENSHOTS;
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{for(const [width,height,size] of [[1590,900,14],[1280,800,14],[1024,680,20]]){
    const context=await browser.newContext({viewport:{width,height},screen:{width,height},timezoneId:'America/New_York',serviceWorkers:'block'}),errors=[],unexpected=[];
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin==='https://layout-gateway.example.org'&&url.pathname==='/sender-config')return route.fulfill({json:{revision:1,provider:'smtp',username:'example-account',fromAddress:'sender@example.org',displayName:'Example organization',host:'mail.example.org',port:465,authType:'login',passwordSaved:true}});
      if(url.href==='https://cdn.gtranslate.net/widgets/latest/float.js')return route.fulfill({body:'',contentType:'application/javascript'});
      if(url.origin!=='https://email-layout.test'){unexpected.push(url.href);return route.abort();}
      try{const file=path.join(root,url.pathname);return route.fulfill({body:await fs.readFile(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg'})[path.extname(file)]||'application/octet-stream'});}
      catch{return route.fulfill({status:404,body:''});}
    });
    const p=await context.newPage();p.on('pageerror',e=>errors.push(String(e)));
    await p.goto('https://email-layout.test/carillon-win-web/index.html');await p.waitForFunction(()=>!document.getElementById('blackout').disabled);
    await p.evaluate(async size=>{
      const db=await ChurchStore.open(ChurchStore.original),current=await ChurchStore.get(db,'profile','current');
      const plan=current?.plan||{songs:[],rules:[],windows:[],groups:[]};
      Object.assign(plan,{name:'Example organization',playlistVersion:1,font:{family:'Arial',size},mail:{email_enabled:0,morning_time:'05:00',email_recipients:'Smith, John <john.smith@example.org>; Green, Joe <joe.green@example.org>',morning_report_recipients:'Smith, John <john.smith@example.org>; Green, Joe <joe.green@example.org>'}});
      await ChurchStore.write(db,['profile'],tx=>{tx.objectStore('profile').put({revision:1,plan},'current');tx.objectStore('profile').put({installation:'layout-fixture',alertQueueCoalesced:true,jobs:Array.from({length:5},(_,i)=>({id:'layout-'+i,kind:'alert',label:i%2?'Silence ended':'Silence started',createdAt:Date.now()-i*60000,status:'sent',attempts:1})),notice:'Example delivery records'},'emailDelivery');});db.close();
      const catalog=await ChurchStore.open('carillon-win-web-directory-v1',true);await ChurchStore.write(catalog,['settings'],tx=>tx.objectStore('settings').put({gateway_url:'https://layout-gateway.example.org',gateway_key:'synthetic-layout-key-not-a-real-credential-123456'},'emailConnection'));catalog.close();
    },size);
    await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Example organization');
    await p.locator('nav [data-panel="reportsPanel"]').click();
    for(const mode of size===14?['normal','fullscreen']:['normal']){
      if(mode==='fullscreen'){
        await p.locator('#emailHomeTitle').click();await p.evaluate(()=>document.documentElement.requestFullscreen());
        await p.waitForFunction(()=>!!document.fullscreenElement);
      }
      for(const name of ['home','setup','recipients','sender','test','report']){
        if(name==='report'){
          await p.locator('#reportPreview >summary').click();await p.locator('#previewReport').click();
          await p.waitForFunction(()=>document.getElementById('reportText').textContent.includes("Today's schedule"));
        }else if(name!=='home'){
          await p.locator('[data-email-open="'+name+'"]').click();
          if(name==='sender'){
            await p.locator('#sender_owner_key').fill('synthetic-owner-layout-code-not-real-123456789');
            await p.locator('#loadSenderConfig').click();await p.waitForFunction(()=>document.getElementById('sender_user').value==='example-account');
          }
        }
        const pageName=name==='report'?'home':name;
        const geometry=await p.locator('[data-email-page="'+pageName+'"]').evaluate(element=>({height:element.scrollHeight,width:element.scrollWidth,clientWidth:element.clientWidth,outerHeight:document.getElementById('reportsPanel').clientHeight,outerScroll:document.getElementById('reportsPanel').scrollHeight}));
        assert(geometry.width<=geometry.clientWidth+2,'Horizontal overflow '+width+' '+name);
        if(size===14&&name!=='report')assert(geometry.outerScroll<=geometry.outerHeight+2,'Desktop page requires outer scrolling '+width+' '+name+' '+JSON.stringify(geometry));
        const action=name==='sender'?'#saveSenderConfig':name==='test'?'#testEmail':name==='setup'?'[data-email-save="setup"]':name==='recipients'?'[data-email-save="recipients"]':'#closePanel';
        await p.locator(action).scrollIntoViewIfNeeded();assert(await p.locator(action).isVisible());
        if(imageDirectory&&size===14){
          await fs.mkdir(imageDirectory,{recursive:true});await p.locator('#reportsPanel').evaluate(e=>e.scrollTop=0);
          await p.locator('.dialog').screenshot({path:path.join(imageDirectory,width+'-'+mode+'-'+name+'.png')});
        }
        if(name==='report')await p.locator('#reportPreview >summary').click();
        else if(name!=='home')await p.locator('[data-email-page="'+name+'"] >button[data-email-back]').click();
      }
      if(mode==='fullscreen')await p.evaluate(()=>document.exitFullscreen());
    }
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);await context.close();
    console.log('PASS email layout '+width+'x'+height+' font'+size+': all five pages, report, reachable actions, no horizontal overflow'+(size===14?', desktop pages fit without outer scroll in normal/fullscreen.':', smaller-window scroll fallback.'));
  }}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
