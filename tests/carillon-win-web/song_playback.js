'use strict';
// Generated silent MPEG-2 mono frames exercise the decoder without storing anyone's music.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(process.argv[2]||path.join(__dirname,'../../carillon-win-web'));
const origin='https://playback.test';
const frames=[];
for(let n=0;n<32;n++){
  const frame=Buffer.alloc(208+n%2);
  frame.set([0xff,0xf3,0x80+2*(n%2),0xc4]);
  if(n%3)frame[9]=0xc8; // Empty granule with an impossible scale-factor request.
  frames.push(frame);
}
const tagged=Buffer.concat([Buffer.from([73,68,51,4,0,0,0,0,0,4,0,0,0,0]),...frames]);
const expected=Buffer.concat([tagged.subarray(0,14),...frames.map(f=>{const copy=Buffer.from(f);copy[9]=0;return copy;})]);

(async()=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio'],
    executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try{
    const page=await browser.newPage({locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(9000);
    await page.route('**/*',route=>{
      const u=new URL(route.request().url()),file=path.resolve(root,'.'+u.pathname);
      if(u.origin!==origin||!file.startsWith(root+path.sep)||route.request().method()!=='GET'){
        errors.push('Unexpected request '+u.origin);return route.abort();
      }
      return route.fulfill({path:file});
    });
    await page.clock.setFixedTime(new Date('2026-12-14T07:59:58Z'));
    await page.goto(origin+'/index.html');
    await page.waitForSelector('#blackout:enabled');
    await page.evaluate(async bytes=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const shared={playlist:'Daily List',from:'2026-01-01',to:'2027-01-01',days:Array(7).fill(true),repeats:1};
      const good={...shared,path:'Music/Choir/Morning.mp3',group:'Choir',times:['08:00:01']};
      const bad={...shared,path:'Broken.mp3',group:'Daily List',times:['08:00:00']};
      const plan={name:'Sample',songs:[bad,good],groups:[{name:'Choir',start:good.from,end:good.to,time:good.times[0]}],
        windows:[],rules:[],rotation:[],playlistVersion:1,mail:{email_enabled:0,morning_time:''}};
      await ChurchStore.write(db,['profile'],tx=>tx.objectStore('profile').put({revision:1,plan},'current'));
      await ChurchStore.copyAudio(db,MusicRelink.key(good.path),new File([new Uint8Array(bytes)],'Morning.mp3'),1);
      await ChurchStore.copyAudio(db,'broken.mp3',new File(['not audio'],'Broken.mp3'),1);
      db.close();
    },Array.from(tagged));
    await page.reload();
    await page.waitForSelector('#play:enabled');
    await page.click('#arm');
    await page.waitForFunction(()=>document.getElementById('player').ended);
    assert(await page.isChecked('#arm'));
    assert(await page.locator('#groupPicker').isDisabled());
    await page.click('#play');
    await page.waitForFunction(()=>document.getElementById('log').textContent.includes('Manual playback failed: Broken'));
    assert(await page.isChecked('#arm'),'manual error must leave schedule running');
    await page.clock.setFixedTime(new Date('2026-12-14T08:00:00Z'));
    await page.waitForFunction(()=>document.getElementById('log').textContent.includes('Scheduled playback failed: Broken'));
    assert(await page.isChecked('#arm'),'scheduled error must leave schedule running');
    await page.clock.setFixedTime(new Date('2026-12-14T08:00:01Z'));
    await page.waitForFunction(()=>document.getElementById('lastPlayed').textContent==='Morning');
    await page.waitForFunction(()=>document.getElementById('player').ended);
    assert(await page.isChecked('#arm'));
    const audio=await page.evaluate(async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const stored=await ChurchStore.get(db,'profile',['audio',MusicRelink.key('Music/Choir/Morning.mp3')]);
      db.close();
      const url=document.getElementById('player').src;
      return {played:Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())),
        stored:Array.from(new Uint8Array(await stored.arrayBuffer()))};
    });
    assert(Buffer.from(audio.played).equals(expected),'only empty granules should be corrected');
    assert(Buffer.from(audio.stored).equals(tagged),'saved recording must remain byte-for-byte intact');
    await page.locator('.songRow').filter({hasText:'Morning'}).dblclick();
    await page.waitForFunction(()=>!document.getElementById('player').paused);
    await page.click('#stopAudio');
    assert(await page.isChecked('#arm'));
    await page.uncheck('#arm');
    assert(!await page.isChecked('#arm'));
    assert.deepEqual(errors,[]);
    console.log('PASS manual and scheduled failures, following group song, unchanged storage, double-click and explicit stop.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
