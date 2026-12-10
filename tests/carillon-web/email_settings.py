"""Verify visible email validation and a single save/close decision on iPad layouts."""
import argparse
import functools
import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


parser = argparse.ArgumentParser()
parser.add_argument("--web-root", type=Path, default=Path(__file__).resolve().parents[2])
parser.add_argument("--chromium")
args = parser.parse_args()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(args.web_root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/carillon-web/"
gateway = "https://gateway.example.org"
valid_key = "G" * 43
wrong_key = "A1b2C3d4E5f6G7h8"  # Synthetic 16-character app-password-shaped input.

snapshot = """async()=>{
  const db=await ChurchStore.open(ChurchStore.original);
  const current=await ChurchStore.get(db,'profile','current');
  const audio=await ChurchStore.get(db,'profile',['audio',MusicRelink.key('./Songs/Save Bell.mp3')]);
  const administration=await ChurchStore.get(db,'profile','administrationHistory')||[];
  const digest=await crypto.subtle.digest('SHA-256',await audio.arrayBuffer());db.close();
  return {songs:current.plan.songs,mail:current.plan.mail||null,audio:Array.from(new Uint8Array(digest)),administration};
}"""


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    for width, height in [(1024, 768), (768, 1024)]:
        context = browser.new_context(viewport={"width": width, "height": height}, has_touch=True)
        # Any accidental delivery is blocked and counted; no real gateway is contacted.
        sent = []

        def block_gateway(route):
            sent.append(route.request.url)
            route.abort()

        context.route("https://**/*", block_gateway)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.locator("#offline")).to_contain_text("Ready to open offline")
        page.evaluate("""async()=>{
          const db=await ChurchStore.open(ChurchStore.original);
          const data=await(await fetch('test-chime.mp3')).arrayBuffer();
          await ChurchStore.copyAudio(db,MusicRelink.key('./Songs/Save Bell.mp3'),new File([data],'Save Bell.mp3'));
          const song={path:'./Songs/Save Bell.mp3',playlist:'Daily List',group:'Daily List',
            from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),times:['12:00:00'],repeats:1};
          await new Promise((resolve,reject)=>{
            const tx=db.transaction('profile','readwrite');
            tx.objectStore('profile').put({revision:1,plan:{name:'Email settings fixture',logging:false,playlistVersion:1,songs:[song],rules:[],windows:[]}},'current');
            tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
          });db.close();
        }""")
        page.reload()
        expect(page.locator("#heading")).to_have_text("Email settings fixture")
        before = page.evaluate(snapshot)

        def reports():
            page.locator('nav [data-panel="reportsPanel"]').tap()
            page.locator("#emailMoreOptions").evaluate("e=>e.open=true")

        def error_visible(text):
            note = page.locator("#toolsMessage")
            expect(note).to_be_visible()
            expect(note).to_contain_text(text)
            expect(note).to_be_focused()
            assert note.evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}")

        def pending_only():
            expect(page.locator("#pendingClose")).to_be_visible()
            expect(page.locator("#adminFooter")).to_be_hidden()
            expect(page.locator("#pendingClose button:visible")).to_have_count(3)
            expect(page.locator("#overlay").get_by_role("button", name="Save", exact=True)).to_have_count(0)
            expect(page.locator("#overlay").get_by_role("button", name="Close", exact=True)).to_have_count(0)
            expect(page.locator("#overlay").get_by_role("button", name="Save and close", exact=True)).to_have_count(1)

        reports()
        expect(page.locator("#gateway_url")).to_be_hidden()
        expect(page.locator("#gateway_key")).to_be_hidden()
        expect(page.locator("#email_enabled")).to_be_visible()
        page.locator("#emailConnectionSetup > summary").tap()
        expect(page.get_by_text("Paste the gateway access key from your private iPad email setup file. The Gmail app password is already configured in the sending gateway.", exact=True)).to_be_visible()
        page.fill("#gateway_url", gateway)
        page.fill("#gateway_key", wrong_key)
        page.fill("#test_recipient", "operator@example.org")
        page.fill("#morning_report_recipients", "")
        page.fill("#morning_time", "")
        page.check("#email_enabled")
        page.locator("#saveAdmin").tap()
        error_visible("at least 32 characters")
        expect(page.locator("#toolsMessage")).to_contain_text("private iPad setup file")
        expect(page.locator("#toolsMessage")).to_contain_text("Gmail is already configured")
        expect(page.locator("#gateway_key")).to_have_value(wrong_key)
        page.locator("#closePanel").tap()
        pending_only()
        page.locator("#saveAndClose").tap()
        error_visible("at least 32 characters")
        pending_only()
        expect(page.locator("#gateway_key")).to_have_value(wrong_key)
        page.locator("#keepEditing").tap()
        expect(page.locator("#pendingClose")).to_be_hidden()
        expect(page.locator("#adminFooter")).to_be_visible()
        expect(page.locator("#gateway_key")).to_have_value(wrong_key)
        page.fill("#gateway_key", valid_key)
        page.locator("#closePanel").tap()
        pending_only()
        page.locator("#saveAndClose").tap()
        expect(page.locator("#overlay")).to_be_hidden()
        page.reload()
        reports()
        expect(page.locator("#gateway_key")).to_have_value(valid_key)
        expect(page.locator("#gateway_url")).to_have_value(gateway)
        expect(page.locator("#morning_time")).to_have_value("")
        expect(page.locator("#email_enabled")).to_be_checked()
        saved = page.evaluate(snapshot)
        assert saved["songs"] == before["songs"] and saved["audio"] == before["audio"]
        assert len(saved["administration"]) == 1
        assert re.search("email|reports", saved["administration"][0]["text"], re.I)
        assert valid_key not in str(saved["administration"])
        assert "operator@example.org" not in str(saved["administration"])
        assert gateway not in str(saved["administration"])

        # Invalid recipients retain the edit and expose the error in either save path.
        page.fill("#test_recipient", "invalid-recipient")
        page.locator("#saveAdmin").tap()
        error_visible("complete email addresses")
        page.locator("#closePanel").tap()
        pending_only()
        page.locator("#saveAndClose").tap()
        error_visible("complete email addresses")
        expect(page.locator("#test_recipient")).to_have_value("invalid-recipient")
        page.locator("#keepEditing").tap()
        expect(page.locator("#adminFooter")).to_be_visible()
        page.locator("#closePanel").tap()
        page.locator("#discardAndClose").tap()
        expect(page.locator("#overlay")).to_be_hidden()
        page.reload()
        reports()
        expect(page.locator("#test_recipient")).to_have_value("operator@example.org")

        # A database revision conflict must be visible, preserve the key, and allow discard.
        page.locator("#emailConnectionSetup > summary").tap()
        page.fill("#gateway_key", valid_key + "-pending")
        page.evaluate("""async()=>{
          const db=await ChurchStore.open(ChurchStore.original);
          const record=await ChurchStore.get(db,'profile','current');record.revision++;
          await new Promise((resolve,reject)=>{const tx=db.transaction('profile','readwrite');
            tx.objectStore('profile').put(record,'current');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
        }""")
        page.locator("#saveAdmin").tap()
        error_visible(re.compile("changed.*another window"))
        expect(page.locator("#gateway_key")).to_have_value(valid_key + "-pending")
        page.locator("#closePanel").tap()
        pending_only()
        page.locator("#saveAndClose").tap()
        error_visible(re.compile("changed.*another window"))
        pending_only()
        page.locator("#keepEditing").tap()
        page.locator("#closePanel").tap()
        page.locator("#discardAndClose").tap()
        expect(page.locator("#overlay")).to_be_hidden()
        page.reload()
        reports()
        expect(page.locator("#gateway_key")).to_have_value(valid_key)

        # Exercise a real save rejection from IndexedDB, then leave without hidden errors.
        page.locator("#emailConnectionSetup > summary").tap()
        page.fill("#gateway_key", valid_key + "-storage-test")
        page.evaluate("""()=>{
          const original=IDBDatabase.prototype.transaction;
          window.restoreEmailStorage=()=>{IDBDatabase.prototype.transaction=original;};
          IDBDatabase.prototype.transaction=function(stores,mode,...rest){
            if(mode==='readwrite'&&(Array.isArray(stores)?stores:[stores]).includes('profile'))
              throw new DOMException('Simulated settings storage failure','QuotaExceededError');
            return original.call(this,stores,mode,...rest);
          };
        }""")
        page.locator("#saveAdmin").tap()
        error_visible("Simulated settings storage failure")
        expect(page.locator("#gateway_key")).to_have_value(valid_key + "-storage-test")
        page.locator("#closePanel").tap()
        pending_only()
        page.locator("#saveAndClose").tap()
        error_visible("Simulated settings storage failure")
        pending_only()
        page.locator("#keepEditing").tap()
        expect(page.locator("#adminFooter")).to_be_visible()
        page.evaluate("restoreEmailStorage()")
        page.locator("#closePanel").tap()
        page.locator("#discardAndClose").tap()
        expect(page.locator("#overlay")).to_be_hidden()
        page.reload()
        final = page.evaluate(snapshot)
        assert final == saved
        assert not sent, sent
        assert not errors, errors
        context.close()
        print(f"PASS {width}x{height} touch email settings: visible 16-character app-password rejection and gateway-key help; 43-character gateway-key save/close/restart; recipient, revision and storage errors; one close-decision group; preserved edits; unchanged schedule and MP3.")
    browser.close()
