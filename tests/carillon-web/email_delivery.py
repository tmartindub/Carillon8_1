"""Exercise iPad email delivery against a mock gateway; never send real email."""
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
worker_version = "14"
current_cache_version = re.search(r"var name = prefix \+ '(\d+)';", (args.web_root / "carillon-web/sw.js").read_text(encoding="utf-8")).group(1)


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        # Exercise a same-origin offline-cache rollover without altering source files.
        if self.path.split("?")[0] == "/carillon-web/sw.js" and worker_version:
            source = (args.web_root / "carillon-web/sw.js").read_text(encoding="utf-8")
            source = re.sub(r"var name = prefix \+ '\d+';", "var name = prefix + '" + worker_version + "';", source)
            content = source.encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)
            return
        super().do_GET()


server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(args.web_root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/carillon-web/"
gateway = "https://gateway.example.org"
key = "test-gateway-key-012345678901234567890123"
requests = []
accepted = set()
mode = "sent"


def route_gateway(route):
    request = route.request
    headers = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization,content-type",
               "Access-Control-Allow-Methods": "POST,OPTIONS", "Content-Type": "application/json"}
    if request.method == "OPTIONS":
        route.fulfill(status=204, headers=headers)
        return
    payload = json.loads(request.post_data)
    assert request.headers["authorization"] == "Bearer " + key
    assert set(payload) == {"id", "kind", "createdAt", "to", "subject", "text"}
    requests.append(payload)
    if mode == "lost":
        accepted.add(payload["id"])
        route.abort("connectionreset")
    elif mode == "unknown":
        route.fulfill(status=409, headers=headers, body=json.dumps({"id": payload["id"], "status": "unknown"}))
    elif mode == "rejected":
        route.fulfill(status=403, headers=headers, body=json.dumps({"id": payload["id"], "status": "failed", "message": "Recipient not allowed."}))
    else:
        accepted.add(payload["id"])
        route.fulfill(status=200, headers=headers, body=json.dumps({"id": payload["id"], "status": "sent"}))


