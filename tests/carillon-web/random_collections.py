"""Verify seasonal random playback reuses retained recordings without recopying them."""
import argparse
import datetime
import functools
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--web-root', type=Path, default=Path(__file__).resolve().parents[2])
parser.add_argument('--chromium')
args = parser.parse_args()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(args.web_root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/carillon-web/'

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium)
    context = browser.new_context(viewport={'width': 1024, 'height': 680}, timezone_id='UTC')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.clock.install(time=datetime.datetime(2026, 12, 9, 12, tzinfo=datetime.timezone.utc))
    page.goto(url)
    expect(page.locator('#offline')).to_contain_text('Ready to open offline')
    page.evaluate('''async () => {
      const bytes=await (await fetch('test-chime.mp3')).arrayBuffer();
      const db=await ChurchStore.open(ChurchStore.original);
      const base={playlist:'Daily List',group:'Daily List',from:'2026-01-01',to:'2026-12-31',days:Array(7).fill(true),times:[],repeats:1};
      const plan={name:'Random collection regression',playlistVersion:1,rules:[],windows:[],songs:[
        {...base,path:'Random Music Generator.mp3'},
        {...base,path:'.\\\\Songs\\\\Joyful Music\\\\Scheduled Peal.mp3'},
        {...base,path:'.\\\\Random_songs\\\\Fallback Peal.mp3'}
      ],rotation:[{slot:'1',folder:'.\\\\Random_songs'},{slot:'2',folder:'Joyful Music',start:'12-1',end:'12-15'}]};
      const tx=db.transaction('profile','readwrite');tx.objectStore('profile').put({revision:1,plan},'current');
      tx.objectStore('profile').put('preserve this user value','unrelated-user-data');
      await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no;});
      await ChurchStore.copyAudio(db,MusicRelink.key(plan.songs[1].path),new File([bytes],'Scheduled Peal.mp3',{type:'audio/mpeg'}));
      await ChurchStore.copyAudio(db,MusicRelink.key(plan.songs[2].path),new File([bytes],'Fallback Peal.mp3',{type:'audio/mpeg'}));
      await ChurchStore.copyAudio(db,'pool:'+JSON.stringify('./JOYFUL MUSIC/')+':other peal.mp3',new File([bytes],'Other Peal.mp3',{type:'audio/mpeg'}));
      db.close();
    }''')
    context.set_offline(True)
    page.reload()
    page.click('nav [data-panel=randomPanel]')
    expect(page.locator('#randomStatus')).to_contain_text('Joyful Music (slot 2). 2 recordings ready')
    row = page.locator('#randomRows tr').nth(1)
    row.locator('[data-key=folder]').click()
    expect(page.locator('#poolCount')).to_contain_text('2 linked MP3s')
    # Both user-entered annual formats and string slot numbers retain the seasonal override.
    row.locator('[data-key=start]').fill('12-1')
    row.locator('[data-key=end]').fill('12/15')
    row.locator('[data-key=folder]').fill(' .\\JOYFUL MUSIC\\ ')
    page.click('#saveAdmin')
    expect(page.locator('#toolsMessage')).to_contain_text('Administration settings saved')
    expect(page.locator('#randomStatus')).to_contain_text('2 recordings ready')
    page.click('#closePanel')
    page.get_by_role('button', name='Random Music Generator', exact=False).click()
    page.click('#play')
    page.wait_for_function("/Played Song: (Other|Scheduled) Peal/.test(document.querySelector('#log').textContent)")
    page.wait_for_function("document.querySelector('audio').ended")
    assert 'Played Song: Fallback Peal' not in page.locator('#log').inner_text()
    page.reload()
    page.click('nav [data-panel=randomPanel]')
    expect(page.locator('#randomStatus')).to_contain_text('2 recordings ready')
    assert page.evaluate('''() => [1,9,15,16].map(day=>OperatorTools.activeSlot({rotation:[
      {slot:1,folder:'Fallback'},{slot:2,folder:'Joyful Music',start:'12-1',end:'12-15'}
    ]},new Date(2026,11,day)).folder)''') == ['Joyful Music'] * 3 + ['Fallback']
    assert page.evaluate('''() => OperatorTools.activeSlot({rotation:[{slot:1,folder:'A'},
      {slot:2,folder:'B',start:'2000-12-20',end:'2000-01-04'}]},new Date(2027,0,2)).folder''') == 'B'
    # A failed recording import must not commit the new collection settings.
    page.evaluate('''() => {
      window.originalCopyAudio=ChurchStore.copyAudio;
      ChurchStore.copyAudio=async()=>{throw new DOMException('Synthetic full storage','QuotaExceededError');};
    }''')
    row = page.locator('#randomRows tr').nth(1)
    row.locator('[data-key=folder]').fill('Changed collection')
    recording = {'name': 'New Peal.mp3', 'mimeType': 'audio/mpeg', 'buffer': (args.web_root / 'carillon-web/test-chime.mp3').read_bytes()}
    with page.expect_file_chooser() as picker:
        row.locator('button').click()
    picker.value.set_files(recording)
    page.click('#saveAndClose') if page.locator('#saveAndClose').is_visible() else page.click('#saveAdmin')
    expect(page.locator('#toolsMessage')).to_contain_text('Collection settings were not changed')
    expect(page.locator('#overlay')).to_be_visible()
    stored = page.evaluate('''async () => {
      const db=await ChurchStore.open(ChurchStore.original);
      const value=await ChurchStore.get(db,'profile','current');db.close();return value.plan.rotation[1].folder;
    }''')
    assert stored == '.\\JOYFUL MUSIC\\'
    page.evaluate('() => {ChurchStore.copyAudio=window.originalCopyAudio;}')
    page.click('#closePanel')
    page.click('#discardAndClose')
    # A shared short folder name cannot silently combine unrelated source folders.
    page.evaluate('''async () => {
      const db=await ChurchStore.open(ChurchStore.original),current=await ChurchStore.get(db,'profile','current');
      const song={...current.plan.songs[1],path:'./Archive/Joyful Music/Archive Peal.mp3'};
      const bytes=await (await fetch('test-chime.mp3')).arrayBuffer();
      await ChurchStore.copyAudio(db,MusicRelink.key(song.path),new File([bytes],'Archive Peal.mp3',{type:'audio/mpeg'}));
      current.plan.songs.push(song);current.revision++;
      const tx=db.transaction('profile','readwrite');tx.objectStore('profile').put(current,'current');
      await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no;});db.close();
    }''')
    page.reload()
    page.click('nav [data-panel=randomPanel]')
    expect(page.locator('#randomStatus')).to_contain_text('1 recording ready')
    page.locator('#randomRows tr').nth(1).locator('[data-key=folder]').fill('Songs/Joyful Music')
    page.click('#saveAdmin')
    expect(page.locator('#toolsMessage')).to_contain_text('Administration settings saved')
    expect(page.locator('#randomStatus')).to_contain_text('1 recording ready')
    page.click('#closePanel')
    # Revision validation protects existing bytes from stale-tab writes.
    assert page.evaluate('''async () => {
      const db=await ChurchStore.open(ChurchStore.original),current=await ChurchStore.get(db,'profile','current');
      const key=MusicRelink.key(current.plan.songs[1].path),before=await ChurchStore.get(db,'profile',['audio',key]);
      let rejected=false;try{await ChurchStore.copyAudio(db,key,new File(['wrong'],'Scheduled Peal.mp3'),current.revision-1);}catch{rejected=true;}
      const after=await ChurchStore.get(db,'profile',['audio',key]);
      const userValue=await ChurchStore.get(db,'profile','unrelated-user-data');db.close();
      return rejected&&before.size===after.size&&userValue==='preserve this user value';
    }''')
    assert not errors, errors
    browser.close()

server.shutdown()
print('PASS seasonal dates, legacy collection aliases, retained schedule-audio reuse, random playback after reload, failed import preservation, and stale-audio write protection.')
