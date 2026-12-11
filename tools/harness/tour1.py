import sys
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed

with sync_playwright() as p:
    b = p.chromium.launch()
    W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']
    me = studs[0]

    # ---- a student, phone ----
    anon = b.new_context(**PHONE); pg = anon.new_page()
    pg.goto(BASE + '/login'); pg.wait_for_timeout(700); pg.screenshot(path=f'{OUT}/s01-login.png')
    me.goto('/class'); me.shot('s02-class-none')
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']
    me.goto('/class'); me.shot('s03-class-live')
    me.goto(f"/class/{run['id']}"); me.shot('s04-run-waiting')
    prof.api('PATCH', f"/instructor/runs/{run['id']}", {'attendance_open': True})
    prof.api('POST', f"/instructor/runs/{run['id']}/attendance-code")
    me.page.wait_for_timeout(1500); me.shot('s05-attendance')
    open('/tmp/run.txt', 'w').write(run['id'])
    for w in [prof] + studs: print(w.email, w.errors[:3])
    b.close()
