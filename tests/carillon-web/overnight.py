from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
import functools,threading,argparse
parser=argparse.ArgumentParser(description="Verify offline Carillon Bells rollover and interruption handling.")
parser.add_argument("--web-root", type=Path, default=Path(__file__).resolve().parents[2],
                    help="Directory containing carillon-web")
parser.add_argument("--chromium", default=None, help="Chromium executable; defaults to Playwright's Chromium")
args=parser.parse_args()
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(args.web_root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/carillon-web/'
# Drive the application's real timer in small, monotonic steps. Media and IndexedDB run in real time.
clock="""
const NativeDate=Date;
let wall=new NativeDate(2026,11,5,7,59,30).getTime()+125,mono=0;
window.Date=class extends NativeDate{
constructor(...args){super(...(args.length?args:[wall]));}
static now(){return wall;}
};
Object.defineProperty(performance,'now',{value:()=>mono});
const interval=window.setInterval;
window.setInterval=function(fn,ms,...args){
  if(ms===250){window.tickBells=fn;return 0;}
  return interval(fn,ms,...args);
};
window.advanceTo=function(target,maxStep=4900){
 while(wall<target){const step=Math.min(maxStep,target-wall);wall+=step;mono+=step;window.tickBells();}
};
"""
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=args.chromium,args=['--no-sandbox'])
 c=b.new_context(timezone_id='America/New_York')
 c.add_init_script(clock)
 p=c.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(url);expect(p.locator('#offline')).to_contain_text('Ready to open offline')
 p.click('nav [data-panel=systemPanel]');p.fill('#orgName','Original church');p.click('#saveAdmin')
 expect(p.locator('#toolsMessage')).to_have_text('Administration settings saved.')
 p.goto(url+'?check=overnight');expect(p.locator('#runCheck')).to_be_enabled()
 c.set_offline(True);p.click('#runCheck');expect(p.locator('#stopCheck')).to_be_visible()
 expect(p.locator('#checkResults li')).to_have_count(14)
 p.wait_for_function("document.querySelector('audio').ended")
 targets=p.evaluate('Overnight.makePlan(new Date()).checkpoints')
 for i,t in enumerate(targets):
    p.evaluate('t=>advanceTo(t+175)',t)
    expect(p.locator('#checkSummary')).to_contain_text(f'{i+1} of 14',timeout=5000)
 expect(p.locator('#checkState')).to_contain_text('Check finished')
 expect(p.locator('#checkSummary')).to_contain_text('Largest recorded start delay: 175 ms')
 expect(p.locator('#checkSummary')).to_contain_text('Timer interruptions detected: 0')
 p.reload();expect(p.locator('#checkSummary')).to_contain_text('14 of 14');expect(p.locator('#stopCheck')).to_be_hidden()
 print('PASS real offline browser player/IDB, accelerated two dates, 14 starts/ends, largest start delay 175ms, zero timer gaps, persisted results')
 p.click('#runCheck');expect(p.locator('#stopCheck')).to_be_visible()
 p.wait_for_function("document.querySelector('audio').ended")
 p.evaluate('t=>advanceTo(t+30000,60000)',targets[0]);expect(p.locator('#checkSummary')).to_contain_text('Timer interruptions detected: 1')
 expect(p.locator('#checkResults li').first).to_contain_text('No playback recorded')
 p.click('#stopCheck');p.reload();expect(p.locator('#checkSummary')).to_contain_text('0 of 14');expect(p.locator('#checkSummary')).to_contain_text('Timer interruptions detected: 1')
 p.click('#overnight a');expect(p.locator('#heading')).to_have_text('Original church');expect(p.locator('#today')).to_contain_text('No scheduled songs or silence periods today.')
 print('PASS simulated suspension skips missed bell; stop, reload, and separate church data')
 p.locator('.timeGrid input').first.fill('00:00:00');p.click('#saveSong')
 p.evaluate("advanceTo(new Date(2026,11,5,23,59,59,550).getTime(),86400000)")
 p.click('#arm');p.wait_for_function("document.querySelector('audio').ended")
 p.evaluate('advanceTo(new Date(2026,11,6,0,0,0,180).getTime())')
 expect(p.locator('#log')).to_contain_text('Played Song: Starter chime',timeout=5000)
 print('PASS real scheduler rang midnight event on first tick 180 ms after midnight')
 assert not errors,errors
 b.close()
