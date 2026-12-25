from pathlib import Path
from playwright.sync_api import sync_playwright
import sys
# Run Vite on 127.0.0.1:5197 first. Requires Python Playwright and Chrome.
# python tests/motion-review.py <output-directory> [sheet ...]
out=Path(sys.argv[1])
sheets=sys.argv[3 if len(sys.argv)>2 and ',' in sys.argv[2] else 2:] or 'long rail loop far jump grip seat wrist digits lap stroke steps back emote actions'.split()
out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--ignore-gpu-blocklist'])
 p=b.new_page(viewport={'width':1280,'height':400})
 p.on('console',lambda m:print(m.text[:600],flush=True) if m.type in ['error','log'] else None)
 p.route('**/verify',lambda r:r.fulfill(content_type='text/html',body='<style>body{margin:0;background:#1e262e;display:grid;grid-template-columns:repeat(4,320px)}figure{margin:0;text-align:center;color:white;font:600 16px/36px Arial}img{display:block}</style>'))
 p.goto('http://127.0.0.1:5197/verify')
 p.evaluate(Path(__file__).with_name('avatar-motion.js').read_text(encoding='utf-8-sig'), sys.argv[2].split(',') if len(sys.argv)>2 and ',' in sys.argv[2] else None)
 for name in sheets:
  p.evaluate('name=>window.sheet(name)',name)
  if name in ('long','rail','loop','check'): continue
  p.screenshot(path=str(out/(name+'.png')),full_page=True)
 b.close()
