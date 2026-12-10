"""Verify the bounded daily report, readable HTML, safe text delivery, and audit privacy."""
import argparse
import functools
import json
import re
import threading
import time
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
key = "K" * 43
requests = []


def gateway_mock(route):
    headers = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization,content-type",
               "Access-Control-Allow-Methods": "POST,OPTIONS", "Content-Type": "application/json"}
    if route.request.method == "OPTIONS":
        route.fulfill(status=204, headers=headers)
        return
    payload = json.loads(route.request.post_data)
    assert set(payload) == {"id", "kind", "createdAt", "to", "subject", "text"}
    requests.append(payload)
    route.fulfill(status=200, headers=headers, body=json.dumps({"id": payload["id"], "status": "sent"}))


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    context = browser.new_context(viewport={"width": 768, "height": 1024}, has_touch=True, timezone_id="UTC")
    context.route(gateway + "/send", gateway_mock)
    context.add_init_script("""{
      const ActualDate=Date,wall=new ActualDate('2026-12-08T12:00:00Z').getTime();
      window.Date=class extends ActualDate {
        constructor(...args){super(...(args.length?args:[wall]));}
        static now(){return wall;}
      };
    }""")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    page.evaluate("""async ({gateway,key})=>{
      const db=await ChurchStore.open(ChurchStore.original),now=Date.now();
      const base={playlist:'Daily List',group:'Daily List',from:'2020-01-01',to:'2099-12-31',days:Array(7).fill(true),repeats:1};
      const songs=[{...base,path:'./Secret inventory/Cloche — résumé & <b>joie.mp3',times:['13:00:00']}];
      for(let i=0;i<50;i++)songs.push({...base,path:'./Secret inventory/Unscheduled library '+i+'.mp3',times:[],group:'Inventory-only group'});
      songs.push({...base,path:'./Secret inventory/Other month recording.mp3',from:'2026-01-01',to:'2026-01-31',times:['14:00:00']});
      const plan={name:'Église <img src=x onerror="window.reportUnsafe=true"> & paix',playlistVersion:1,logging:false,songs,rules:[],windows:[],
        groups:[{name:'Inventory-only group',start:'2026-01-01',end:'2026-01-31'}],rotation:[{slot:1,folder:'Secret random folder'}],
        mail:{gateway_url:gateway,gateway_key:key,email_enabled:1,test_recipient:'operator@example.org',
          morning_report_recipients:'morning@example.org',email_recipients:'alerts@example.org',morning_time:''}};
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(['profile','history'],'readwrite'),profile=tx.objectStore('profile'),history=tx.objectStore('history');
        profile.put({revision:1,plan},'current');history.clear();
        for(let i=0;i<35;i++){
          const at=now-i*1000,text=new Date(at).toLocaleString()+' · Activity marker '+String(i).padStart(2,'0');
          history.put(text,at+'-fixture');
        }
        profile.put(Array.from({length:15},(_,i)=>{
          const at=now-i*1000;return {at,text:new Date(at).toLocaleString()+' · Admin marker '+String(i).padStart(2,'0')};
        }),'administrationHistory');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      });db.close();
    }""", {"gateway": gateway, "key": key})
    page.reload()
    page.locator('nav [data-panel="reportsPanel"]').tap()
    page.locator("#reportPreview").evaluate("e=>e.open=true")
    page.locator("#previewReport").tap()
    expect(page.locator("#reportText")).to_contain_text("Activity marker 19")
    rendered = page.locator("#reportText").text_content()
    assert rendered.startswith("CARILLON BELLS — DAILY REPORT\nÉglise ")
    assert re.findall(r"Activity marker \d{2}", rendered) == [f"Activity marker {i:02}" for i in range(20)]
    assert re.findall(r"Admin marker \d{2}", rendered) == [f"Admin marker {i:02}" for i in range(10)]
    assert rendered.count("Cloche — résumé & <b>joie") == 1
    for section in ["Today's schedule", "Administration — last 10 entries", "Activity log — last 20 entries"]:
        assert rendered.count(section) == 1, section
    for excluded in ["Unscheduled library", "Other month recording", "Secret inventory", "Secret random folder", "Inventory-only group",
                     "Remaining", "Next by time", "First event", "Last event", "Full playlist", "Browser storage", "End of full system report."]:
        assert excluded not in rendered, excluded
    assert key not in rendered and gateway not in rendered
    assert page.locator("#reportText").evaluate("e=>getComputedStyle(e).fontSize") == "20px"
    with page.expect_download() as download:
        page.locator("#htmlReport").tap()
    saved_html = Path(download.value.path()).read_text(encoding="utf-8")
    assert "Église" in saved_html and "résumé" in saved_html
    assert "&lt;img" in saved_html and "&lt;b&gt;joie" in saved_html
    assert "<img src=x" not in saved_html and "<b>joie" not in saved_html
    html_view = context.new_page()
    html_view.set_content(saved_html)
    expect(html_view.locator("pre")).to_have_text(rendered)
    assert html_view.locator("pre").evaluate("e=>getComputedStyle(e).fontSize") == "20px"
    assert html_view.evaluate("window.reportUnsafe") is None
    html_view.close()
    page.bring_to_front()

    def wait_sent(expected):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            sent = page.evaluate("""async()=>{
              const db=await ChurchStore.open(ChurchStore.original),state=await ChurchStore.get(db,'profile','emailDelivery');db.close();
              return state?.jobs.filter(job=>job.status==='sent').length||0;
            }""")
            if sent == expected:
                return
            page.wait_for_timeout(50)
        raise AssertionError("Mocked report email did not finish")

    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("#mailReport").tap()
    wait_sent(1)
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("#emailMoreOptions").evaluate("e=>e.open=true")
    page.locator("#testMorning").tap()
    wait_sent(2)
    assert [payload["kind"] for payload in requests] == ["report", "morning-test"]
    assert requests[0]["text"] == requests[1]["text"] == rendered
    assert all("attachments" not in payload and "html" not in payload for payload in requests)

    # A successful real administration save must audit even with playback logging off.
    page.locator("#tab-systemPanel").tap()
    expect(page.locator("#logPlayback")).not_to_be_checked()
    page.fill("#orgName", "Private organisation value")
    page.locator("#saveAdmin").tap()
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    state = page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const history=await ChurchStore.get(db,'profile','administrationHistory');
      const plan=await ChurchStore.get(db,'profile','current');
      const count=await new Promise((resolve,reject)=>{const request=db.transaction('history').objectStore('history').count();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
      db.close();return {history,logging:plan.plan.logging,count};
    }""")
    assert state["logging"] is False and state["count"] == 35
    assert len(state["history"]) == 10
    assert re.search("system", state["history"][0]["text"], re.I)
    assert [re.search(r"Admin marker \d{2}", row["text"]).group(0) for row in state["history"][1:]] == [f"Admin marker {i:02}" for i in range(9)]
    assert key not in str(state["history"]) and gateway not in str(state["history"])
    assert "Private organisation value" not in str(state["history"])
    assert not errors, errors
    browser.close()
    print("PASS compact daily report: today's schedule once, last 20 activity/10 administration entries, no library dump, 20px preview/HTML, Unicode/HTML escaping, identical inline manual/morning reports, bounded administration audit with playback logging off. No real email sent.")
