"""Verify all v9 administration tabs at both iPad orientations, including offline state."""
import argparse
import functools
import sqlite3
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--chromium")
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/carillon-web/"
names = ["Groups", "System", "Email / reports", "Random music", "Silence windows", "Themes", "Fonts", "Clock hands", "Database"]

with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1024, "height": 768})
    p = ctx.new_page()
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def tab(name):
        p.get_by_role("tab", name=name, exact=True).click()

    p.goto(url+"system.html")
    expect(p.locator("#tab-systemPanel")).to_have_attribute("aria-selected", "true")
    expect(p.locator("#offline")).to_contain_text("Ready to open offline")
    ctx.set_offline(True)
    for width, height in [(1024, 768), (768, 1024)]:
        p.set_viewport_size({"width": width, "height": height})
        assert p.get_by_role("tab").all_text_contents() == names
        for name in names:
            tab(name)
            expect(p.get_by_role("tabpanel", name=name, exact=True)).to_be_visible()
            expect(p.locator('[role=tab][aria-selected=true]')).to_have_text(name)
            assert p.locator(".dialog").evaluate("el=>el.scrollWidth <= el.clientWidth + 2"), name
    p.keyboard.press("Home")
    expect(p.locator("#tab-groupsPanel")).to_be_focused()
    p.keyboard.press("ArrowRight")
    expect(p.locator("#tab-systemPanel")).to_be_focused()
    p.click("#openFontTab")
    p.select_option("#fontFamily", "Verdana")
    p.select_option("#fontSize", "16")
    p.click("#checkFont")
    expect(p.locator("#applyFont")).to_be_enabled()
    p.click("#applyFont")
    expect(p.locator("#toolsMessage")).to_have_text("Font saved.")
    tab("Themes")
    p.locator("#customBg").fill("#eeddbb")
    p.locator("#customInk").fill("#221100")
    p.click("#customColors button:first-of-type")
    expect(p.locator("#toolsMessage")).to_have_text("Custom colors saved.")
    tab("System")
    p.click("#calcHoly")
    p.click("#specialEditor button:last-child")
    expect(p.locator("#toolsMessage")).to_have_text("Calendar silence saved.")
    p.fill("#orgName", "St Agnes")
    p.fill("#fallbackFolder", "./Random")
    p.uncheck("#logPlayback")
    p.click("#newChurch button")
    expect(p.locator("#state")).to_have_text("Organization saved.")
    p.reload()
    p.click('nav [data-panel="systemPanel"]')
    expect(p.locator("#orgName")).to_have_value("St Agnes")
    expect(p.locator("#logPlayback")).not_to_be_checked()
    expect(p.locator("#fallbackFolder")).to_have_value("./Random")
    expect(p.locator("#ash_wed_begin")).not_to_have_value("")
    # The dashboard displays the latest 60 lines. The report must use the full retained log.
    p.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      await new Promise((ok,no)=>{
        const tx=db.transaction('history','readwrite'),s=tx.objectStore('history');
        for(let i=0;i<75;i++)s.put('Earlier session · Played Bell '+i,(Date.now()-80000+i*1000)+'-test');
        tx.oncomplete=ok; tx.onabort=()=>no(tx.error);
      });
      db.close();
    }""")
    p.click("#openReportTab")
    expect(p.locator("#reportText")).to_contain_text("Retained entries: 75")
    rendered=p.locator("#reportText").text_content()
    for text in ["St Agnes","Played Bell 0","Played Bell 74","Today's full schedule".replace("'","’"),
                 "Full playlist and play settings","Starter chime","./Random","Weekly, liturgical and funeral silence",
                 "Browser storage used", "End of full system report."]:
        assert text in rendered, text
    with p.expect_download() as download:
        p.click("#saveReport")
    assert Path(download.value.path()).read_text()==rendered
    tab("Fonts")
    expect(p.locator("#fontFamily")).to_have_value("Verdana")
    expect(p.locator("#fontSize")).to_have_value("16")
    tab("Database")
    with p.expect_download() as result:
        p.click("#exportDb")
    target=Path(tmp)/"backup.db"
    result.value.save_as(target)
    with sqlite3.connect(target) as db:
        assert db.execute("SELECT LOGGING_STATUS,RAND_SONGS_DIRECTORY,form_bgcolor FROM PL_SETTINGS").fetchone()==(0,"./Random","#eeddbb")
        assert db.execute("SELECT font_family,font_size FROM CarillonWebDisplay").fetchone()==("Verdana",16)
    p.set_input_files("#databaseFile", str(target))
    p.click("#useImported")
    expect(p.locator("#overlay")).to_be_hidden()
    p.click('nav [data-panel="systemPanel"]')
    expect(p.locator("#fallbackFolder")).to_have_value("./Random")
    p.click("#openFontTab")
    expect(p.locator("#fontFamily")).to_have_value("Verdana")
    p.click("#defaultFont")
    expect(p.locator("#fontSize")).to_have_value("")
    assert not errors, errors
    print("PASS all nine tabs, keyboard, iPad layouts, saved settings and offline SQLite round trip.")
