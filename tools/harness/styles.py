from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch()
    W = seed(b); prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']
    mc = qs[0]
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    me = studs[0]; proj = Who(b, 'prof@pitt.edu', **PROJECTOR)
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]})
    for i, w in enumerate(studs[:6]): w.api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': [1, 1, 1, 2, 0, 1][i]}}})
    prof.api('POST', f'/instructor/runs/{R}/close', {})
    prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'show_results': True, 'reveal': True})
    proj.goto(f'/present/{R}'); me.goto(f'/class/{R}')
    me.goto('/settings'); me.page.wait_for_timeout(500); me.shot('st-settings', full=False)
    for st in ['bold', 'clean', 'professional', 'friendly']:
        proj.page.evaluate(f"document.documentElement.dataset.style='{st}'"); proj.page.wait_for_timeout(250)
        proj.page.screenshot(path=f'{OUT}/st-proj-{st}.png', clip={'x': 960, 'y': 0, 'width': 960, 'height': 620})
        me.goto(f'/class/{R}', wait=500)
        me.page.evaluate(f"document.documentElement.dataset.style='{st}'"); me.page.wait_for_timeout(250)
        me.page.screenshot(path=f'{OUT}/st-phone-{st}.png')
    b.close()
