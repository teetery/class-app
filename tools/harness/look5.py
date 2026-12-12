import io
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
# a chart-like picture to attach
im = Image.new('RGB', (900, 420), (247, 246, 242)); d = ImageDraw.Draw(im)
for i, (h, c) in enumerate([(120, (61, 90, 254)), (260, (139, 77, 255)), (190, (255, 79, 139)), (320, (255, 171, 26))]):
    d.rectangle([90 + i * 190, 380 - h, 230 + i * 190, 380], fill=c)
d.line([60, 380, 860, 380], fill=(11, 13, 36), width=4); buf = io.BytesIO(); im.save(buf, 'PNG')
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, sess, s1 = W['prof'], W['students'], W['sess'], W['s1']; me = studs[0]
    up = prof.ctx.request.post(f'{BASE}/api/instructor/images', data=buf.getvalue(), headers={'content-type': 'image/png', 'origin': BASE})
    iid = up.json()['id']
    sid = prof.api('POST', '/instructor/sessions', {'title': 'Pictures', 'mode': 'live'})['session']['id']
    text = f"1. Use the trial balance and the chart to answer: what is the total of the debit column?\n| Account | Debit | Credit |\n|---|---:|---:|\n| Cash | 4,000 | |\n| Equipment | 6,000 | |\n| Accounts Payable | | 3,500 |\n| Owner's Capital | | 6,500 |\nimage: {iid}\nanswer: 10,000\npoints: 1 + 2"
    prof.api('POST', f'/instructor/sessions/{sid}/import', {'text': text})
    q = prof.api('GET', f'/instructor/sessions/{sid}')['questions'][0]
    run = prof.api('POST', f'/instructor/sessions/{sid}/runs', {'section_id': s1['id']})['run']; R = run['id']
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [q['id']]})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(1500); me.page.screenshot(path=f'{OUT}/p-phone.png', full_page=True)
    prof.goto(f'/instructor/runs/{R}'); prof.page.wait_for_timeout(1500); prof.shot('p-action')
    prof.goto(f'/instructor/{sid}'); prof.page.wait_for_timeout(1500); prof.shot('p-editor')
    b.close()
