import json, sys
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
AUDIT = open('audit.js').read()

def audit(who, name, **o):
    r = who.page.evaluate(AUDIT, o or None)
    print(f"\n== {name}  (page {r['pageHeight']}px tall in a {r['viewport']}px window)")
    if r['overflowX']: print('   SIDEWAYS SCROLL: content is', r['overflowX'], 'px wide')
    if r['taps']:
        print(f"   {len(r['taps'])} tap targets under {o.get('minTap',44)}px:", '; '.join(f"{t['el']} '{t['text']}' {t['w']}x{t['h']}" for t in r['taps'][:9]))
    if r['small']: print('   small text:', '; '.join(f"{k} ('{v}')" for k, v in list(r['small'].items())[:8]))
    if r['low']: print('   low contrast:', '; '.join(f"{k} {v['ratio']}<{v['need']} '{v['text']}'" for k, v in list(r['low'].items())[:8]))
    return r

with sync_playwright() as p:
    b = p.chromium.launch()
    W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']
    me = studs[0]
    mc, num, txt, poll, jr, st, ta = qs
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    ctl = Who(b, 'prof@pitt.edu', **PHONE)
    proj = Who(b, 'prof@pitt.edu', **PROJECTOR)
    ask = lambda q: (prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [q['id']]}), me.page.wait_for_timeout(1200))

    me.goto('/class'); audit(me, 'PHONE student: class list')
    me.goto(f'/class/{R}')
    ask(mc); audit(me, 'PHONE student: multiple choice open')
    ask(num); audit(me, 'PHONE student: numeric open')
    ask(jr); audit(me, 'PHONE student: journal entry open')
    ask(st); audit(me, 'PHONE student: income statement open')
    ask(ta); audit(me, 'PHONE student: T-accounts open')
    prof.api('POST', f'/instructor/runs/{R}/close', {})
    me.goto('/record'); audit(me, 'PHONE student: my record')
    me.goto('/settings'); audit(me, 'PHONE student: settings')
    ctl.goto(f'/instructor/runs/{R}'); audit(ctl, 'PHONE instructor: control panel')
    ctl.goto(f"/instructor/{sess['id']}"); audit(ctl, 'PHONE instructor: session editor')
    prof.goto(f'/instructor/runs/{R}'); audit(prof, 'DESKTOP instructor: control panel', minTap=36)
    prof.goto(f"/instructor/{sess['id']}"); audit(prof, 'DESKTOP instructor: session editor', minTap=36)
    prof.goto('/instructor'); audit(prof, 'DESKTOP instructor: sessions list', minTap=36)
    prof.goto('/instructor/settings'); audit(prof, 'DESKTOP instructor: settings', minTap=36)
    proj.goto(f'/present/{R}'); audit(proj, 'PROJECTOR: attendance', minText=28, minTap=0)
    prof.api('PATCH', f'/instructor/runs/{R}', {'attendance_open': False})
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]}); proj.page.wait_for_timeout(1500)
    audit(proj, 'PROJECTOR: question open', minText=28, minTap=0); proj.shot('p10-q-open')
    for w in studs[1:6]: w.api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': 1}}})
    prof.api('POST', f'/instructor/runs/{R}/close', {}); proj.page.wait_for_timeout(1200)
    prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'reveal': True}); proj.page.wait_for_timeout(1200)
    audit(proj, 'PROJECTOR: revealed answer', minText=28, minTap=0); proj.shot('p11-revealed')

    # themes x accents, on the screens people live in
    print('\n\n==== CONTRAST ACROSS EVERY THEME AND ACCENT ====')
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]}); me.goto(f'/class/{R}')
    me.api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': 1}}}); me.page.reload(); me.page.wait_for_timeout(1200)
    prof.goto(f'/instructor/runs/{R}')
    worst = {}
    for who, label in ((me, 'student question'), (prof, 'control panel')):
        for theme in ('light', 'dark'):
            for accent in ('royal', 'violet', 'teal', 'green', 'orange', 'red', 'pink', 'amber'):
                who.page.evaluate(f"document.documentElement.dataset.theme='{theme}'; document.documentElement.dataset.accent='{accent}'")
                who.page.wait_for_timeout(120)
                r = who.page.evaluate(AUDIT, None)
                for k, v in r['low'].items():
                    key = (label, k, v['text'])
                    worst.setdefault(key, []).append((v['ratio'], v['need'], theme, accent))
    if not worst: print('every text/background pair passes in all 16 combinations')
    for (label, k, text), rows in sorted(worst.items(), key=lambda kv: min(r[0] for r in kv[1])):
        lo = min(rows)
        print(f"{label:17} {k:28} '{text}'  worst {lo[0]} (needs {lo[1]}) in {lo[2]}/{lo[3]};  fails in {len(rows)} of 16")
    b.close()
