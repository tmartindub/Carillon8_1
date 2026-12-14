'use strict';
// Exercise the packaged languages and the real service worker on an isolated loopback origin.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '../../carillon-win-web');
const scope = '/Carillon8_1/carillon-win-web/';
const codes = 'ar bg bn cs de el en es fa fi tl fr he hi hr hu id it ja ko pl ps pt ro ru sk sr sv th tr uk ur vi zh-CN zh-TW'.split(' ');
const rtl = new Set(['ar', 'fa', 'he', 'ps', 'ur']);
const labels = {
  'Save': '#saveSong',
  'Play song': '#play',
  'Times to play': 'label:has(#repeat)',
  'Play times': '#fields small:has(+ .timeGrid)'
};
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg', '.png': 'image/png', '.webp': 'image/webp'
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const file = path.resolve(root, url.pathname.slice(scope.length) || 'index.html');
  if (req.method !== 'GET' || !url.pathname.startsWith(scope) || !file.startsWith(root + path.sep)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const bytes = await fs.readFile(file);
    res.writeHead(200, {'Content-Type': mime[path.extname(file)] || 'application/octet-stream'}).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

(async () => {
  const folder = path.join(root, 'languages');
  const files = (await fs.readdir(folder)).filter(name => name.endsWith('.json'));
  assert.deepEqual(files.sort(), codes.map(code => code + '.json').sort(), 'Expected exactly 35 language files');
  const packs = {};
  for (const code of codes) {
    const pack = JSON.parse(await fs.readFile(path.join(folder, code + '.json'), 'utf8'));
    for (const [key, value] of Object.entries(pack)) {
      assert(typeof value === 'string' && value.trim(), code + ' has an empty or invalid translation for ' + key);
    }
    for (const key of Object.keys(labels)) assert(pack[key], code + ' is missing ' + key);
    packs[code] = pack;
  }
  const keys = Object.keys(packs.en).sort();
  for (const code of codes) assert.deepEqual(Object.keys(packs[code]).sort(), keys, code + ' catalog differs from English');
  for (const key of keys) {
    const placeholders = key.match(/\{\w+\}/g) || [];
    for (const code of codes) {
      assert.deepEqual((packs[code][key].match(/\{\w+\}/g) || []).sort(), placeholders.sort(), code + ' changed a field in ' + key);
    }
  }
  assert.match(packs.es.Save, /^guardar$/iu);
  assert.match(packs.es['Play song'], /reproducir/iu);
  assert.match(packs.es['Times to play'], /veces|repeticiones|reproducciones/iu);
  assert.match(packs.es['Play times'], /horas|horarios/iu);
  assert.doesNotMatch(Object.keys(labels).map(key => packs.es[key]).join(' '), /juga|juego|ahorr/iu);

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const errors = [];
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true, args: ['--mute-audio']
    });
    for (const [locale, expected] of [['de-AT', 'de'], ['nl-NL', 'en'], ['zh-HK', 'zh-TW'], ['fil-PH','tl'], ['da-DK','fr'], ['es-MX', 'es']]) {
      const offlineTest = locale === 'es-MX';
      const context = await browser.newContext({locale, serviceWorkers: offlineTest ? 'allow' : 'block'});
      if(locale==='da-DK')await context.addInitScript(()=>Object.defineProperty(navigator,'languages',{value:['da-DK','fr-CA','en-US']}));
      await context.route('**/*', route => {
        const request = route.request();
        if (new URL(request.url()).origin === origin && request.method() === 'GET') return route.continue();
        errors.push('Unexpected request ' + request.url());
        return route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      const picker = page.locator('#languagePicker');
      async function checkLanguage(code) {
        await page.waitForFunction(({code, save}) =>
          document.documentElement.lang === code && document.querySelector('#languagePicker')?.value === code &&
          document.querySelector('#saveSong')?.textContent.trim() === save && !document.querySelector('#blackout')?.disabled,
          {code, save: packs[code].Save}, {timeout: 10000});
        assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).direction), rtl.has(code) ? 'rtl' : 'ltr', code);
        for (const [key, selector] of Object.entries(labels)) {
          assert.equal((await page.locator(selector).textContent()).trim(), packs[code][key], code + ' ' + key);
        }
      }
      await page.goto(origin + scope);
      await checkLanguage(expected);
      if (offlineTest) {
        const options = await picker.locator('option').evaluateAll(items => items.map(item => item.value));
        assert.deepEqual(options.sort(), [...codes].sort());
        await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout: 15000});
        await context.setOffline(true);
        const missing = await page.evaluate(async codes => {
          const uncached = [];
          for (const code of codes) {
            if (!await caches.match('languages/' + code + '.json')) uncached.push(code);
          }
          return uncached;
        }, codes);
        assert.deepEqual(missing, [], 'Some language packs are absent from the offline cache');
        await page.fill('#group', 'New group Wednesday');
        await page.fill('#repeat', '4');
        const initialTheme = await page.inputValue('#theme');
        for (const code of codes) {
          await picker.selectOption(code);
          await checkLanguage(code);
          assert.equal(await page.inputValue('#theme'), initialTheme);
          assert.equal(await page.inputValue('#group'), 'New group Wednesday');
          assert.equal(await page.inputValue('#repeat'), '4');
          assert.equal((await page.locator('.week label').nth(2).textContent()).trim(), packs[code].Wednesday);
          assert.equal((await page.locator('[data-silence-day]').nth(2).textContent()).trim(), packs[code].Wednesday);
          assert(!(await page.locator('.timeGrid input').first().getAttribute('aria-label')).includes('{number}'));
          const sample=await page.evaluate(async()=>{
            const language=Language.snapshot(),now=new Date();
            const report=await SystemReport.text({
              reportHistory:async()=>[{at:now.getTime(),text:'Played Song: Save {song} & Wednesday'}],
              reportAdministration:async()=>[{at:now.getTime(),text:now.toLocaleString()+' · Administration settings saved: System, Email / reports.'}]
            },{now,plan:{name:'Sample',songs:[],rules:[],windows:[]}},language);
            return {
              report,
              silence:language.message('Silence started: Save'),
              maintenance:language.message('Total Songs played yesterday: 17'),
              alert:language.message('Scheduled playback failed: Select the MP3 for Save.mp3'),
              finished:language.message('Daily 30-day log trim completed')
            };
          });
          const pack=packs[code];
          for(const key of ['No scheduled songs today.','Administration — last 10 entries','Activity log — last 20 entries','Email / reports','System']){
            assert(sample.report.includes(pack[key]),code+' missing report text '+key);
          }
          assert(sample.report.includes(pack['Played Song: {song}'].replace('{song}','Save {song} & Wednesday')));
          assert.equal(sample.silence,pack['Silence started: {reason}'].replace('{reason}','Save'));
          assert.equal(sample.maintenance,pack['Total Songs played yesterday: {count}'].replace('{count}','17'));
          assert.equal(sample.alert,pack['Scheduled playback failed: {detail}'].replace('{detail}',pack['Select the MP3 for {song}'].replace('{song}','Save.mp3')));
          assert.equal(sample.finished,pack['Daily 30-day log trim completed']);
        }
        await page.click('#cancelEdit');
        await page.locator('.timeGrid input').first().fill('12:15:00');
        await page.click('#saveSong');
        await page.waitForFunction(saved=>document.getElementById('state').textContent===saved,packs[codes.at(-1)]['Schedule saved.']);
        await page.check('#arm');
        await picker.selectOption('es');
        await checkLanguage('es');
        assert(await page.isChecked('#arm'), 'Changing language paused the schedule');
        await page.uncheck('#arm');
        await page.evaluate(()=>document.fullscreenElement && document.exitFullscreen());
        // A manual choice must survive reopening, even when it differs from the browser locale.
        for (const code of ['de', 'en']) {
          await picker.selectOption(code);
          await checkLanguage(code);
          const response = await page.reload();
          assert(response.fromServiceWorker(), 'The offline page did not come from the service worker');
          await checkLanguage(code);
        }
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
    console.log('PASS 35 real language catalogs, Spanish controls, locale matching and fallback, offline switching, RTL and persisted offline reloads.');
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
