import json, sys
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed

def run_flow(b):
    W = seed(b)
    prof, studs, sess, qs, s1, quiz = W['prof'], W['students'], W['sess'], W['qs'], W['s1'], W['quiz']
    me = studs[0]
    q = {x['kind'] + str(i): x for i, x in enumerate(qs)}
    mc, num, txt, poll, jr, st, ta = qs
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']
    R = run['id']
    proj = Who(b, 'prof@pitt.edu', **PROJECTOR)
    ctl_phone = Who(b, 'prof@pitt.edu', **PHONE)
    ctrl = Who(b, 'prof@pitt.edu', **DESKTOP)
    ctrl.goto(f'/instructor/runs/{R}')

    def ask(question, **kw):
        prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [question['id']], **kw})
        for w in studs: w.page.wait_for_timeout(0)
        me.page.wait_for_timeout(1300); proj.page.wait_for_timeout(300)

    # ---- attendance
    prof.api('PATCH', f'/instructor/runs/{R}', {'attendance_open': True})
    prof.api('POST', f'/instructor/runs/{R}/attendance-code')
    proj.goto(f'/present/{R}'); proj.shot('p01-attendance')
    code = prof.api('POST', f'/instructor/runs/{R}/attendance-code')['code']
    for w in studs[1:4]: w.api('POST', f'/runs/{R}/checkin', {'code': code})
    me.goto(f'/class/{R}'); me.shot('s05-attendance')
    code = prof.api('POST', f'/instructor/runs/{R}/attendance-code')['code']
    me.page.fill('input[aria-label="Attendance code"]', code); me.page.wait_for_timeout(1200); me.shot('s06-checked-in')

    # ---- multiple choice
    ask(mc)
    me.shot('s07-mc-open'); proj.shot('p02-mc-open'); ctrl.page.wait_for_timeout(600); ctrl.shot('i03a-control-open')
    ctl_phone.goto(f'/instructor/runs/{R}'); ctl_phone.shot('i04a-phone-control-open')
    me.page.click('button[role=radio] >> nth=1'); me.page.wait_for_timeout(900); me.shot('s08-mc-tapped')
    for i, w in enumerate(studs[1:6]): w.api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': [1, 1, 2, 0, 1][i]}}})
    proj.page.wait_for_timeout(1200); proj.shot('p03-mc-answered')
    prof.api('POST', f'/instructor/runs/{R}/close', {}); me.page.wait_for_timeout(1200)
    me.shot('s10-mc-closed'); proj.shot('p04-mc-closed'); ctrl.page.wait_for_timeout(600); ctrl.shot('i03b-control-closed')
    prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'reveal': True}); me.page.wait_for_timeout(1200); proj.page.wait_for_timeout(800)
    me.shot('s11-mc-revealed'); proj.shot('p05-mc-revealed')

    # ---- number
    ask(num); me.shot('s12-numeric')
    me.page.fill('input[aria-label="Your answer"]', '540'); me.shot('s12b-numeric-typed')
    me.page.click('button.btn-big'); me.page.wait_for_timeout(900); me.shot('s12c-numeric-saved')
    # ---- journal
    ask(jr); me.shot('s13v-journal-view'); me.shot('s13-journal', full=True); proj.shot('p06-journal')
    # ---- statement
    ask(st); me.shot('s14-statement', full=True)
    # ---- taccount
    ask(ta); me.shot('s15v-taccount-view'); me.page.mouse.wheel(0, 900); me.shot('s15w-taccount-scrolled'); me.shot('s15-taccount', full=True)
    prof.api('POST', f'/instructor/runs/{R}/close', {})
    json.dump({'run': R, 'sess': sess['id'], 'quiz': quiz['id'], 'qs': [x['id'] for x in qs]}, open('/tmp/ids.json', 'w'))

    # ---- instructor pages
    prof.goto('/instructor'); prof.shot('i01-sessions')
    prof.goto(f"/instructor/{sess['id']}"); prof.shot('i02-editor', full=True)
    prof.goto(f'/instructor/runs/{R}'); prof.shot('i03-control', full=True)
    ctl_phone.goto(f'/instructor/runs/{R}'); ctl_phone.shot('i04-control-phone', full=True)
    prof.goto(f"/instructor/{sess['id']}/grades"); prof.shot('i05-grades')
    prof.goto('/instructor/settings'); prof.shot('i06-settings', full=True)
    me.goto('/record'); me.shot('s16-record', full=True)
    me.goto('/settings'); me.shot('s17-settings', full=True)
    for w in [prof, proj, ctl_phone] + studs: 
        if w.errors: print(w.email, w.errors[:3])

if __name__ == '__main__':
    with sync_playwright() as p:
        b = p.chromium.launch()
        run_flow(b)
        b.close()
