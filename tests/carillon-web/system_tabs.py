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
    ctx = browser.new_context(viewport={"width": 1024, "height": 768}, has_touch=True)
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
    assert p.locator('#fontSize option').evaluate_all("es=>es.map(e=>e.value)") == ['', *map(str, range(6,21))]
    for width, height in [(1024,680),(1024,620),(768,920)]:
        p.set_viewport_size({"width":width,"height":height})
        for size in [14,20]:
            p.evaluate("s=>document.documentElement.style.fontSize=s+'px'",size)
            tab('Silence windows')
            p.locator('#silencePurpose').fill('Long editable purpose ' * 20)
            assert p.locator('#silenceEditor').evaluate('e=>e.scrollWidth<=e.clientWidth+2')
            assert p.locator('#silenceEditor').evaluate("""editor=>{
              const area=editor.getBoundingClientRect(),days=[...editor.querySelectorAll('[data-silence-day]')];
              return days.length===7&&days.every(e=>{const r=e.getBoundingClientRect();return r.width>=24&&r.left>=area.left&&r.right<=area.right;})&&[...editor.querySelectorAll('input[type=time]')].every(e=>e.getBoundingClientRect().width>=120);
            }"""), (width,height,size)
            tab('Fonts')
            p.select_option('#fontSize',str(size))
            p.click('#checkFont')
            expect(p.locator('#applyFont')).to_be_enabled()
            expect(p.locator('#fontResult')).not_to_contain_text('Silence windows')
    p.evaluate("document.documentElement.style.fontSize=''")
    p.set_viewport_size({"width":1024,"height":768})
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

    p.fill("#orgName", "St Agnes")
    p.fill("#fallbackFolder", "./Random")
    p.uncheck("#logPlayback")
    tab("Email / reports")
    p.click("#emailOpenSetup")
    expect(p.locator("#smtp_host")).to_have_attribute("readonly", "")
    p.fill("#gateway_url","https://gateway.example.org")
    p.fill("#gateway_key","test-gateway-key-012345678901234567890123")
    p.click('[data-email-save="setup"]')
    expect(p.locator('[data-email-page="home"]')).to_be_visible()
    p.click("#emailOpenRecipients")
    p.fill("#morning_report_recipients","pastor@example.org;deacon@example.org")
    p.click('[data-email-save="recipients"]')
    expect(p.locator('[data-email-page="home"]')).to_be_visible()
    p.click("#emailOpenTest")
    p.fill("#test_recipient","operator@example.org")
    p.click("#saveAdmin")
    p.click('[data-email-page="test"]>button[data-email-back]')
    p.fill("#morning_time", "")
    p.check("#email_enabled")
    p.click("#saveAdmin")
    expect(p.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    p.click("#emailOpenTest")
    p.once("dialog", lambda dialog: dialog.accept())
    p.click("#testEmail")
    expect(p.locator("#emailDeliveryStatus")).to_contain_text("1 pending")
    p.once("dialog", lambda dialog: dialog.accept())
    p.select_option("#emailTestKind", "morning")
    p.click("#testEmail")
    p.select_option("#emailTestKind", "test")
    expect(p.locator("#emailDeliveryStatus")).to_contain_text("2 pending")
    p.click('[data-email-page="test"]>button[data-email-back]')
    p.locator("#reportPreview").evaluate("e=>e.open=true")
    p.click("#previewReport")
    expect(p.locator("#reportText")).to_contain_text("CARILLON BELLS — DAILY REPORT")
    with p.expect_download() as html:
        p.click("#htmlReport")
    assert "CARILLON BELLS — DAILY REPORT" in Path(html.value.path()).read_text(encoding="utf-8")
    p.click("#emailOpenSetup")
    p.fill("#gateway_url","https://unsaved.example.org")
    p.click("#closePanel")
    expect(p.locator("#pendingClose")).to_be_visible()
    p.click("#keepEditing")
    p.fill("#gateway_url","https://wrong.example.org")
    p.click("#cancelAdmin")
    expect(p.locator("#gateway_url")).to_have_value("https://gateway.example.org")
    p.reload()
    p.click('nav [data-panel="systemPanel"]')
    expect(p.locator("#orgName")).to_have_value("St Agnes")
    expect(p.locator("#logPlayback")).not_to_be_checked()
    expect(p.locator("#fallbackFolder")).to_have_value("./Random")
    expect(p.locator("#ash_wed_begin")).not_to_have_value("")
    # The compact report includes only the latest 20 activity entries.
    p.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      await new Promise((ok,no)=>{
        const tx=db.transaction('history','readwrite'),s=tx.objectStore('history');
        s.clear();
        for(let i=0;i<75;i++)s.put('Played Bell '+i,(Date.now()-80000+i*1000)+'-test');
        tx.oncomplete=ok; tx.onabort=()=>no(tx.error);
      });
      db.close();
    }""")
    p.click("#openReportTab")
    expect(p.locator("#reportText")).to_contain_text("Activity log — last 20 entries")
    rendered=p.locator("#reportText").text_content()
    for text in ["St Agnes","Played Song: Bell 55","Played Song: Bell 74","Today's schedule", "Administration — last 10 entries"]:
        assert text in rendered, text
    assert rendered.count("Played Song: Bell ") == 20
    assert "Played Song: Bell 54" not in rendered and "Played Song: Bell 0" not in rendered
    for text in ["Full playlist", "Starter chime", "./Random", "Browser storage", "Remaining", "Next by time"]:
        assert text not in rendered, text
    with p.expect_download() as download:
        p.click("#saveReport")
    assert Path(download.value.path()).read_text(encoding="utf-8")==rendered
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
        assert db.execute("SELECT email_enabled,test_recipient,smtp_host,email_password FROM PL_SETTINGS").fetchone()==(1,"operator@example.org","",None)
    db.close()
    assert b"test-gateway-key-012345678901234567890123" not in target.read_bytes()
    p.set_input_files("#analysisFile",str(target))
    expect(p.locator("#sourceReport")).to_contain_text("SQLite quick check: ok")
    with p.expect_download() as report:
        p.click("#saveAnalysis")
    assert "St Agnes" in Path(report.value.path()).read_text(encoding="utf-8")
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
    browser.close()
