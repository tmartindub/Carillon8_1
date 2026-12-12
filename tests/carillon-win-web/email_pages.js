'use strict';
// Fresh disposable browser profiles; all assets and email responses are intercepted.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'../..');
const gateway='https://gateway.example.org',key='synthetic-private-gateway-key-0123456789012345';
const alertList='Smith, John <John@example.org>; "Deacon, Jane" <jane@example.org>; JOHN@example.org';
const morningList='Morning Team <morning@example.org>; assistant@example.org';
const owner='synthetic-owner-code-012345678901234567890123',password='synthetic-app-password';
const screenshotDirectory=process.env.EMAIL_SCREENSHOT_DIR;
const pageSelector=name=>'[data-email-page="'+name+'"]';
async function state(p){return p.evaluate(async()=>{
  const db=await ChurchStore.open(ChurchStore.original),current=await ChurchStore.get(db,'profile','current');
  const audio=await ChurchStore.get(db,'profile',['audio','preserved.mp3']);
  const history=await ChurchStore.get(db,'profile','administrationHistory')||[];
  const pending=await ChurchStore.get(db,'profile','emailDelivery');db.close();
  const catalog=await ChurchStore.open('carillon-win-web-directory-v1',true),connection=await ChurchStore.get(catalog,'settings','emailConnection');catalog.close();
  return {current,connection,audio:audio?Array.from(new Uint8Array(await audio.arrayBuffer())):null,history,pending};
});}
async function home(p){await p.locator(pageSelector('home')).waitFor({state:'visible'});}
async function open(p,name){await home(p);await p.locator('[data-email-open="'+name+'"]').click();await p.locator(pageSelector(name)).waitFor({state:'visible'});}
async function back(p,name,discard=false){if(discard)p.once('dialog',d=>d.accept());await p.locator(pageSelector(name)+' >button[data-email-back]').click();await home(p);}
async function localSave(p,name){await p.locator('[data-email-save="'+name+'"]').click();await home(p);}
async function received(p,requests,count){for(let n=0;n<100&&requests.length<count;n++)await p.waitForTimeout(25);assert.equal(requests.length,count);}
async function photo(p,name,bottom=false){
  if(!screenshotDirectory)return;
  await fs.mkdir(screenshotDirectory,{recursive:true});const viewport=p.viewportSize();
  await p.evaluate(()=>document.activeElement?.blur());
  await p.setViewportSize({width:viewport.width,height:viewport.width===1024?900:1024});
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await p.locator('.dialog').evaluate((e,bottom)=>e.scrollTop=bottom?e.scrollHeight:0,bottom);
  await p.locator('.dialog').screenshot({path:path.join(screenshotDirectory,name+'.png')});await p.setViewportSize(viewport);
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{for(const [width,height]of [[1024,680],[768,920]]){
    const context=await browser.newContext({viewport:{width,height},hasTouch:true,timezoneId:'America/New_York',serviceWorkers:'block'});
    await context.addInitScript(()=>{const original=setInterval;window.setInterval=(fn,ms,...args)=>ms===250?(window.emailPageTick=fn,0):original(fn,ms,...args);});
    const requests=[],external=[],errors=[],p=await context.newPage();let sender={revision:4,username:'sender@example.org',displayName:'Original sender',host:'smtp.gmail.com',port:465},holdSenderGet=false,releaseSenderGet;
    p.on('pageerror',e=>errors.push(String(e)));
    await p.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin===gateway){
        const payload=route.request().postDataJSON();requests.push({url:u.pathname,payload,headers:route.request().headers()});
        if(u.pathname==='/sender-config'){
          if(route.request().headers().authorization!=='Bearer '+owner)return route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({message:'Owner authorization rejected.'})});
          if(route.request().method()==='GET'&&holdSenderGet){holdSenderGet=false;return new Promise(resolve=>{releaseSenderGet=async()=>{await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(sender)});resolve();};});}
          if(route.request().method()==='PATCH'){sender={...sender,...payload,revision:sender.revision+1};delete sender.password;}
          return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(sender)});
        }
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:payload.id,status:'sent'})});
      }
      // Translation is not part of email transport: do not load its third-party script in fixtures.
      if(u.href==='https://cdn.gtranslate.net/widgets/latest/float.js')return route.fulfill({contentType:'application/javascript',body:''});
      if(u.origin!=='https://carillon.test'){external.push(u.href);return route.abort();}
      try{const file=path.join(root,u.pathname==='/'?'carillon-win-web/index.html':u.pathname);
        return route.fulfill({body:await fs.readFile(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.mp3':'audio/mpeg','.wasm':'application/wasm','.json':'application/json'})[path.extname(file)]||'application/octet-stream'});
      }catch{return route.fulfill({status:404,body:''});}
    });
    await p.goto('https://carillon.test/carillon-win-web/index.html');await p.waitForFunction(()=>!document.getElementById('blackout').disabled);
    await p.evaluate(async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const bytes=await(await fetch('test-chime.mp3')).arrayBuffer();
      await ChurchStore.copyAudio(db,'preserved.mp3',new File([bytes],'Preserved.mp3'));
      const song={path:'./Preserved.mp3',playlist:'Daily List',group:'Daily List',from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),times:['12:00:00'],repeats:1};
      await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put({revision:1,plan:{name:'Email page fixture',playlistVersion:1,logging:false,font:{family:'Arial',size:20},songs:[song],rules:[],windows:[],mail:{email_enabled:0,morning_time:'',smtp_port:'legacy-unused-port'}}},'current'));db.close();
    });await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Email page fixture');
    const original=await state(p);
    // Names remain in saved lists, but only addresses cross the sending boundary.
    const parsed=await p.evaluate(()=>({named:CarillonEmail.recipients('Smith, John <John@example.org>; "Deacon, Jane" <jane@example.org>; JOHN@example.org'),legacy:CarillonEmail.recipients('a@example.org,b@example.org; A@example.org')}));
    assert.deepEqual(parsed.named,['John@example.org','jane@example.org']);assert.deepEqual(parsed.legacy,['a@example.org','b@example.org']);
    for(const value of ['John Smith','John <bad>','John <a@example.org> trailing','a@example.org\r\nBcc: injected@example.org'])assert.equal(await p.evaluate(value=>{try{CarillonEmail.recipients(value);return false;}catch{return true;}},value),true,value);
    await p.locator('nav [data-panel="reportsPanel"]').click();assert.deepEqual(errors,[],'Opening Email / reports raised a page error');await home(p);
    for(const name of ['setup','recipients','sender','test'])assert.equal(await p.locator('[data-email-open="'+name+'"]').isVisible(),true);
    assert.equal(await p.locator('#gateway_key').isVisible(),false);assert.equal(await p.locator('#email_recipients').isVisible(),false);
    for(const name of ['setup','recipients','sender','test']){
      await open(p,name);assert.equal(await p.locator(pageSelector(name)).evaluate(e=>e.scrollWidth>e.clientWidth+2),false,'Horizontal overflow '+name);await back(p,name);
    }
    await open(p,'setup');await p.locator('#gateway_url').fill(gateway);await p.locator('#gateway_key').fill(key);if(width===768)await photo(p,'setup-portrait');await localSave(p,'setup');
    assert.deepEqual((await state(p)).connection,{gateway_url:gateway,gateway_key:key});
    await open(p,'recipients');await p.locator('#email_recipients').fill(alertList);await p.locator('#morning_report_recipients').fill(morningList);if(width===1024)await photo(p,'recipients-landscape');await localSave(p,'recipients');
    let saved=await state(p);assert.equal(saved.current.plan.mail.email_recipients,alertList);assert.equal(saved.current.plan.mail.morning_report_recipients,morningList);
    await open(p,'recipients');assert.equal(await p.locator('#email_recipients').inputValue(),alertList);if(width===1024)await photo(p,'recipients-landscape');await p.locator('#email_recipients').fill('discard@example.org');
    let confirmation='';p.once('dialog',d=>{confirmation=d.message();d.dismiss();});await p.locator(pageSelector('recipients')+' >button[data-email-back]').click();
    assert.match(confirmation,/Discard.*unsaved email changes/);assert.equal(await p.locator('#email_recipients').inputValue(),'discard@example.org');await back(p,'recipients',true);
    assert.equal((await state(p)).current.plan.mail.email_recipients,alertList);
    // A local email Save does not silently commit or discard another tab's edits.
    await p.locator('#tab-systemPanel').click();await p.locator('#orgName').fill('Unsaved organization edit');
    await p.locator('#tab-reportsPanel').click();await open(p,'recipients');
    await p.locator('#morning_report_recipients').fill(morningList+' ');await p.locator('#morning_report_recipients').fill(morningList);await localSave(p,'recipients');
    assert.equal((await state(p)).current.plan.name,'Email page fixture');
    await p.locator('#tab-systemPanel').click();assert.equal(await p.locator('#orgName').inputValue(),'Unsaved organization edit');
    await p.locator('#cancelAdmin').click();await p.locator('#tab-reportsPanel').click();await home(p);
    // Owner-only account changes never expose or persist the management/password fields.
    await open(p,'sender');await p.locator('#sender_owner_key').fill(key);await p.locator('#loadSenderConfig').click();
    await p.waitForFunction(()=>document.getElementById('sender_config_status').textContent.includes('Owner authorization rejected'));
    await p.locator('#sender_owner_key').fill(owner);await p.locator('#loadSenderConfig').click();
    await p.waitForFunction(()=>document.getElementById('sender_user').value==='sender@example.org');assert.equal(await p.locator('#sender_password').inputValue(),'');
    await p.locator('#sender_name').fill('Discard sender');await back(p,'sender',true);assert.equal(await p.locator('#sender_owner_key').inputValue(),'');
    assert.equal(requests.filter(r=>r.url==='/sender-config'&&r.payload).length,0);
    await open(p,'sender');await p.locator('#sender_owner_key').fill(owner);await p.locator('#loadSenderConfig').click();
    await p.waitForFunction(()=>document.getElementById('sender_user').value==='sender@example.org');await p.locator('#sender_user').fill('replacement@example.org');await p.locator('#saveSenderConfig').click();
    await p.waitForFunction(()=>document.getElementById('toolsMessage').textContent.includes('matching new password'));
    await p.locator('#sender_replace_password').check();await p.locator('#sender_password').fill(password);let changes=requests.filter(r=>r.url==='/sender-config'&&r.payload).length;
    p.once('dialog',d=>d.dismiss());await p.locator('#saveSenderConfig').click();assert.equal(requests.filter(r=>r.url==='/sender-config'&&r.payload).length,changes);
    p.once('dialog',d=>d.accept());await p.locator('#saveSenderConfig').click();await home(p);
    const patch=requests.filter(r=>r.url==='/sender-config'&&r.payload).at(-1);
    assert.equal(patch.payload.revision,4);assert.equal(patch.payload.username,'replacement@example.org');assert.equal(patch.payload.displayName,'Original sender');assert.equal(patch.payload.password,password);
    assert.equal(await p.locator('#sender_owner_key').inputValue(),'');assert.equal(await p.locator('#sender_password').inputValue(),'');
    const afterSender=await state(p);assert(!JSON.stringify(afterSender).includes(owner));assert(!JSON.stringify(afterSender).includes(password));assert.deepEqual(afterSender.connection,{gateway_url:gateway,gateway_key:key});
    // An outer Administration tab cannot silently discard a pending sender edit.
    await open(p,'sender');await p.locator('#sender_owner_key').fill(owner);await p.locator('#loadSenderConfig').click();
    await p.waitForFunction(()=>document.getElementById('sender_user').value==='replacement@example.org');await p.locator('#sender_name').fill('Unsaved sender edit');
    p.once('dialog',d=>d.dismiss());await p.locator('#tab-systemPanel').click();assert.equal(await p.locator(pageSelector('sender')).isVisible(),true);
    assert.equal(await p.locator('#sender_name').inputValue(),'Unsaved sender edit');
    p.once('dialog',d=>d.accept());await p.locator('#tab-systemPanel').click();assert.equal(await p.locator('#systemPanel').isVisible(),true);
    assert.equal(await p.locator('#sender_owner_key').inputValue(),'');await p.locator('#tab-reportsPanel').click();if(await p.locator(pageSelector('sender')).isVisible())await back(p,'sender');await home(p);
    // A pending read holds the form even if the timer or another tab is clicked.
    await open(p,'sender');await p.locator('#sender_owner_key').fill(owner);holdSenderGet=true;
    const beforeRead=requests.length;await p.locator('#loadSenderConfig').click();await received(p,requests,beforeRead+1);
    await p.evaluate(()=>{window.emailPageTick();document.getElementById('stopAudio').onclick();});
    for(const id of ['sender_owner_key','sender_provider','sender_host','sender_user','sender_name','sender_password','loadSenderConfig','saveSenderConfig'])assert.equal(await p.locator('#'+id).isDisabled(),true,'Pending sender read unlocked '+id);
    if(!await p.locator('#tab-systemPanel').isDisabled())await p.locator('#tab-systemPanel').click();assert.equal(await p.locator(pageSelector('sender')).isVisible(),true);
    await releaseSenderGet();await p.waitForFunction(()=>document.getElementById('sender_user').value==='replacement@example.org'&&!document.getElementById('loadSenderConfig').disabled);
    // Generic SMTP uses immediate TLS on465 and round-trips its explicit settings.
    await p.locator('#sender_provider').selectOption('smtp');await p.locator('#sender_host').fill('mail.example.org');
    await p.locator('#sender_from').fill('service@example.org');await p.locator('#sender_auth').selectOption('login');
    await p.locator('#sender_user').fill('smtp-account');await p.locator('#sender_replace_password').check();await p.locator('#sender_password').fill(password+'-smtp');
    if(width===1024){await photo(p,'sender-landscape-top');await photo(p,'sender-landscape-bottom',true);}
    p.once('dialog',d=>d.accept());await p.locator('#saveSenderConfig').click();await home(p);
    const smtpPatch=requests.filter(r=>r.url==='/sender-config'&&r.payload).at(-1).payload;
    assert.equal(smtpPatch.provider,'smtp');assert.equal(smtpPatch.host,'mail.example.org');assert.equal(Number(smtpPatch.port),465);
    assert.equal(smtpPatch.fromAddress,'service@example.org');assert.equal(smtpPatch.authType,'login');assert.equal(smtpPatch.username,'smtp-account');
    await open(p,'sender');await p.locator('#sender_owner_key').fill(owner);await p.locator('#loadSenderConfig').click();
    await p.waitForFunction(()=>document.getElementById('sender_user').value==='smtp-account');assert.equal(await p.locator('#sender_host').inputValue(),'mail.example.org');
    assert.equal(await p.locator('#sender_from').inputValue(),'service@example.org');assert.equal(await p.locator('#sender_auth').inputValue(),'login');
    assert.equal(await p.locator('#sender_password').inputValue(),'');await back(p,'sender');
    assert(!JSON.stringify(await state(p)).includes(password+'-smtp'));
    await p.locator('#email_enabled').check();await p.locator('#morning_time').fill('05:00');await localSave(p,'home');
    if(width===1024)await photo(p,'home-landscape');
    await open(p,'test');if(width===768)await photo(p,'test-portrait');const count=requests.length;p.once('dialog',d=>d.dismiss());await p.locator('#testEmail').click();assert.equal(requests.length,count);
    p.once('dialog',d=>{confirmation=d.message();d.accept();});await p.locator('#testEmail').click();
    await p.waitForFunction(()=>document.getElementById('emailDeliveryStatus').textContent.includes('mail server accepted'));
    assert.match(confirmation,/John@example.org/);assert.match(confirmation,/jane@example.org/);assert.deepEqual(requests.at(-1).payload.to,['John@example.org','jane@example.org']);
    assert.deepEqual(Object.keys(requests.at(-1).payload).sort(),['createdAt','id','kind','subject','text','to']);assert.equal(requests.at(-1).headers.authorization,'Bearer '+key);
    await p.locator('#test_recipient').fill('Named Tester <tester@example.org>');p.once('dialog',d=>d.accept());await p.locator('#testEmail').click();
    await received(p,requests,count+2);
    assert.deepEqual(requests.at(-1).payload.to,['tester@example.org']);
    p.once('dialog',d=>d.accept());await p.locator('#emailTestKind').selectOption('morning');await p.locator('#testEmail').click();await received(p,requests,count+3);
    assert.deepEqual(requests.at(-1).payload.to,['morning@example.org','assistant@example.org']);assert.match(requests.at(-1).payload.text,/Today's schedule/);
    await back(p,'test');await p.reload();await p.waitForFunction(()=>document.getElementById('heading').textContent==='Email page fixture');await p.locator('nav [data-panel="reportsPanel"]').click();
    saved=await state(p);assert.deepEqual(saved.current.plan.songs,original.current.plan.songs);assert.deepEqual(saved.audio,original.audio);
    assert.equal(saved.current.plan.mail.email_recipients,alertList);assert.equal(saved.current.plan.mail.morning_time,'05:00');
    assert(!JSON.stringify(saved.history).includes(key));assert(!JSON.stringify(saved.history).includes(alertList));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    await context.close();console.log('PASS Windows four email pages '+width+'x'+height+': named recipients, isolated page Save/Cancel, owner-only sender changes, confirmed mocked transport, restart and retained audio.');
  }}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
