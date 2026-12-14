'use strict';
// Touch and platform emulation in Chrome. All files and the starter song come from this checkout.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../../carillon-win-web');
const origin = 'https://tablet.test';
const mime = {'.html':'text/html', '.css':'text/css', '.js':'application/javascript',
  '.json':'application/json', '.mp3':'audio/mpeg', '.webp':'image/webp', '.png':'image/png'};
const ipad = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const desktopSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';

(async () => {
  const browser = await chromium.launch({headless:true, args:['--mute-audio'],
    executablePath:process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const errors = [];
  let desktop;
  try {
    for (const [platform,userAgent,touches,mode] of [
      ['Win32',windows,0,'desktop'], ['Win32',windows,5,'desktop'],
      ['iPad',ipad,5,'reject'], ['MacIntel',desktopSafari,5,'missing'], ['iPad',ipad,5,'webkit']
    ]) {
      const context = await browser.newContext({userAgent,hasTouch:!!touches,locale:'en-US',
        viewport:{width:1024,height:690},serviceWorkers:'block'});
      await context.route('**/*', async route => {
        const request=route.request(), url=new URL(request.url());
        const file=path.resolve(root,'.'+url.pathname);
        if (request.method()!=='GET' || url.origin!==origin || !file.startsWith(root+path.sep)) {
          errors.push(request.method()+' '+url.origin);
          return route.abort();
        }
        await route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)] || 'application/octet-stream'});
      });
      await context.addInitScript(({platform,touches,mode}) => {
        Object.defineProperties(navigator,{platform:{value:platform},maxTouchPoints:{value:touches}});
        window.attempts=0;
        if (mode==='reject') Element.prototype.requestFullscreen=() => {
          window.attempts++;
          return Promise.reject(new DOMException('Fullscreen denied','NotAllowedError'));
        };
        if (mode==='missing') {
          for (const name of ['requestFullscreen','webkitRequestFullscreen','webkitRequestFullScreen'])
            Object.defineProperty(Element.prototype,name,{value:undefined});
          for (const name of ['fullscreenEnabled','webkitFullscreenEnabled'])
            Object.defineProperty(document,name,{value:false});
        }
        if (mode==='webkit') {
          Object.defineProperties(document,{
            fullscreenEnabled:{value:undefined},exitFullscreen:{value:undefined},
            webkitFullscreenEnabled:{value:true},webkitFullscreenElement:{value:null,writable:true},
            webkitExitFullscreen:{value(){
              this.webkitFullscreenElement=null;
              this.dispatchEvent(new Event('webkitfullscreenchange'));
            }}
          });
          Object.defineProperties(Element.prototype,{
            requestFullscreen:{value:undefined},
            webkitRequestFullscreen:{value(){
              document.webkitFullscreenElement=this;
              document.dispatchEvent(new Event('webkitfullscreenchange'));
            }}
          });
        }
      },{platform,touches,mode});
      const page=await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin+'/index.html');
      await page.waitForSelector('#blackout:enabled');
      const playlist=page.locator('#tabletPlaylist'), full=page.locator('#tabletFullscreen');
      const editor=page.locator('.editor'), days=page.locator('.week label'), times=page.locator('.timeGrid input');
      assert.equal(await page.locator('html.ipad-layout').count(),mode==='desktop'?0:1,platform);
      assert.equal(await playlist.isVisible(),mode!=='desktop',platform);
      assert.equal(await full.isVisible(),mode!=='missing',platform);
      if (mode==='desktop') {
        assert.deepEqual(await days.allTextContents(),['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']);
        const panes=await page.locator('.songsPane,.editor').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
        if (touches) assert.deepEqual(panes,desktop,'Windows touch changed the desktop layout');
        else desktop=panes;
        if(!touches)await page.setViewportSize({width:1366,height:768});
        assert.equal(await full.textContent(),'Full screen');
        await (touches ? full.tap() : full.click());
        await page.waitForFunction(()=>document.fullscreenElement===document.documentElement &&
          document.getElementById('tabletFullscreen').textContent==='Exit full screen');
        await (touches ? full.tap() : full.click());
        await page.waitForFunction(()=>!document.fullscreenElement &&
          document.getElementById('tabletFullscreen').textContent==='Full screen');
        assert.equal(await page.locator('#arm').isChecked(),false,'Full screen changed the schedule');
      } else {
        assert.equal(await days.count(),7);
        assert.equal(await times.count(),12);
        for (const [width,height] of [[1024,690],[1180,735],[768,975]]) {
          await page.setViewportSize({width,height});
          for (const code of ['en','de']) {
            await page.selectOption('#languagePicker',code);
            await page.waitForFunction(code=>document.documentElement.lang===code,code);
            const issues=await page.evaluate(() => {
              const failures=[], labels=[...document.querySelectorAll('.week label')];
              const locale=document.documentElement.lang;
              const short=new Intl.DateTimeFormat(locale,{weekday:'short'});
              const long=new Intl.DateTimeFormat(locale,{weekday:'long'});
              labels.forEach((label,i)=>{
                const day=new Date(2024,0,1+i), caption=label.textContent.trim();
                if (caption!==short.format(day) || label.title!==long.format(day)) failures.push([caption,label.title]);
                if (label.offsetTop!==labels[0].offsetTop || label.scrollWidth>label.clientWidth+1)
                  failures.push('Wrapped or clipped '+caption);
              });
              const fields=document.querySelector('#fields'), box=fields.getBoundingClientRect();
              if (fields.scrollHeight>fields.clientHeight+1) failures.push('Schedule needs vertical scrolling');
              for (const slot of document.querySelectorAll('.timeGrid input')) {
                const r=slot.getBoundingClientRect();
                if (r.top<box.top-1 || r.bottom>box.bottom+1 || r.left<box.left-1 || r.right>box.right+1 ||
                    document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)!==slot)
                  failures.push('Play time obscured: '+slot.getAttribute('aria-label'));
              }
              return failures;
            });
            assert.deepEqual(issues,[],platform+' '+width+'x'+height+' '+code+' '+JSON.stringify(issues));
          }
          if(mode==='webkit'){
            await page.locator('nav [data-panel="clockPanel"]').tap();
            const face=await page.locator('#clockFace').boundingBox();
            assert(Math.abs(face.height-Math.min(width,height))<1,'Dial should fill the shorter dimension');
            assert(Math.abs(face.width/face.height-1680/864)<.01,'Clock artwork must retain its aspect ratio');
            assert(Math.abs(face.x+face.width/2-width/2)<1&&Math.abs(face.y+face.height/2-height/2)<1,'Dial should stay centered');
            await page.locator('#closePanel').tap();
          }
        }
        await page.locator('#group').fill('Unsaved playlist');
        await times.last().fill('10:23:45');
        const edits=page.locator('.songActions .editActions button:visible');
        assert.equal(await edits.count(),4);
        await playlist.tap();
        assert(await editor.isHidden(),'Playlist view must hide the schedule');
        assert.equal(await edits.count(),0,'Playlist view must hide add, delete, cancel and save');
        assert.equal(await playlist.getAttribute('aria-expanded'),'false');
        assert(await page.locator('.songRow').isVisible());
        await playlist.tap();
        assert(await editor.isVisible());
        assert.equal(await edits.count(),4,'Schedule view must restore the editing buttons');
        assert.equal(await playlist.getAttribute('aria-expanded'),'true');
        assert.equal(await times.last().inputValue(),'10:23:45');
        assert.equal(await page.inputValue('#group'),'Unsaved playlist');
        if (mode==='reject') {
          await full.tap();
          assert.equal(await page.evaluate(()=>window.attempts),1);
          assert.equal(await times.last().inputValue(),'10:23:45');
        }
        if (mode==='webkit') {
          const original=await full.textContent();
          await full.tap();
          assert(await page.evaluate(()=>document.webkitFullscreenElement===document.documentElement));
          assert.notEqual(await full.textContent(),original);
          await full.tap();
          assert.equal(await page.evaluate(()=>document.webkitFullscreenElement),null);
          assert.equal(await full.textContent(),original);
        }
        const fileMenu=page.locator('#fileMenu summary');
        let normalLeft;
        if (mode==='webkit') {
          await page.setViewportSize({width:1024,height:690});
          await page.selectOption('#languagePicker','en');
          await page.waitForFunction(()=>document.documentElement.lang==='en');
          normalLeft=(await fileMenu.boundingBox()).x;
        }
        await page.locator('#saveSong').tap();
        await page.locator('#arm').tap();
        await page.waitForFunction(()=>document.getElementById('player').ended);
        assert(await page.locator('#arm').isChecked(),'Fullscreen '+mode+' stopped the schedule');
        if (mode==='webkit') {
          assert(await page.evaluate(()=>document.webkitFullscreenElement===document.documentElement),
            'Enabling the schedule should request WebKit fullscreen');
          assert(await fileMenu.isVisible());
          assert((await fileMenu.boundingBox()).x>=64,'File menu overlaps the iPad fullscreen exit control');
          await fileMenu.tap();
          assert(await page.locator('#fileMenu[open] [data-panel="databasePanel"]').isVisible());
          await fileMenu.tap();
          assert(await page.locator('#arm').isChecked(),'Using the File menu stopped the schedule');
          await full.tap();
          assert.equal(await page.evaluate(()=>document.webkitFullscreenElement),null);
          assert(Math.abs((await fileMenu.boundingBox()).x-normalLeft)<1,'File menu offset persisted after exit');
          assert(await page.locator('#arm').isChecked(),'Leaving WebKit fullscreen stopped the schedule');
        }
        assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
      }
      await context.close();
    }
    assert.deepEqual(errors,[]);
    console.log('PASS Windows fullscreen by touch and mouse, iPad clock and schedule layout, playlist edits, WebKit fullscreen File menu clearance and fullscreen fallback.');
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
