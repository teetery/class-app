from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']; me = studs[0]; mc = qs[0]
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]})
    for i, idx in [(1, 1), (2, 1), (3, 0), (4, 2)]: studs[i].api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': idx}}})
    proj = Who(b, 'prof@pitt.edu', **PROJECTOR)
    for st in ['bold', 'around', 'hoot', 'trix']:
        me.api('PATCH', '/me', {'style': st}); prof.api('PATCH', '/me', {'style': st}); proj.api('PATCH', '/me', {'style': st})
        me.goto(f'/class/{R}'); me.page.wait_for_timeout(700)
        me.page.locator('button[role=radio]').nth(1).click(); me.page.wait_for_timeout(700); me.shot(f't-{st}-phone')
    prof.api('POST', f'/instructor/runs/{R}/close', {}); prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'reveal': True, 'show_results': True})
    for st in ['bold', 'around', 'hoot', 'trix']:
        prof.api('PATCH', '/me', {'style': st}); proj.api('PATCH', '/me', {'style': st})
        prof.goto(f'/instructor/runs/{R}'); prof.page.wait_for_timeout(1700); prof.shot(f't-{st}-ctl')
        proj.goto(f'/present/{R}'); proj.page.wait_for_timeout(1700); proj.shot(f't-{st}-proj')
    prof.api('PATCH', '/me', {'style': 'hoot'}); prof.goto('/settings'); prof.page.wait_for_timeout(900)
    prof.page.locator('.style-grid').screenshot(path=f'{OUT}/t-picker.png')
    b.close()
