'use strict';
// Playwright owns this disposable database. Every request, including /send, is fulfilled locally.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../../carillon-win-web');
const origin = 'https://reports.test';
const app = 'Westminster Chimes and Carillon Bells';
const organization = 'Wednesday & <b>Example Hall</b>';
const song = 'Save & Wednesday';
const playlist = 'Playlist <em>One</em>';
const reason = 'Wednesday & <i>Quiet</i>';
const mime = {'.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json', '.mp3':'audio/mpeg'};

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless:true, args:['--mute-audio']
  });
  try {
    const context = await browser.newContext({locale:'en-US', timezoneId:'America/New_York', serviceWorkers:'block'});
    const sent = [], errors = [];
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.href === 'https://gateway.test/send' && request.method() === 'POST') {
        const message = request.postDataJSON();
        sent.push(message);
        // Force the automatic report to retry after the operator switches languages.
        return route.fulfill({status:sent.length === 1 ? 503 : 200,
          json:{id:message.id,status:sent.length === 1 ? 'retry' : 'sent'}});
      }
      const file = path.resolve(root, '.' + url.pathname);
      if (request.method() !== 'GET' || url.origin !== origin || !file.startsWith(root + path.sep)) {
        errors.push('Unexpected request ' + url.origin + url.pathname);
        return route.abort();
      }
      try {
        return route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)] || 'application/octet-stream'});
      } catch { return route.fulfill({status:404,body:''}); }
    });
    await context.addInitScript(() => {
      // Only the explicit simulated ticks below may generate a notice or change the log.
      window.addEventListener('pageshow',event => event.stopImmediatePropagation(),true);
      const original = window.setInterval;
      window.setInterval = (fn, ms, ...args) => ms === 250 ? (window.reportTick = fn, 0) : original(fn, ms, ...args);
      const RealDate = Date;
      let time = Date.parse('2026-12-13T04:59:59-05:00');
      window.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [time])); }
        static now() { return time; }
      };
      window.advanceReport = () => { time+=1000; window.reportTick(); };
      // Capture the actual exported Blob in memory without creating a download.
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) window.exportedReport = fetch(this.href).then(response => response.text());
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/index.html');
    await page.waitForFunction(() => !document.getElementById('blackout').disabled);
    await page.evaluate(async ({organization, song, playlist, reason}) => {
      const db = await ChurchStore.open(ChurchStore.original), days = Array(7).fill(true);
      const plan = {name:organization, playlistVersion:1, logging:true, groups:[], windows:[],
        songs:[{path:song+'.mp3',playlist,group:playlist,from:'2020-01-01',to:'2099-12-31',times:['08:15:00'],days,repeats:1}],
        rules:[{id:1,label:reason,enabled:true,start:'05:00:01',end:'05:00:02',days}],
        mail:{email_enabled:1,morning_time:'05:00',morning_report_recipients:'reports@example.org',
          email_recipients:'alerts@example.org',test_recipient:'test@example.org',
          gateway_url:'https://gateway.test',gateway_key:'synthetic-report-unit-test-key-000000'}};
      const admin = Array.from({length:11}, (_, i) => {
        const at = Date.now() - (i+1)*1000;
        return {at,text:new Date(at).toLocaleString()+' · '+(i ? 'Operator note '+i : 'Font saved.')};
      });
      await ChurchStore.write(db, ['profile','history'], tx => {
        tx.objectStore('profile').put({revision:1,plan},'current');
        tx.objectStore('profile').put(admin,'administrationHistory');
        for (let i=0;i<21;i++) {
          const at = Date.now() - (i+1)*1000;
          const message = i === 0 ? 'Played Song: '+song : i === 1 ? 'Schedule started' : 'Fixture note '+i;
          tx.objectStore('history').put(ChurchStore.activityText(message, at), at+'-sample');
        }
      });
      db.close();
    }, {organization, song, playlist, reason});
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#log li').length === 21);
    const readRecords = () => page.evaluate(async () => {
      const db = await ChurchStore.open(ChurchStore.original);
      const result = await Promise.all([ChurchStore.all(db,'history'), ChurchStore.get(db,'profile','administrationHistory'),
        ChurchStore.get(db,'profile','current')]);
      db.close();
      return result;
    });
    const original = await readRecords();
    const switchTo = async code => {
      await page.selectOption('#languagePicker', code);
      await page.waitForFunction(code => document.documentElement.lang === code, code);
    };
    const tick = () => page.evaluate(() => window.advanceReport());
    async function delivery(index, kind, status='sent') {
      const id = await page.evaluate(async ({index,status}) => {
        const db = await ChurchStore.open(ChurchStore.original);
        try {
          for (let n=0;n<240;n++) {
            const job = (await ChurchStore.get(db,'profile','emailDelivery'))?.jobs[index];
            if (job?.status === status && job.deliveryNotice?.status === status && !job.leaseUntil) return job.id;
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
          throw Error('Delivery '+index+' did not reach '+status);
        } finally { db.close(); }
      }, {index,status});
      const job = sent.at(-1);
      assert.equal(job.id,id);
      assert.equal(job.kind,kind);
      assert.deepEqual(Object.keys(job).sort(), ['createdAt','id','kind','subject','text','to']);
      return job;
    }
    const es = require(path.join(root,'languages/es.json')), ar = require(path.join(root,'languages/ar.json'));
    const log = page.locator('#log li');
    const originalLog = await log.allTextContents();
    assert(originalLog[0].includes('Played Song: '+song));
    await page.click('nav [data-panel=reportsPanel]');
    await page.click('#reportPreview > summary');
    await page.waitForFunction(() => !document.getElementById('htmlReport').disabled);
    const english = await page.textContent('#reportText');
    for (const marker of ['CARILLON BELLS — DAILY REPORT',"── Today's schedule ──",
      '── Administration — last 10 entries ──','── Activity log — last 20 entries ──'])
      assert(english.includes(marker),'English gateway marker changed: '+marker);
    await page.click('#closePanel');
    for (const [code,pack] of [['es',es],['ar',ar]]) {
      await switchTo(code);
      const played = pack['Played Song: {song}'].replace('{song}',song);
      await page.click('nav [data-panel=history]');
      assert((await log.first().textContent()).includes(played));
      assert((await log.nth(1).textContent()).includes(pack['Schedule started']));
      await page.click('#closePanel');
      await page.click('nav [data-panel=reportsPanel]');
      await page.click('#reportPreview > summary');
      await page.click('#refreshReport');
      await page.waitForFunction(title => !document.getElementById('htmlReport').disabled &&
        document.getElementById('reportText').textContent.includes(title), pack['Daily report']);
      const preview = await page.textContent('#reportText');
      for (const value of [app, organization, song, playlist, reason, played, pack['Daily report'], pack['Today’s schedule'],
        pack['Administration — last 10 entries'],pack['Activity log — last 20 entries'],pack['Font saved.'],'Operator note 9','Fixture note 19'])
        assert(preview.includes(value),code+' preview missing '+value);
      assert.doesNotMatch(preview,/Operator note 10|Fixture note 20/);
      await page.click('#htmlReport');
      const exported = await page.evaluate(async () => {
        const doc = new DOMParser().parseFromString(await window.exportedReport,'text/html');
        return {text:doc.querySelector('pre').textContent, lang:doc.documentElement.lang, dir:doc.documentElement.dir,
          markup:doc.querySelectorAll('b,em,i,script').length};
      });
      assert.deepEqual(exported,{text:preview,lang:code,dir:code==='ar'?'rtl':'ltr',markup:0});
      await page.click('#closePanel');
    }
    await switchTo('en');
    assert.deepEqual(await log.allTextContents(),originalLog);
    assert.deepEqual(await readRecords(),original,'Language and report views must leave stored data intact');
    assert.equal(sent.length,0);
    await switchTo('es');
    await tick();
    const morning = await delivery(0,'morning','queued');
    assert.deepEqual(morning.to,['reports@example.org']);
    assert.equal(morning.subject,organization+' — '+app+' — '+es['Morning Health Report']);
    assert(morning.text.includes(es['Activity log — last 20 entries']) && morning.text.includes(song));
    await switchTo('ar');
    await page.click('nav [data-panel=reportsPanel]');
    await page.click('#retryEmail');
    assert.deepEqual(await delivery(0,'morning'),morning,'A retry must retain the original language, text, timestamps and ID');
    await page.click('[data-email-open=test]');
    for (const [kind, choice, subject] of [['test','test','Test Message'],['morning-test','morning','Morning Health Report']]) {
      await page.selectOption('#emailTestKind',choice);
      page.once('dialog', dialog => dialog.accept());
      await page.click('#testEmail');
      const message = await delivery(kind==='test'?1:2,kind);
      assert.equal(message.subject,organization+' — '+app+' — '+ar[subject]);
      assert.deepEqual(message.to,[kind==='test'?'test@example.org':'reports@example.org']);
      if (kind==='test') assert.equal(message.text,ar['The {app} email sending connection is working.'].replace('{app}',app));
      else assert(message.text.includes(ar['Today’s schedule']) && message.text.includes(organization));
    }
    await page.click('#closePanel');
    await page.click('nav [data-panel=reportsPanel]');
    await page.click('#reportPreview > summary');
    page.once('dialog', dialog => dialog.accept());
    await page.click('#mailReport');
    const daily = await delivery(3,'report');
    assert.equal(daily.subject,organization+' — '+app+' — '+ar['Daily Report']);
    assert.deepEqual(daily.to,['reports@example.org']);
    assert(daily.text.includes(ar['Activity log — last 20 entries']) && daily.text.includes(song));
    await page.click('#closePanel');
    for (const [second,notice] of [[1,ar['Silence started: {reason}'].replace('{reason}',reason)],
      [2,ar['Silence ended; previous manual mute restored']]]) {
      await tick();
      const alert = await delivery(second+3,'alert');
      assert(alert.subject.includes(ar['System Alert']) && alert.text.includes(notice) && alert.text.includes(organization));
      assert.deepEqual(alert.to,['alerts@example.org']);
      await log.filter({hasText:notice}).waitFor({state:'attached'});
    }
    const [records] = await readRecords();
    assert(records.some(line => line.endsWith(' - Silence started: '+reason)));
    assert(records.some(line => line.endsWith(' - Silence ended; previous manual mute restored')));
    assert.equal(sent.length,7);
    assert.deepEqual(errors,[]);
    console.log('PASS localized log, report limits and HTML safety, RTL, scheduled and test mail, unchanged retry and silence notices. All delivery mocked.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
