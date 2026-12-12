from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']; me = studs[0]
    mc, num, txt, poll, jr, st, ta = qs
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    # MC: answers in, then closed (drumroll), then shown
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]})
    for i, idx in [(0, 1), (1, 1), (2, 1), (3, 0), (4, 2)]: studs[i].api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': idx}}})
    prof.goto(f'/instructor/runs/{R}'); prof.page.wait_for_timeout(1500); prof.shot('m-open')
    prof.api('POST', f'/instructor/runs/{R}/close', {})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(1200); me.shot('m-drum')
    prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'reveal': True})
    prof.page.wait_for_timeout(1800); prof.shot('m-shown')
    me.page.wait_for_timeout(1500); me.shot('m-waiting')
    # an accounting problem
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [jr['id']]})
    studs[1].api('POST', f'/runs/{R}/answers', {'answers': {jr['id']: {'entries': [[]]}}}) if False else None
    prof.page.wait_for_timeout(1500); prof.shot('m-sim')
    b.close()
