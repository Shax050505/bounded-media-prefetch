"""Optional reproducible browser media check; requires Python Playwright/Chromium.
Use CHROMIUM_EXECUTABLE for an existing executable, no browser downloads here."""
import os, subprocess, sys, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent
port=8793
base=f'http://127.0.0.1:{port}'
server=subprocess.Popen([sys.executable,str(ROOT/'examples/serve-browser.py'),'--port',str(port)])
try:
    for _ in range(50):
        try:
            urllib.request.urlopen(base+'/examples/browser.html',timeout=.2).close()
            break
        except OSError:time.sleep(.1)
    else: raise RuntimeError('Local example did not start')
    with sync_playwright() as p:
        opts={}
        if os.environ.get('CHROMIUM_EXECUTABLE'):opts['executable_path']=os.environ['CHROMIUM_EXECUTABLE']
        browser=p.chromium.launch(**opts)
        page=browser.new_page(viewport={'width':390,'height':844})
        errors=[];requests=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.on('request',lambda request:requests.append(request.url))
        page.goto(base+'/examples/browser.html')
        page.locator('#start').click()
        page.wait_for_function("document.querySelector('#status').textContent.includes('Complete')",timeout=10000)
        result=page.locator('#status').inner_text()
        assert 'Clip 1 direct' in result and 'Clip 2 prefetched' in result and 'Clip 3 prefetched' in result,result
        assert not errors,errors
        audio=[u for u in requests if 'silent-' in u and u.endswith('.wav')]
        assert len(audio)==3,audio
        assert all(u.startswith((base+'/', 'blob:'+base+'/')) for u in requests),requests
        page.locator('#start').click()
        page.wait_for_function("document.querySelector('#status').textContent.includes('Clip 1')")
        page.locator('#stop').click()
        assert page.locator('#player').get_attribute('src') is None
        assert 'Released' in page.locator('#status').inner_text()
        assert not errors,errors
        print('PASS: actual Chromium media playback; three local WAV requests; stop removes src; no external requests or JS errors')
        browser.close()
finally:
    server.terminate();server.wait(timeout=5)
