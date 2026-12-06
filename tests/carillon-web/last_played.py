"""Check history fallback and persistent manual playback tracking with logging disabled."""
import argparse
import functools
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


parser = argparse.ArgumentParser()
parser.add_argument("--web-root", type=Path, default=Path(__file__).resolve().parents[2])
parser.add_argument("--chromium")
args = parser.parse_args()
server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(args.web_root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/carillon-web/"

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(url)
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    page.evaluate("""async () => {
      const db=await ChurchStore.open(ChurchStore.original);
      const audio=await(await fetch('test-chime.mp3')).arrayBuffer();
      await ChurchStore.copyAudio(db,'new bell.mp3',new File([audio],'New Bell.mp3'));
      const tx=db.transaction(['profile','history'],'readwrite');
      const dates={from:'2020-01-01',to:'2099-12-31'};
      tx.objectStore('profile').put({revision:1,plan:{name:'Original schedule',playlistVersion:1,rules:[],windows:[],
        logging:false,songs:[{...dates,path:'New Bell.mp3',playlist:'Daily List',group:'Daily List',days:Array(7).fill(true),times:[],repeats:1}]}},'current');
      const log=tx.objectStore('history');
      log.put('Yesterday · Started Earlier bell',(Date.now()-60000)+'-1');
      log.put('Today · Stopped by operator',(Date.now()-50000)+'-1');
      await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no;});
      db.close();
    }""")
    ctx.set_offline(True)
    page.reload()
    expect(page.locator("#lastPlayed")).to_have_text("Earlier bell")
    expect(page.locator("#lastPlayedTime")).to_be_visible()
    expect(page.locator("#next")).to_have_text("Schedule paused")
    expect(page.locator("#play")).to_be_enabled()
    page.click("#play")
    expect(page.locator("#lastPlayed")).to_have_text("New Bell")
    played_at = page.locator("#lastPlayedTime").get_attribute("datetime")
    page.click("#stopAudio")
    expect(page.locator("#playerTitle")).to_have_text("Stopped")
    expect(page.locator("#lastPlayed")).to_have_text("New Bell")
    page.reload()
    expect(page.locator("#lastPlayed")).to_have_text("New Bell")
    expect(page.locator("#lastPlayedTime")).to_have_attribute("datetime", played_at)
    expect(page.locator("#heading")).to_have_text("Original schedule")
    page.locator('nav [data-panel="databasePanel"]').click()
    page.fill("#dbName", "Other database")
    page.locator("#createDb button").click()
    expect(page.locator("#heading")).to_have_text("Other database")
    expect(page.locator("#lastPlayed")).to_have_text("—")
    expect(page.locator("#lastPlayedTime")).to_be_hidden()
    print("PASS Last played history fallback, manual playback, stop, offline restart with logging disabled, and database isolation.")
    browser.close()
