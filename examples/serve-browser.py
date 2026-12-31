"""Serve three synthetic silent WAV fixtures and static example; localhost only."""
import argparse, io, wave
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
def silence():
    out=io.BytesIO()
    with wave.open(out,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(8000)
        wav.writeframes(b'\0\0'*4000)
    return out.getvalue()
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kw):super().__init__(*args,directory=str(ROOT),**kw)
    def do_GET(self):
        if self.path in [f'/examples/silent-{n}.wav' for n in (1,2,3)]:
            data=silence()
            self.send_response(200);self.send_header('Content-Type','audio/wav')
            self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
        super().do_GET()
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--port',type=int,default=8790);args=p.parse_args()
    print(f'http://127.0.0.1:{args.port}/examples/browser.html',flush=True)
    ThreadingHTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
