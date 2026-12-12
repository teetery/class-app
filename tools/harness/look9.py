from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, s1 = W['prof'], W['students'], W['s1']; me = studs[0]
    qs = W['qs']; st = qs[5]
    ex = prof.api('POST', '/instructor/sessions', {'title': 'Tables', 'mode': 'live'})['session']
    prof.api('POST', f"/instructor/sessions/{ex['id']}/import", {'text': "1. Using the trial balance below, what is the total of the debit column?\n| Account | Debit | Credit |\n|---|---:|---:|\n| Cash | 4,000 | |\n| Equipment | 6,000 | |\n| Accounts Payable | | 3,500 |\n| Owner's Capital | | 6,500 |\nanswer: 10,000\npoints: 1 + 2"})
    tq = prof.api('GET', f"/instructor/sessions/{ex['id']}")['questions'][0]
    run = prof.api('POST', f"/instructor/sessions/{ex['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [tq['id']]})
    me.api('POST', f'/runs/{R}/answers', {'answers': {tq['id']: {'value': 9000}}})
    prof.api('POST', f'/instructor/runs/{R}/close', {}); prof.api('PATCH', f'/instructor/runs/{R}/questions/{tq["id"]}', {'reveal': True})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(1500); me.page.screenshot(path=f'{OUT}/r-stem.png', full_page=True)
    prof.api('PATCH', f'/instructor/runs/{R}', {'status': 'ended'})
    run2 = prof.api('POST', f"/instructor/sessions/{W['sess']['id']}/runs", {'section_id': s1['id']})['run']; R2 = run2['id']
    prof.api('POST', f'/instructor/runs/{R2}/open', {'question_ids': [st['id']]})
    me.goto(f'/class/{R2}'); me.page.wait_for_timeout(1200)
    for inp in me.page.locator('.stmt-table input').all()[:2]: inp.fill('12000')
    me.page.wait_for_timeout(1800)
    prof.api('POST', f'/instructor/runs/{R2}/close', {}); prof.api('PATCH', f'/instructor/runs/{R2}/questions/{st["id"]}', {'reveal': True})
    me.page.wait_for_timeout(1800)
    me.page.screenshot(path=f'{OUT}/r-stmt.png', full_page=True)
    b.close()
