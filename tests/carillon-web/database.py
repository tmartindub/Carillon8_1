from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import argparse, functools, threading, sqlite3, tempfile, shutil
parser = argparse.ArgumentParser(description='Verify offline restart and v9 database round trips.')
parser.add_argument('--web-root', type=Path, default=Path(__file__).resolve().parents[2])
parser.add_argument('--chromium')
args = parser.parse_args()
root = args.web_root

class Quiet(SimpleHTTPRequestHandler):

    def log_message(self, *_):
        pass
server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/carillon-web/'
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    tmp = Path(tmp)
    src = tmp / 'carillon.db'
    con = sqlite3.connect(src)
    con.executescript((root / 'carillon-web/schema.sql').read_text())
    con.execute("UPDATE PL_SETTINGS SET ORGANIZATION_NAME='Trinity',email_password='not-for-export'")
    con.execute('INSERT INTO playlist(playlist_name,song_name,season,play_date_from,play_date_to,scheduled_time1,scheduled_time12,song_duration) VALUES(?,?,?,?,?,?,?,?)', ('Daily List', 'Music\\01-Bell.mp3', 'Daily List', '2020-01-01', '2099-12-31', '03:15:09', '17:23:01', '0:02'))
    con.execute("UPDATE silence_schedule SET enabled=1,monday=1,start_time='12:00',end_time='13:00' WHERE silence_id=1")
    con.commit()
    con.close()
    before = src.read_bytes()

    def launch():
        return pw.chromium.launch_persistent_context(str(tmp / 'browser'), executable_path=args.chromium, args=['--no-sandbox'], viewport={'width': 1024, 'height': 768})
    errors = []
    ctx = launch()
    p = ctx.pages[0]
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    expect(p.locator('#offline')).to_contain_text('Ready to open offline')
    p.click('nav [data-panel=databasePanel]')
    p.set_input_files('#databaseFile', {'name': 'bad.db', 'mimeType': 'application/octet-stream', 'buffer': b'broken'})
    expect(p.locator('#dbMessage')).to_contain_text('unzipped')
    p.set_input_files('#databaseFile', str(src))
    expect(p.locator('#dbSummary')).to_contain_text('Trinity')
    p.click('#discardImport')
    expect(p.locator('#heading')).to_have_text('My organization')
    p.set_input_files('#databaseFile', str(src))
    p.click('#useImported')
    expect(p.locator('#heading')).to_have_text('Trinity')
    expect(p.locator('.timeGrid input').nth(11)).to_have_value('17:23:01')
    audio = tmp / '01-Bell.mp3'
    shutil.copyfile(root / 'carillon-web/test-chime.mp3', audio)
    p.set_input_files('#files', str(audio))
    expect(p.locator('#state')).to_contain_text('1 kept for restart')
    p.click('nav [data-panel=databasePanel]')
    with p.expect_download() as d:
        p.click('#exportDb')
    backup = sqlite3.connect(d.value.path())
    assert backup.execute('pragma integrity_check').fetchone()[0] == 'ok'
    assert backup.execute('select ORGANIZATION_NAME,email_password from PL_SETTINGS').fetchone() == ('Trinity', None)
    assert backup.execute('select count(*) from playlist').fetchone()[0] == 1
    assert backup.execute('select count(*) from silence_schedule where enabled=1').fetchone()[0] == 1
    assert backup.execute('select scheduled_time2,scheduled_time12 from playlist').fetchone() == (None, '17:23:01')
    backup.close()
    p.fill('#dbName', 'Second Church')
    p.click('#createDb button')
    expect(p.locator('#heading')).to_have_text('Second Church')
    expect(p.locator('#libraryCount')).to_have_text('0 songs')
    p.click('nav [data-panel=databasePanel]')
    p.select_option('#databaseList', label='Trinity')
    p.click('#switchDb')
    expect(p.locator('#heading')).to_have_text('Trinity')
    expect(p.locator('#play')).to_be_enabled()
    p.check('#arm')
    expect(p.locator('#log')).to_contain_text('Schedule started')
    ctx.close()
    ctx = launch()
    ctx.set_offline(True)
    p = ctx.pages[0]
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    expect(p.locator('#heading')).to_have_text('Trinity')
    expect(p.locator('#resumeSchedule')).to_be_visible()
    p.click('#play')
    expect(p.locator('#playerTitle')).to_have_text('01-Bell')
    p.wait_for_function("document.querySelector('audio').ended")
    t = p.evaluate('new Date(Date.now()+9000).toTimeString().slice(0,8)')
    p.locator('.timeGrid input').first.fill(t)
    p.click('#saveSong')
    p.click('#resumeSchedule')
    expect(p.locator('#log')).to_contain_text('Played Song: 01-Bell', timeout=16000)
    p.uncheck('#arm')
    ctx.close()
    assert src.read_bytes() == before
    assert not errors, errors
    print('PASS corrupt rejection, cancel, v9 SQLite import, separate creation and switching, export integrity and privacy, real browser process restart offline, retained MP3, manual playback and scheduled restart playback.')
