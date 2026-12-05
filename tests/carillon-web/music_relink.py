"""Test recursive folder relinking, user-resolved collisions and offline playback."""
import argparse
import functools
import tempfile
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
base = f"http://127.0.0.1:{server.server_port}/carillon-web/"
audio = (args.web_root / "carillon-web/test-chime.mp3").read_bytes()

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    root = Path(tmp)
    for name in ["First/nested/Hymn.mp3", "First/nested/Ignore.mp3",
                 "First/nested/readme.txt", "First/Easter/Shared.mp3",
                 "First/Christmas/Shared.mp3", "First/outside/Twin.mp3",
                 "Second/nested/Bells.mp3"]:
        file = root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(audio)
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    context = browser.new_context()
    page = context.new_page()
    page.goto(base)
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    original = page.evaluate("""async () => {
        const paths=['C:/old/Hymn.MP3','C:/old/Hymn.MP3','D:/Easter/Shared.mp3',
            'D:/Christmas/Shared.mp3','D:/old/Twin.mp3','D:/other/Twin.mp3','Z:/Bells.mp3','Z:/Missing.mp3'];
        const plan={name:'Test church',rules:[],windows:[],playlistVersion:1,
            songs:paths.map((path,i)=>({path,playlist:'Daily List',group:'Daily List',
                days:Array(7).fill(true),times:[{time:'10:00',enabled:true}],repeats:i+1}))};
        const db=await ChurchStore.open(ChurchStore.original),tx=db.transaction('profile','readwrite');
        tx.objectStore('profile').put({revision:1,plan},'current');
        await new Promise((yes,no)=>{tx.oncomplete=yes;tx.onabort=no;});
        db.close();
        return plan;
    }""")
    page.reload()
    page.locator('nav [data-panel="databasePanel"]').click()
    choose_folder = page.get_by_role("button", name="Choose music folder")
    expect(choose_folder).to_be_visible()
    assert page.locator("#relinkFolder").evaluate("input => input.webkitdirectory && !input.multiple")
    assert page.locator("#relinkFiles").evaluate("input => !input.webkitdirectory && input.multiple")
    # Simulate a Files picker returning a loose MP3 instead of a directory hierarchy.
    page.evaluate("""() => {
        const input=document.getElementById('relinkFolder'), picked=new DataTransfer();
        picked.items.add(new File(['bytes'], 'Hymn.MP3', {type:'audio/mpeg'}));
        input.files=picked.files;
        input.dispatchEvent(new Event('change', {bubbles:true}));
    }""")
    expect(page.locator("#relinkMessage")).to_contain_text("No recordings were changed")
    with page.expect_file_chooser() as picker:
        choose_folder.click()
    assert picker.value.element.get_attribute('id') == 'relinkFolder'
    page.locator("#relinkFolder").set_input_files(str(root / "First"))
    expect(page.locator("#relinkMessage")).to_contain_text("3 recordings linked")
    expect(page.locator("#relinkMessage")).to_contain_text("4 playlist entries still need")
    expect(page.locator("#relinkChoices select")).to_have_count(2)
    page.locator("#relinkChoices select").first.select_option("0")
    page.get_by_role("button", name="Link this recording").first.click()
    expect(page.locator("#relinkMessage")).to_contain_text("3 playlist entries still need")
    # A second folder augments the first, even if the browser is already offline.
    context.set_offline(True)
    page.locator("#relinkFolder").set_input_files(str(root / "Second"))
    expect(page.locator("#relinkMessage")).to_contain_text("1 recording linked")
    page.locator("#relinkFiles").set_input_files([
        {"name":"Missing.mp3","mimeType":"audio/mpeg","buffer":audio},
        {"name":"Unrelated.mp3","mimeType":"audio/mpeg","buffer":audio},
    ])
    expect(page.locator("#relinkMessage")).to_contain_text("1 playlist entry still needs")
    page.locator("#relinkMissingSummary").click()
    expect(page.locator("#relinkMissingPaths li")).to_have_text(["D:/other/Twin.mp3"])
    page.locator("#relinkFolder").set_input_files(str(root / "First"))
    expect(page.locator("#relinkMessage")).to_contain_text("0 recordings linked")
    expect(page.locator("#relinkChoices select")).to_have_count(1)
    actual = page.evaluate("""async () => {
        const db=await ChurchStore.open(ChurchStore.original);
        const current=await ChurchStore.get(db,'profile','current');
        const info=await ChurchStore.info(db);
        db.close();
        return {current,keys:info.map(i=>i.key).sort()};
    }""")
    assert actual["current"] == {"revision": 1, "plan": original}
    assert actual["keys"] == sorted("path:" + s.lower() for s in [
        "C:/old/Hymn.MP3", "D:/Easter/Shared.mp3", "D:/Christmas/Shared.mp3",
        "D:/old/Twin.mp3", "Z:/Bells.mp3", "Z:/Missing.mp3"])
    page.reload()
    expect(page.locator("#libraryCount")).to_have_text("8 songs")
    page.fill("#search", "Bells")
    page.locator(".songRow").click()
    expect(page.locator("#play")).to_be_enabled()
    page.locator("#play").click()
    expect(page.locator("#playerTitle")).to_have_text("Bells")
    page.wait_for_function("document.querySelector('audio').ended")
    browser.close()
    print("PASS recursive folder relink, multiple passes, duplicate confirmation, untouched schedule and offline playback.")
