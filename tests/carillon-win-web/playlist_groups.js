'use strict';
// Pass the shared site's directory as the first argument to test it instead of the mirror.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(process.argv[2] || path.join(__dirname, '../../carillon-win-web'));
const origin = 'https://playlist-groups.test';
const mime = {'.html':'text/html', '.css':'text/css', '.js':'application/javascript',
  '.json':'application/json', '.mp3':'audio/mpeg', '.webp':'image/webp', '.png':'image/png'};

(async () => {
  const browser = await chromium.launch({headless:true, args:['--mute-audio'],
    executablePath:process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const errors=[];
  try {
    for (const tablet of [false,true]) {
      const context=await browser.newContext({
        viewport:tablet ? {width:1024,height:690} : {width:1366,height:768},
        hasTouch:tablet,locale:'en-US',serviceWorkers:'block'
      });
      if (tablet) await context.addInitScript(()=>Object.defineProperty(navigator,'platform',{value:'iPad'}));
      await context.route('**/*',async route=>{
        const request=route.request(),url=new URL(request.url()),file=path.resolve(root,'.'+url.pathname);
        if (request.method()!=='GET'||url.origin!==origin||!file.startsWith(root+path.sep)) {
          errors.push(request.method()+' '+url.origin);
          return route.abort();
        }
        await route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
      });
      const page=await context.newPage();
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin+'/index.html');
      await page.waitForSelector('#blackout:enabled');
      const group=page.locator('#group'), picker=page.locator('#groupPicker'), options=picker.locator('option');
      assert.equal(await page.locator('html.ipad-layout').count(),Number(tablet));
      assert.equal(await page.getByRole('combobox',{name:'Playlist group',exact:true}).getAttribute('id'),'groupPicker');
      assert.deepEqual(await options.allTextContents(),['Daily List']);
      assert.equal(await group.inputValue(),'Daily List');

      // A name entered directly on a song remains available without an administration row.
      await group.fill('harbor music');
      await page.click('#saveSong');
      await options.filter({hasText:'harbor music'}).waitFor({state:'attached'});
      await page.reload();
      await page.waitForSelector('#blackout:enabled');
      assert.equal(await group.inputValue(),'harbor music');
      assert.equal(await picker.inputValue(),'harbor music');
      assert.deepEqual((await options.allTextContents()).sort(),['Daily List','harbor music']);

      // The first row matches the existing name except for case. The second has no songs yet.
      await page.click('nav [data-panel="groupsPanel"]');
      for (const name of ['Harbor Music','Wednesday & Friends']) {
        await page.click('#addGroup');
        const row=page.locator('#groupRows tr').last();
        await row.locator('[data-key=name]').fill(name);
        await row.locator('[data-key=start]').fill('2025-01-01');
        await row.locator('[data-key=end]').fill('2099-12-31');
        await row.locator('[data-key=time]').fill('09:30:00');
      }
      await page.click('#saveAdmin');
      await page.waitForFunction(()=>document.getElementById('toolsMessage').textContent==='Administration settings saved.');
      await page.click('#closePanel');
      const expected=['Daily List','Harbor Music','Wednesday & Friends'];
      assert.deepEqual((await options.allTextContents()).sort(),expected);
      assert.equal(await picker.inputValue(),'Harbor Music');
      assert.equal(await page.locator('.timeGrid input').first().inputValue(),'09:30:00');
      await picker.selectOption('Daily List');
      assert.equal(await group.inputValue(),'Daily List');
      await page.click('#cancelEdit');
      assert.equal(await group.inputValue(),'harbor music');
      assert.equal(await picker.inputValue(),'Harbor Music');

      await group.fill('Unsaved name');
      await page.selectOption('#languagePicker','de');
      await page.waitForFunction(()=>document.documentElement.lang==='de');
      assert.equal(await group.inputValue(),'Unsaved name');
      const german=JSON.parse(await fs.readFile(path.join(root,'languages/de.json'),'utf8'));
      assert.equal(await page.getByRole('combobox',{name:german['Playlist group'],exact:true}).getAttribute('id'),'groupPicker');
      assert.deepEqual((await options.allTextContents()).sort(),expected,'Do not translate user group names');
      if (tablet) await page.setViewportSize({width:768,height:975});
      assert(await picker.evaluate(el=>{
        const r=el.getBoundingClientRect(),field=document.getElementById('group').getBoundingClientRect();
        return r.width>=30 && Math.abs(r.y-field.y)<=1 && Math.abs(r.bottom-field.bottom)<=1 &&
          document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
      }),'Group picker should be aligned and reachable');
      await picker.selectOption('Wednesday & Friends');
      assert.equal(await group.inputValue(),'Wednesday & Friends');
      await page.click('#saveSong');
      await page.locator('#songs summary').filter({hasText:'Wednesday & Friends'}).waitFor();
      await page.reload();
      await page.waitForSelector('#blackout:enabled');
      assert.equal(await group.inputValue(),'Wednesday & Friends');
      assert.equal(await picker.inputValue(),'Wednesday & Friends');
      assert.deepEqual((await options.allTextContents()).sort(),expected);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    console.log('PASS playlist groups on desktop and tablet, typed names, administration, duplicates, cancel, translation, save and reload.');
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
