from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']; me = studs[0]; mc = qs[0]
    anon = b.new_context(**PHONE); lp = anon.new_page(); lp.goto(BASE + '/login'); lp.wait_for_timeout(700); lp.screenshot(path=f'{OUT}/l-login.png')
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    me.goto('/settings'); me.page.wait_for_timeout(1200); me.shot('l-phone-join')            # the Join pill, out of class
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(600)
    me.page.locator('button[role=radio]').nth(1).click(); me.page.wait_for_timeout(800); me.shot('l-phone-q')
    for i, idx in [(1, 1), (2, 1), (3, 0), (4, 2)]: studs[i].api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': idx}}})
    proj = Who(b, 'prof@pitt.edu', **PROJECTOR); proj.goto(f'/present/{R}')
    prof.goto(f'/instructor/runs/{R}'); prof.page.wait_for_timeout(1400); prof.shot('l-action-open')
    prof.api('POST', f'/instructor/runs/{R}/close', {}); prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'reveal': True, 'show_results': True})
    me.page.wait_for_timeout(1600); me.shot('l-phone-reveal')
    prof.page.wait_for_timeout(1600); prof.shot('l-action-reveal')
    proj.page.wait_for_timeout(1800); proj.shot('l-proj-reveal')
    prof.goto('/instructor'); prof.shot('l-sessions')
    b.close()