read_state = """async () => {
  const catalog=await ChurchStore.open('carillon-web-directory-v1',true);
  const id=await ChurchStore.get(catalog,'settings','active')||ChurchStore.original;catalog.close();
  const db=await ChurchStore.open(id);
  const state=await ChurchStore.get(db,'profile','emailDelivery');db.close();return state;
}"""


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    context = browser.new_context(viewport={"width": 1024, "height": 768}, timezone_id="UTC")
    context.add_init_script("""{
      const ActualDate=Date;
      let wall=Number(sessionStorage.getItem('test-email-clock'))||new ActualDate('2026-12-08T12:00:00Z').getTime();
      window.Date=class extends ActualDate {
        constructor(...args){super(...(args.length?args:[wall]));}
        static now(){return wall;}
      };
      const originalNow=performance.now.bind(performance);let elapsed=0;
      Object.defineProperty(performance,'now',{value:()=>originalNow()+elapsed});
      window.advanceEmailClock=amount=>{wall+=amount;elapsed+=amount;sessionStorage.setItem('test-email-clock',String(wall));};
    }""")
    context.route(gateway + "/send", route_gateway)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def wait_state(predicate):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            state = page.evaluate(read_state)
            if state and predicate(state):
                return state
            page.wait_for_timeout(50)
        raise AssertionError("Timed out waiting for outgoing email state")

    def email_screen(name):
        active = page.locator('[data-email-page]:visible').get_attribute('data-email-page')
        if active == name:
            return
        if active != 'home':
            page.click(f'[data-email-page="{active}"]>button[data-email-back]')
        if name != 'home':
            page.click(f'[data-email-open="{name}"]')

    page.goto(url)
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    page.click('nav [data-panel="reportsPanel"]')
    expect(page.locator("#gateway_url")).to_have_value("https://carillon-ipad-email.carillon-ipad-email-gateway.workers.dev")
    expect(page.locator("#morning_time")).to_have_value("05:00")
    expect(page.locator("#emailOpenSetup")).to_be_visible()
    expect(page.locator("#gateway_url")).to_be_hidden()
    expect(page.locator("#gateway_key")).to_be_hidden()
    expect(page.locator("#email_enabled")).to_be_visible()
    expect(page.locator("#email_recipients")).to_be_hidden()
    expect(page.locator("#emailConnectionStatus")).to_contain_text("Setup required")
    email_screen("setup")
    page.fill("#gateway_url", gateway)
    page.fill("#gateway_key", key)
    page.click('[data-email-save="setup"]')
    expect(page.locator('[data-email-page="home"]')).to_be_visible()
    email_screen("recipients")
    page.fill("#morning_report_recipients", "pastor@example.org;deacon@example.org")
    page.fill("#email_recipients", "alerts@example.org")
    page.click('[data-email-save="recipients"]')
    expect(page.locator('[data-email-page="home"]')).to_be_visible()
    email_screen("test")
    page.fill("#test_recipient", "operator@example.org")
    page.click("#saveAdmin")
    email_screen("home")
    page.fill("#morning_time", "")
    page.check("#email_enabled")
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    assert page.locator('a[href^="mailto:"]').count() == 0

    # Test sends require confirmation, then deliver without navigating to Mail.
    page.once("dialog", lambda dialog: dialog.dismiss())
    email_screen("test")
    page.click("#testEmail")
    assert not requests
    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("test")
    page.click("#testEmail")
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("mail server accepted")
    assert requests[-1]["kind"] == "test"
    assert requests[-1]["to"] == ["operator@example.org"]
    assert page.url.startswith(url)

    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("test")
    page.select_option("#emailTestKind", "morning")
    page.click("#testEmail")
    page.select_option("#emailTestKind", "test")
    wait_state(lambda state: len(state["jobs"]) == 2 and all(job["status"] == "sent" for job in state["jobs"]))
    assert requests[-1]["to"] == ["pastor@example.org", "deacon@example.org"]
    assert "CARILLON BELLS — DAILY REPORT" in requests[-1]["text"]
    assert "Activity log — last 20 entries" in requests[-1]["text"]
    assert "attachment" not in requests[-1]
    assert key not in requests[-1]["text"]

    page.locator("#reportPreview").evaluate("e=>e.open=true")
    email_screen("home")
    page.click("#previewReport")
    expect(page.locator("#reportText")).to_contain_text("Activity log — last 20 entries")
    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("home")
    page.click("#mailReport")
    wait_state(lambda state: len(state["jobs"]) == 3 and all(job["status"] == "sent" for job in state["jobs"]))
    assert requests[-1]["kind"] == "report", [request["kind"] for request in requests]
    assert "Today's schedule" in requests[-1]["text"]
    assert "Full playlist and play settings" not in requests[-1]["text"]

    # Save audio and a pending email; both must survive an offline restart and cache update.
    page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const bytes=await(await fetch('test-chime.mp3')).arrayBuffer();
      await ChurchStore.copyAudio(db,'retained bell.mp3',new File([bytes],'Retained Bell.mp3'));
      db.close();
    }""")
    context.set_offline(True)
    count = len(requests)
    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("test")
    page.click("#testEmail")
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("1 pending")
    queued = page.evaluate(read_state)["jobs"][-1]
    page.reload()
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    assert page.evaluate(read_state)["jobs"][-1]["id"] == queued["id"]
    assert len(requests) == count
    context.set_offline(False)
    page.evaluate("advanceEmailClock(16000)")
    wait_state(lambda state: state["jobs"][-1]["status"] == "sent")
    assert requests[-1]["id"] == queued["id"]
    worker_version = None
    page.evaluate("navigator.serviceWorker.getRegistration().then(reg=>reg.update())")
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        keys = page.evaluate("caches.keys()")
        if any(key.endswith(":" + current_cache_version) for key in keys) and not any(key.endswith(":14") for key in keys):
            break
        page.wait_for_timeout(50)
    else:
        raise AssertionError("Offline cache did not advance from version 14")
    page.reload()
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    assert page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const blob=await ChurchStore.get(db,'profile',['audio','retained bell.mp3']);
      const plan=await ChurchStore.get(db,'profile','current');db.close();return blob.size>0&&plan.plan.mail.gateway_url==='https://gateway.example.org';
    }""")

    def reports():
        if page.locator("#overlay").is_visible():
            page.click("#tab-reportsPanel")
        else:
            page.click('nav [data-panel="reportsPanel"]')

    reports()
    # If the gateway accepted but its response was lost, retry the identical message ID.
    mode = "lost"
    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("test")
    page.click("#testEmail")
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("remains saved for retry")
    lost_id = requests[-1]["id"]
    unique_count = len(accepted)
    mode = "sent"
    page.reload()
    reports()
    email_screen("home")
    page.click("#retryEmail")
    wait_state(lambda state: state["jobs"][-1]["status"] == "sent")
    assert requests[-1]["id"] == lost_id
    assert len(accepted) == unique_count
    assert "text" not in page.evaluate(read_state)["jobs"][-1]

    reports()
    mode = "unknown"
    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("test")
    page.click("#testEmail")
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("acceptance is uncertain")
    unknown_id = requests[-1]["id"]
    count = len(requests)
    mode = "sent"
    page.evaluate("advanceEmailClock(120000)")
    email_screen("home")
    page.click("#retryEmail")
    wait_state(lambda state: state["jobs"][-1]["status"] == "unknown")
    assert len(requests) == count
    assert page.evaluate(read_state)["jobs"][-1]["id"] == unknown_id

    # Morning delivery is automatic once per database per local date, across restarts.
    email_screen("home")
    page.fill("#morning_time", "00:01")
    page.click("#saveAdmin")
    expect(page.locator("#pendingChanges")).to_have_text("")
    page.evaluate("advanceEmailClock(16000)")
    wait_state(lambda state: any(job["kind"] == "morning" and job["status"] == "sent" for job in state["jobs"]))
    morning = [request for request in requests if request["kind"] == "morning"]
    assert len(morning) == 1
    first_morning_id = morning[0]["id"]
    page.reload()
    page.evaluate("advanceEmailClock(61000)")
    wait_state(lambda state: state.get("lastMorning") == "2026-12-08")
    assert len([request for request in requests if request["kind"] == "morning"]) == 1
    page.evaluate("advanceEmailClock(86400000)")
    wait_state(lambda state: state.get("lastMorning") == "2026-12-09" and state["jobs"][-1]["status"] == "sent")
    morning = [request for request in requests if request["kind"] == "morning"]
    assert len(morning) == 2 and morning[-1]["id"] != first_morning_id

    # One unresolved condition creates one alert, including concurrent calls and restart.
    alert_sender = """async()=>{
      const catalog=await ChurchStore.open('carillon-web-directory-v1',true);
      const id=await ChurchStore.get(catalog,'settings','active')||ChurchStore.original;catalog.close();
      const db=await ChurchStore.open(id),record=await ChurchStore.get(db,'profile','current');
      window.alertSender=CarillonEmail.init({plan:()=>record.plan,emailDatabase:()=>db,
        emailRevision:()=>record.revision,emailEnabled:()=>true});
    }"""
    page.evaluate(alert_sender)
    count = len(requests)
    page.evaluate("""async()=>{
      await Promise.all(Array.from({length:20},()=>alertSender.alert('The active random collection is missing.','random-fixture')));
    }""")
    assert len(requests) == count + 1
    assert requests[-1]["kind"] == "alert" and requests[-1]["to"] == ["alerts@example.org"]
    assert len(page.evaluate(read_state)["activeAlerts"]) == 1
    page.reload()
    page.evaluate(alert_sender)
    page.evaluate("alertSender.alert('A changed error detail for the same unresolved collection.','random-fixture')")
    assert len(requests) == count + 1
    page.evaluate("alertSender.alert('A different failure needs attention.','different-fixture')")
    assert len(requests) == count + 2
    page.evaluate("""async()=>{
      await alertSender.clearAlert('random-fixture');
      await alertSender.alert('The collection failed again after recovery.','random-fixture');
    }""")
    assert len(requests) == count + 3
    page.evaluate("""async()=>{
      await alertSender.clearAlert('random-fixture');await alertSender.clearAlert('different-fixture');
    }""")

    # Upgrade coalesces only redundant pending alerts; sent/uncertain/report records survive.
    legacy_ids = page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original),state=await ChurchStore.get(db,'profile','emailDelivery');
      const now=Date.now(),endpoint='https://gateway.example.org/send',base={kind:'alert',to:['alerts@example.org'],
        subject:'Legacy alert',endpoint,createdAt:now,status:'queued',attempts:0,nextAttempt:0};
      delete state.alertQueueCoalesced;state.activeAlerts=[];
      const added=[
        {...base,id:crypto.randomUUID(),text:'Earlier date\\n\\nScheduled playback failed: Add MP3s to the active Random music collection.'},
        {...base,id:crypto.randomUUID(),text:'Later date\\n\\nScheduled playback failed: Add MP3s to the active Random music collection.'},
        {...base,id:crypto.randomUUID(),text:'First date\\n\\nAnother independent alert.'},
        {...base,id:crypto.randomUUID(),text:'Second date\\n\\nAnother independent alert.'},
        {...base,id:crypto.randomUUID(),kind:'report',text:'An ordinary pending report must remain.'},
        {...base,id:crypto.randomUUID(),status:'sent',text:'A sent outcome must remain exactly unchanged.'},
        {...base,id:crypto.randomUUID(),status:'unknown',text:'An uncertain outcome must remain exactly unchanged.'}
      ];
      state.jobs.push(...added);
      await new Promise((resolve,reject)=>{const tx=db.transaction('profile','readwrite');tx.objectStore('profile').put(state,'emailDelivery');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();return added;
    }""")
    count = len(requests)
    page.evaluate("alertSender.alert('Missing random music from a new event.','random-music')")
    assert len(requests) == count
    migrated = {job["id"]: job for job in page.evaluate(read_state)["jobs"]}
    assert migrated[legacy_ids[0]["id"]]["status"] == "queued"
    assert migrated[legacy_ids[1]["id"]]["status"] == "suppressed"
    assert migrated[legacy_ids[2]["id"]]["status"] == "queued"
    assert migrated[legacy_ids[3]["id"]]["status"] == "suppressed"
    assert migrated[legacy_ids[4]["id"]] == {**legacy_ids[4], "label": "Daily report"}
    assert migrated[legacy_ids[5]["id"]] == {**legacy_ids[5], "label": "System alert"}
    assert migrated[legacy_ids[6]["id"]] == {**legacy_ids[6], "label": "System alert"}
    assert len(page.evaluate(read_state)["activeAlerts"]) == 2
    for _ in range(3):
        page.evaluate("alertSender.retry()")
    sent_ids = [request["id"] for request in requests[count:]]
    assert sent_ids == [legacy_ids[index]["id"] for index in [0, 2, 4]]
    page.evaluate("alertSender.alert('Another repeat of the random failure.','random-music')")
    assert len(requests) == count + 3
    page.evaluate("""async()=>{
      await alertSender.clearAlert('random-music');await alertSender.clearAlert('Another independent alert.');
    }""")

    # An upgrade never rewrites an in-flight outcome; redundant leases stop on expiry.
    in_flight_ids = page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original),state=await ChurchStore.get(db,'profile','emailDelivery');
      const now=Date.now(),base={kind:'alert',to:['alerts@example.org'],subject:'In-flight alert',
        endpoint:'https://gateway.example.org/send',createdAt:now,status:'queued',attempts:1,nextAttempt:0,
        alertKey:'inflight-fixture',text:'Earlier date\\n\\nAn unresolved in-flight failure.'};
      const added=[{...base,id:crypto.randomUUID(),leaseUntil:now+60000},
        {...base,id:crypto.randomUUID(),leaseUntil:now+60000}];
      delete state.alertQueueCoalesced;state.activeAlerts=[];state.jobs.push(...added);
      await new Promise((resolve,reject)=>{const tx=db.transaction('profile','readwrite');tx.objectStore('profile').put(state,'emailDelivery');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();return added.map(job=>job.id);
    }""")
    count = len(requests)
    page.evaluate("alertSender.alert('Another request for the in-flight failure.','inflight-fixture')")
    in_flight = {job["id"]: job for job in page.evaluate(read_state)["jobs"]}
    assert in_flight[in_flight_ids[0]]["status"] == "queued"
    assert in_flight[in_flight_ids[1]]["status"] == "queued"
    assert in_flight[in_flight_ids[1]]["suppressAfterLease"] is True
    assert len(requests) == count
    page.evaluate("advanceEmailClock(61000)")
    wait_state(lambda state: any(job["id"] == in_flight_ids[0] and job["status"] == "sent" for job in state["jobs"]))
    assert [request["id"] for request in requests[count:]] == [in_flight_ids[0]]
    assert next(job for job in page.evaluate(read_state)["jobs"] if job["id"] == in_flight_ids[1])["status"] == "suppressed"
    page.evaluate("alertSender.clearAlert('inflight-fixture')")

    # Bounded active conditions do not evict an unresolved problem and restart its mail.
    page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original),state=await ChurchStore.get(db,'profile','emailDelivery');
      state.activeAlerts=Array.from({length:100},(_,index)=>({key:'capacity:'+index,at:Date.now(),messageId:'fixture:'+index}));
      await new Promise((resolve,reject)=>{const tx=db.transaction('profile','readwrite');tx.objectStore('profile').put(state,'emailDelivery');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
    }""")
    count = len(requests)
    page.evaluate("alertSender.alert('One more distinct condition.','capacity:new')")
    assert len(requests) == count
    assert len(page.evaluate(read_state)["activeAlerts"]) == 100
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("too many unresolved alert conditions")
    page.evaluate("""async()=>{
      await alertSender.clearAlert('capacity:0');
      await alertSender.alert('One more distinct condition after recovery.','capacity:new');
    }""")
    assert len(requests) == count + 1
    assert len(page.evaluate(read_state)["activeAlerts"]) == 100
    page.evaluate("""async()=>{
      for(const key of Array.from({length:100},(_,index)=>'capacity:'+index))await alertSender.clearAlert(key);
      await alertSender.clearAlert('capacity:new');
    }""")

    # A second tab disabling email must stop a stale tab from flushing saved mail.
    reports()
    context.set_offline(True)
    page.once("dialog", lambda dialog: dialog.accept())
    email_screen("test")
    page.click("#testEmail")
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("1 pending")
    pending_id = page.evaluate(read_state)["jobs"][-1]["id"]
    other_tab = context.new_page()
    other_tab.goto(url)
    expect(other_tab.locator("#offline")).to_contain_text("Ready to open offline")
    other_tab.click('nav [data-panel="reportsPanel"]')
    other_tab.uncheck("#email_enabled")
    other_tab.click("#saveAdmin")
    expect(other_tab.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    count = len(requests)
    context.set_offline(False)
    page.bring_to_front()
    page.evaluate("advanceEmailClock(61000)")
    expect(page.locator("#emailDeliveryStatus")).to_contain_text("changed in another window")
    assert len(requests) == count
    assert page.evaluate(read_state)["jobs"][-1]["id"] == pending_id
    assert page.evaluate(read_state)["jobs"][-1]["status"] == "queued"
    other_tab.close()
    page.reload()

    # A new database reuses the installation connection without inheriting recipients or outgoing mail.
    page.click('nav [data-panel="databasePanel"]')
    page.fill("#dbName", "Independent email database")
    page.locator("#createDb button").click()
    expect(page.locator("#heading")).to_have_text("Independent email database")
    page.click('nav [data-panel="reportsPanel"]')
    expect(page.locator("#gateway_key")).to_have_value(key)
    expect(page.locator("#gateway_key")).to_be_hidden()
    expect(page.locator("#test_recipient")).to_have_value("")
    expect(page.locator("#email_enabled")).not_to_be_checked()
    state = page.evaluate(read_state)
    assert state is None or state["jobs"] == []

    # An imported profile with no morning-time setting must default to 5 AM local.
    context.close()
    boundary = browser.new_context(viewport={"width": 768, "height": 1024}, timezone_id="America/New_York")
    boundary.add_init_script("""{
      const ActualDate=Date;
      let wall=Number(sessionStorage.getItem('test-morning-clock'))||new ActualDate('2026-12-08T04:59:40-05:00').getTime();
      window.Date=class extends ActualDate {
        constructor(...args){super(...(args.length?args:[wall]));}
        static now(){return wall;}
      };
      const originalNow=performance.now.bind(performance);let elapsed=0;
      Object.defineProperty(performance,'now',{value:()=>originalNow()+elapsed});
      window.setMorningClock=value=>{wall=new ActualDate(value).getTime();elapsed+=16000;sessionStorage.setItem('test-morning-clock',String(wall));};
    }""")
    boundary.route(gateway + "/send", route_gateway)
    page = boundary.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    expect(page.locator("#offline")).to_contain_text("Ready to open offline")
    page.click('nav [data-panel="reportsPanel"]')
    expect(page.locator("#morning_time")).to_have_value("05:00")
    email_screen("setup")
    page.fill("#gateway_url", gateway)
    page.fill("#gateway_key", key)
    page.click('[data-email-save="setup"]')
    expect(page.locator('[data-email-page="home"]')).to_be_visible()
    email_screen("recipients")
    page.fill("#morning_report_recipients", "pastor@example.org")
    page.click('[data-email-save="recipients"]')
    expect(page.locator('[data-email-page="home"]')).to_be_visible()
    email_screen("home")
    page.check("#email_enabled")
    page.click("#saveAdmin")
    expect(page.locator("#toolsMessage")).to_have_text("Administration settings saved.")
    page.evaluate("""async()=>{
      const db=await ChurchStore.open(ChurchStore.original);
      const record=await ChurchStore.get(db,'profile','current');
      delete record.plan.mail.morning_time;record.revision++;
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('profile','readwrite');tx.objectStore('profile').put(record,'current');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      });db.close();
    }""")
    page.reload()
    count = len(requests)
    page.evaluate("setMorningClock('2026-12-08T04:59:59-05:00')")
    expect(page.locator("#clock")).to_contain_text("4:59:59")
    state = page.evaluate(read_state)
    assert state is None or not any(job["kind"] == "morning" for job in state["jobs"])
    assert len(requests) == count
    page.evaluate("setMorningClock('2026-12-08T05:00:00-05:00')")
    wait_state(lambda state: len(state["jobs"]) == 1 and state["jobs"][0]["kind"] == "morning" and state["jobs"][0]["status"] == "sent")
    assert len(requests) == count + 1
    morning_id = requests[-1]["id"]
    assert requests[-1]["to"] == ["pastor@example.org"]
    assert requests[-1]["text"].splitlines()[2] == page.evaluate("new Date().toLocaleString()")
    assert page.evaluate("new Date().getHours()") == 5
    assert page.evaluate("Intl.DateTimeFormat().resolvedOptions().timeZone") == "America/New_York"
    page.reload()
    page.evaluate("setMorningClock('2026-12-08T05:01:00-05:00')")
    expect(page.locator("#clock")).to_contain_text("5:01:00")
    state = page.evaluate(read_state)
    assert state["lastMorning"] == "2026-12-08" and state["jobs"][0]["id"] == morning_id
    assert len(requests) == count + 1
    boundary.close()
    assert not errors, errors
    browser.close()
    print("PASS inline reports, four-page email navigation/setup, recipient routing, offline restart, cache/audio retention, stable-ID retries, uncertain-send suppression, alert condition deduplication/recovery/restart and legacy queue coalescing, daily delivery, 5 AM local default, stale-tab protection, and database isolation. No real email sent.")
