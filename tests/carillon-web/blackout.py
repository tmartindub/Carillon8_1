"""Verify that an in-page blackout does not interrupt actual scheduled audio."""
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
    ctx = browser.new_context(viewport={"width": 1024, "height": 768}, has_touch=True, timezone_id="UTC")
    ctx.add_init_script("""
        const WallClock=Date;
        let wall=new WallClock(2026,11,6,11,59,58).getTime(),mono=0;
        window.Date=class extends WallClock{
          constructor(...args){super(...(args.length?args:[wall]));}
          static now(){return wall;}
        };
        Object.defineProperty(performance,'now',{value:()=>mono});
        const originalInterval=setInterval;
        window.setInterval=(fn,ms,...args)=>{
          if(ms!==250)return originalInterval(fn,ms,...args);
          window.advance=amount=>{wall+=amount;mono+=amount;fn();};
          return 0;
        };
    """)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(url)
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    ctx.set_offline(True)
    page.locator(".timeGrid input").first.fill("12:00:00")
    page.locator("#saveSong").click()
    expect(page.locator("#state")).to_have_text("Schedule saved.")
    page.locator("#arm").tap()
    page.wait_for_function("document.querySelector('audio').ended")
    expect(page.locator("#lastPlayed")).to_have_text("—")
    page.locator("#blackout").tap()
    screen = page.locator("#blackoutScreen")
    expect(screen).to_be_visible()
    page.wait_for_function("document.fullscreenElement?.id === 'blackoutScreen'")
    expect(page.locator("#operator")).to_have_attribute("aria-hidden", "true")
    assert page.evaluate("!document.hidden")
    expect(page.locator('meta[name="theme-color"]')).to_have_attribute("content", "#000000")
    def covers_viewport():
        width,height=page.evaluate("[innerWidth,innerHeight]")
        assert screen.bounding_box() == {"x": 0, "y": 0, "width": width, "height": height}
        assert screen.evaluate("e=>getComputedStyle(e).backgroundColor") == "rgb(0, 0, 0)"
    covers_viewport()
    # Let the real scheduler dispatch a bell, with the overlay still present and the network off.
    page.evaluate("advance(2175)")
    expect(page.locator("#log")).to_contain_text("Played Song: Starter chime")
    expect(page.locator("#lastPlayed")).to_have_text("Starter chime")
    expect(page.locator("#lastPlayedTime")).to_have_attribute("datetime", "2026-12-06T12:00:00.175Z")
    expect(page.locator("#arm")).to_be_checked()
    expect(screen).to_be_visible()
    page.touchscreen.tap(1000, 740)
    expect(screen).to_be_hidden()
    page.wait_for_function("document.fullscreenElement === null")
    expect(page.locator("#arm")).to_be_checked()
    expect(page.locator("#blackout")).to_be_focused()
    assert page.locator("#operator").get_attribute("aria-hidden") is None
    expect(page.locator('meta[name="theme-color"]')).to_have_attribute("content", "#15354f")
    page.set_viewport_size({"width": 768, "height": 1024})
    page.locator("#blackout").press("Enter")
    page.wait_for_function("document.fullscreenElement?.id === 'blackoutScreen'")
    covers_viewport()
    expect(screen).to_be_focused()
    screen.press("Tab")
    expect(screen).to_be_focused()
    screen.press("Escape")
    expect(screen).to_be_hidden()
    page.locator("#blackout").tap()
    page.evaluate("""() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect(screen).to_be_hidden()
    expect(page.locator("#arm")).not_to_be_checked()
    expect(page.locator("#state")).to_contain_text("Page left the foreground.")
    expect(page.locator("#lastPlayed")).to_have_text("Starter chime")
    page.reload()
    expect(page.locator("#lastPlayed")).to_have_text("Starter chime")
    expect(page.locator("#lastPlayedTime")).to_have_attribute("datetime", "2026-12-06T12:00:00.175Z")
    assert not errors, errors
    print("PASS actual fullscreen blackout covers portrait and landscape, plays scheduled audio offline, restores controls, and reveals the stop message when backgrounded.")

    # Model Safari 15's prefixed API, including its void return and browser gesture exit.
    legacy = browser.new_page()
    legacy.goto(url)
    expect(legacy.locator("#offline")).to_contain_text("Ready to open offline")
    legacy.evaluate("""() => {
      const el=document.getElementById('blackoutScreen');
      let current=null;
      el.requestFullscreen=undefined;
      Object.defineProperty(document, 'webkitFullscreenElement', {get:()=>current});
      el.webkitRequestFullscreen=function(){
        current=this;
        document.dispatchEvent(new Event('webkitfullscreenchange'));
      };
      document.webkitExitFullscreen=function(){
        current=null;
        document.dispatchEvent(new Event('webkitfullscreenchange'));
      };
    }""")
    legacy.click("#blackout")
    assert legacy.evaluate("document.webkitFullscreenElement.id")=="blackoutScreen"
    legacy.evaluate("document.webkitExitFullscreen()")
    expect(legacy.locator("#blackoutScreen")).to_be_hidden()
    legacy.click("#blackout")
    legacy.click("#blackoutScreen")
    assert legacy.evaluate("document.webkitFullscreenElement") is None
    legacy.evaluate("() => { document.getElementById('blackoutScreen').webkitRequestFullscreen=()=>{throw Error('Not supported');}; }")
    legacy.click("#blackout")
    expect(legacy.locator("#blackoutScreen")).to_be_visible()
    legacy.click("#blackoutScreen")
    expect(legacy.locator("#blackoutScreen")).to_be_hidden()
    print("PASS simulated Safari 15 API, tap and native exit, and in-page fallback if browser declines fullscreen.")
    browser.close()
