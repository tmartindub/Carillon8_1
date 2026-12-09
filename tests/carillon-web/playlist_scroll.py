"""Verify a full song grid, reachable edit controls, and automatic MP3 retention."""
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
base = f"http://127.0.0.1:{server.server_port}/carillon-web/"
audio = (args.web_root / "carillon-web/test-chime.mp3").read_bytes()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    context = browser.new_context(has_touch=True)
    page = context.new_page()
    page.goto(base + "songs.html")
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    page.evaluate("""async () => {
        localStorage.setItem('carillon.copy.' + ChurchStore.original, 'off');
        const db = await ChurchStore.open(ChurchStore.original);
        const current = {revision:1, plan:{name:'Test church', rules:[], windows:[], playlistVersion:1}};
        current.plan.songs = Array.from({length:2000}, (_, i) => ({
            path:'Bell '+String(i).padStart(4, '0')+'.mp3', playlist:'Daily List',
            group:'Daily List', days:Array(7).fill(true), times:[], repeats:1
        }));
        const tx = db.transaction('profile', 'readwrite');
        tx.objectStore('profile').put(current, 'current');
        await new Promise((resolve,reject) => {tx.oncomplete=resolve; tx.onabort=reject;});
        db.close();
    }""")
    context.set_offline(True)
    page.reload()
    expect(page.locator("#libraryCount")).to_have_text("2000 songs")
    rail = page.get_by_role("scrollbar")
    at_end = "songs.scrollTop > 0 && songs.scrollHeight - songs.clientHeight - songs.scrollTop <= 2"
    for width, height in [(1024, 768), (1024, 680), (1024, 620), (768, 920)]:
        page.set_viewport_size({"width": width, "height": height})
        expect(rail).to_be_visible()
        rail.press("Home")
        rail.press("End")
        page.wait_for_function(at_end)
        page.locator(".songRow").last.tap()
        for button in page.locator(".editActions button").all():
            assert button.evaluate("""b => {
                const r=b.getBoundingClientRect();
                return b.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
            }"""), button.inner_text()

        for size in [6, 14, 16, 20]:
            page.evaluate("size => document.documentElement.style.fontSize=size+'px'", size)
            page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
            page.locator('#fields').evaluate('e=>e.scrollTop=0')
            geometry = page.evaluate("""() => {
                const shown=e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));};
                return {pageFits:document.documentElement.scrollHeight<=innerHeight+2,
                  days:[...document.querySelectorAll('.week input')].every(shown),
                  controls:[...document.querySelectorAll('.editActions button,.buttons button,#mute,nav button')].every(shown),
                  touch:[...document.querySelectorAll('.editActions button,.buttons button,nav button')].every(e=>e.getBoundingClientRect().height>=30)};
            }""")
            assert all(geometry.values()), (width, height, size, geometry, page.evaluate("({h:document.documentElement.scrollHeight,rects:[...document.querySelectorAll('main,aside,.work,.pane,.transport,footer,#fields')].map(e=>[e.className||e.tagName,e.getBoundingClientRect().top,e.getBoundingClientRect().bottom,e.scrollHeight,e.clientHeight])})"))
    page.evaluate("document.documentElement.style.fontSize=''")

    rail.press("Home")
    page.wait_for_function("songs.scrollTop === 0")
    thumb = rail.locator(":scope > *").bounding_box()
    track = rail.bounding_box()
    x = thumb["x"] + thumb["width"]/2
    page.mouse.move(x, thumb["y"] + thumb["height"]/2)
    page.mouse.down()
    page.mouse.move(x, track["y"] + track["height"] - 1, steps=8)
    page.mouse.up()
    page.wait_for_function(at_end)
    page.fill("#search", "Bell 0001")
    expect(rail).to_have_count(0)
    page.fill("#search", "")
    expect(rail).to_be_visible()
    rail.press("Home")
    area = page.locator("#songs").bounding_box()
    client = context.new_cdp_session(page)
    x, y = area["x"] + 50, area["y"] + area["height"] - 25
    for event, offset in [("touchStart", 0), ("touchMove", 30), ("touchMove", 60), ("touchMove", 110)]:
        client.send("Input.dispatchTouchEvent", {"type":event, "touchPoints":[{"x":x, "y":y-offset}]})
    client.send("Input.dispatchTouchEvent", {"type":"touchEnd", "touchPoints":[]})
    page.wait_for_function("songs.scrollTop > 0")

    # Deliberately fail the second copy to verify that only durable recordings become rows.
    page.evaluate("""() => {
        const copy=ChurchStore.copyAudio;
        ChurchStore.copyAudio=(db,key,file) => {
            if(file.name==='Full.mp3') throw new DOMException('Full', 'QuotaExceededError');
            return copy(db,key,file);
        };
    }""")
    files = [{"name":name, "mimeType":"audio/mpeg", "buffer":audio}
             for name in ["Sunday bells.mp3", "Full.mp3", "Later.mp3"]]
    page.set_input_files("#files", files)
    expect(page.locator("#state")).to_contain_text("1 kept for restart. Could not save Full.mp3")
    expect(page.locator("#libraryCount")).to_have_text("2001 songs")
    page.reload()
    expect(page.locator("#libraryCount")).to_have_text("2001 songs")
    page.fill("#search", "Sunday bells")
    page.locator(".songRow").tap()
    page.tap("#play")
    expect(page.locator("#playerTitle")).to_have_text("Sunday bells")
    page.wait_for_function("document.querySelector('audio').ended")
    browser.close()
    print("PASS 2,000-song grid, edit buttons, drag, swipe, keyboard, filter, storage failure and offline MP3 playback.")
