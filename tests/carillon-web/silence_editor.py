"""Exercise single-window silence drafts, validation, failure recovery and persistence."""
import argparse
import functools
import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--chromium')
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass
server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/carillon-web/'
snapshot = """async()=>{const db=await ChurchStore.open(ChurchStore.original);
 const current=await ChurchStore.get(db,'profile','current');
 const keys=await new Promise((ok,no)=>{const t=db.transaction('profile'),q=t.objectStore('profile').getAllKeys();q.onsuccess=()=>ok(q.result.filter(k=>Array.isArray(k)&&k[0]==='audio'));q.onerror=no});
 const audio=[];for(const k of keys){const b=await ChurchStore.get(db,'profile',k);audio.push([k,Array.from(new Uint8Array(await b.arrayBuffer()))])}db.close();return {plan:current.plan,audio}}"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width':1024,'height':768}, has_touch=True)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    expect(p.locator('#offline')).to_contain_text('Ready to open offline')
    p.evaluate("""async()=>{const db=await ChurchStore.open(ChurchStore.original),c={revision:1,plan:{name:'Silence regression',playlistVersion:1,logging:false,windows:[],rules:[],songs:[]}};
      const data=await(await fetch('test-chime.mp3')).arrayBuffer();await ChurchStore.copyAudio(db,'silence bell.mp3',new File([data],'Silence Bell.mp3'));
      c.plan.songs=[{path:'Silence Bell.mp3',playlist:'Daily',group:'Daily',days:Array(7).fill(true),from:'2020-01-01',to:'2099-12-31',times:['12:34:56'],repeats:1}];
      c.plan.rules=[{id:1,label:'Original first',enabled:false,days:Array(7).fill(false),start:'21:00:01',end:'06:00:02'},{id:2,label:'Original second',enabled:false,days:Array(7).fill(false),start:'',end:''},{id:37,label:'Imported extra',enabled:false,days:[false,false,true,false,false,false,false],start:'01:02:03',end:'04:05:06'}];
      const t=db.transaction('profile','readwrite');t.objectStore('profile').put(c,'current');await new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=no});db.close()}""")
    ctx.set_offline(True)
    p.reload()
    before = p.evaluate(snapshot)
    def open_silence():
        p.locator('nav [data-panel="silencePanel"]').click()
        expect(p.locator('#silenceEditor')).to_be_visible()
    def select(value):
        option = p.locator('#silenceWindow option').filter(has_text=re.compile(rf'^Window {value} —')).get_attribute('value')
        p.select_option('#silenceWindow',option)
    def save():
        p.locator('#saveAdmin').click()
        expect(p.locator('#toolsMessage')).to_have_text('Administration settings saved.')
    open_silence()
    expect(p.locator('#saveAdmin')).to_have_text('Save')
    labels = p.locator('#silenceWindow option').all_text_contents()
    assert len(labels)==13 and all(any(label.startswith(f'Window {i} —') for label in labels) for i in [*range(1,13),37]), labels
    expect(p.locator('[data-silence-day]')).to_have_count(7)
    select(1)
    p.fill('#silencePurpose','Monday overnight')
    p.check('#silenceEnabled')
    p.fill('#silenceStart','23:00:05')
    p.fill('#silenceEnd','06:00:07')
    p.locator('[data-silence-day="0"]').click()
    select(37)
    expect(p.locator('#silencePurpose')).to_have_value('Imported extra')
    p.fill('#silencePurpose','Retained imported extra')
    select(1)
    expect(p.locator('#silencePurpose')).to_have_value('Monday overnight')
    expect(p.locator('#silenceStart')).to_have_value('23:00:05')
    expect(p.locator('[data-silence-day="0"]')).to_have_attribute('aria-pressed','true')
    assert p.evaluate(snapshot)==before, 'Dropdown edits committed before Save'
    p.locator('#closePanel').click()
    expect(p.locator('#pendingClose')).to_be_visible()
    p.locator('#keepEditing').click()
    p.locator('#closePanel').click()
    p.locator('#saveAndClose').click()
    expect(p.locator('#overlay')).to_be_hidden()
    saved=p.evaluate(snapshot)
    assert saved['audio']==before['audio'] and saved['plan']['songs']==before['plan']['songs']
    assert len(saved['plan']['rules'])==13
    rules={r['id']:r for r in saved['plan']['rules']}
    assert rules[37]['label']=='Retained imported extra' and rules[37]['start']=='01:02:03'
    assert rules[1]['start']=='23:00:05' and rules[1]['days']==[True,False,False,False,False,False,False]
    assert p.evaluate("""plan=>[new Date(2026,11,7,23,0,4),new Date(2026,11,7,23,0,5),new Date(2026,11,8,6,0,6),new Date(2026,11,8,6,0,7)].map(t=>BellSchedule.silence(plan,t))""",saved['plan'])==['','Monday overnight','Monday overnight','']
    assert not p.evaluate("""()=>BellSchedule.silence({windows:[],rules:[{enabled:true,label:'Equal',days:Array(7).fill(true),start:'12:00:00',end:'12:00:00'}]},new Date(2026,11,7,12))""")
    p.reload()
    open_silence()
    select(1)
    p.uncheck('#silenceEnabled')
    save()
    disabled=p.evaluate(snapshot)
    r=next(r for r in disabled['plan']['rules'] if r['id']==1)
    assert not r['enabled'] and r['start']=='23:00:05' and r['days'][0]
    select(2)
    p.check('#silenceEnabled')
    p.locator('#saveAdmin').click()
    expect(p.locator('#toolsMessage')).to_contain_text(re.compile('Start and End', re.I))
    expect(p.locator('#silenceEnabled')).to_be_checked()
    assert p.evaluate(snapshot)==disabled
    p.locator('#closePanel').click()
    p.locator('#discardAndClose').click()
    expect(p.locator('#overlay')).to_be_hidden()
    open_silence()
    select(37)
    p.locator('#clearRule').click()
    expect(p.locator('#silenceEnabled')).not_to_be_checked()
    expect(p.locator('#silenceStart')).to_have_value('')
    expect(p.locator('#silenceEnd')).to_have_value('')
    assert p.locator('[data-silence-day]').evaluate_all("es=>es.every(e=>e.getAttribute('aria-pressed')==='false')")
    select(1)
    expect(p.locator('#silencePurpose')).to_have_value('Monday overnight')
    expect(p.locator('#silenceStart')).to_have_value('23:00:05')
    expect(p.locator('[data-silence-day="0"]')).to_have_attribute('aria-pressed','true')
    assert p.evaluate(snapshot)==disabled, 'Clear committed or changed another saved window'
    p.locator('#cancelAdmin').click()
    select(37)
    p.fill('#silencePurpose','Quota draft')
    p.evaluate("""()=>{const original=IDBDatabase.prototype.transaction;window.restoreSilenceStorage=()=>{IDBDatabase.prototype.transaction=original;};
      IDBDatabase.prototype.transaction=function(stores,mode,...rest){if(mode==='readwrite'&&(Array.isArray(stores)?stores:[stores]).includes('profile'))throw new DOMException('Simulated silence quota failure','QuotaExceededError');return original.call(this,stores,mode,...rest)}}""")
    p.locator('#saveAdmin').click()
    expect(p.locator('#toolsMessage')).to_contain_text('Simulated silence quota failure')
    expect(p.locator('#silencePurpose')).to_have_value('Quota draft')
    p.evaluate('restoreSilenceStorage()')
    assert p.evaluate(snapshot)==disabled
    p.fill('#silencePurpose','Stale draft')
    p.evaluate("""async()=>{const db=await ChurchStore.open(ChurchStore.original),c=await ChurchStore.get(db,'profile','current');c.revision++;
      const t=db.transaction('profile','readwrite');t.objectStore('profile').put(c,'current');await new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=no});db.close()}""")
    p.locator('#saveAdmin').click()
    expect(p.locator('#toolsMessage')).to_contain_text(re.compile('changed.*another window'))
    expect(p.locator('#silencePurpose')).to_have_value('Stale draft')
    p.locator('#closePanel').click()
    p.locator('#discardAndClose').click()
    p.reload()
    assert p.evaluate(snapshot)==disabled
    p.locator('#arm').check()
    p.wait_for_function("document.querySelector('audio').ended")
    open_silence()
    for selector in ['#silenceWindow','#silencePurpose','#silenceEnabled','#silenceStart','#silenceEnd','[data-silence-day="0"]']:
        expect(p.locator(selector)).to_be_disabled()
    p.locator('#closePanel').click()
    p.locator('#arm').uncheck()
    assert not errors, errors
    ctx.close()
    browser.close()
server.shutdown()
print('PASS silence IDs and staged dropdown drafts, seconds/overnight/equal boundaries, save/discard, disabled retention, validation, quota/stale drafts, offline persistence, unchanged songs/audio and armed locking.')
