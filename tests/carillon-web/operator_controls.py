"""Exercise the v9 operator controls offline, including actual audio playback."""
import argparse
import functools
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--web-root", type=Path, default=Path(__file__).resolve().parents[2])
parser.add_argument("--chromium")
args = parser.parse_args()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(args.web_root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/carillon-web/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    context = browser.new_context(viewport={"width": 1024, "height": 768})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url + "database.html")
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    context.set_offline(True)

    def panel(name):
        page.click(f"nav [data-panel={name}]")

    def close():
        page.click("#closePanel")

    panel("silencePanel")
    page.fill("#silenceRows tr:first-child [data-key=label]", "Quiet hours")
    page.check("#silenceRows tr:first-child [data-key=enabled]")
    page.check("#silenceRows tr:first-child [data-key=Mon]")
    page.fill("#silenceRows tr:first-child [data-key=start]", "23:00:00")
    page.fill("#silenceRows tr:first-child [data-key=end]", "06:00:00")
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    assert page.evaluate("""() => BellSchedule.silence({windows:[],rules:[{label:'Quiet hours',days:[true,false,false,false,false,false,false],start:'23:00:00',end:'06:00:00'}]},new Date(2026,11,8,3))""") == "Quiet hours"
    page.click("#tab-systemPanel")
    page.click("#calcHoly")
    expect(page.locator("#ash_wed_begin")).not_to_have_value("")
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    assert page.evaluate("ChurchCalendar.holyDates({},new Date(2027,0,3)).ash_wed_begin") == "2027-02-10"
    close()

    panel("groupsPanel")
    page.click("#addGroup")
    page.fill("#groupRows [data-key=name]", "Christmas")
    page.fill("#groupRows [data-key=start]", "2026-12-20")
    page.fill("#groupRows [data-key=end]", "2026-12-27")
    page.fill("#groupRows [data-key=time]", "11:00:00")
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    page.click("#calcGroups")
    expect(page.locator("#groupRows [data-key=start]")).to_have_value(page.evaluate("ChurchCalendar.recalculateGroups({groups:[{name:'Christmas'}],songs:[]},new Date()).groups[0].start"))
    page.click("#saveAdmin")
    expect(page.locator("#pendingChanges")).to_have_text("")
    close()

    panel("randomPanel")
    page.fill("#randomRows tr:first-child [data-key=folder]", "Random/Default")

    recording = {"name":"Peal.mp3","mimeType":"audio/mpeg","buffer":(args.web_root/"carillon-web/test-chime.mp3").read_bytes()}
    with page.expect_file_chooser() as picker:
        page.click("#randomRows tr:first-child button")
    picker.value.set_files(recording)
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_contain_text("1 kept for restart")
    page.click("#addGenerator")
    expect(page.locator("#toolsMessage")).to_contain_text("Generator added")
    assert page.evaluate("""() => {
        const plan={rotation:[{slot:1,folder:'A'},{slot:2,folder:'B',start:'2000-12-20',end:'2000-01-04'}]};
        return [new Date(2027,0,2),new Date(2027,0,5)].map(t=>OperatorTools.activeSlot(plan,t).folder).join('');
    }""") == "BA"
    close()
    page.reload()
    page.get_by_role("button", name="Random Music Generator",exact=False).click()
    page.click("#play")
    expect(page.locator("#log")).to_contain_text("Played Peal")
    page.wait_for_function("document.querySelector('audio').ended")

    panel("handsPanel")
    expect(page.locator("#handGallery button")).to_have_count(19)
    for index in range(19):
        page.locator("#handGallery button").nth(index).click()
        assert page.evaluate("document.querySelector('#handPreview').getContext('2d').getImageData(840,430,1,1).data[3]") == 255
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    close()
    panel("clockPanel")
    expect(page.locator("#clockFace")).to_be_visible()
    close()

    panel("reportsPanel")
    page.click("#previewReport")
    expect(page.locator("#reportText")).to_contain_text("CARILLON BELLS — DAILY REPORT")
    expect(page.locator("#mailReport")).to_have_text("Send report as email text…")
    assert page.locator('a[href^="mailto:"]').count() == 0
    with page.expect_download() as report:
        page.click("#saveReport")
    assert "Played Peal" in Path(report.value.path()).read_text()
    close()
    page.reload()
    panel("handsPanel")
    expect(page.locator("#handGallery button").nth(18)).to_have_attribute("aria-pressed","true")
    assert not errors, errors
    browser.close()
    print("PASS weekly and holiday silence, seasonal groups, annual dates, seasonal rotation, restored random audio, all 19 hands, offline clock, report download, and direct email controls.")
