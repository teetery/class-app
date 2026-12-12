from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']; me = studs[0]
    jr = qs[4]
    g = prof.api('POST', '/instructor/groups', {'name': 'Managerial Accounting', 'section_ids': [s1['id']]})['group']
    prof.api('POST', '/instructor/groups', {'name': 'Intro (spring)', 'section_ids': []})
    prof.api('PATCH', f"/instructor/sessions/{sess['id']}", {'group_id': g['id']})
    prof.goto('/instructor'); prof.page.wait_for_timeout(800); prof.shot('n-groups-closed')
    prof.page.get_by_role('button', name='Managerial Accounting').first.click(); prof.page.wait_for_timeout(500); prof.shot('n-groups-open')
    # a class with attendance and a vibe, then the course gradebook
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    prof.api('PATCH', f'/instructor/runs/{R}', {'attendance_open': True}); code = prof.api('POST', f'/instructor/runs/{R}/attendance-code')['code']
    me.api('POST', f'/runs/{R}/checkin', {'code': code}); me.api('POST', f'/runs/{R}/vibe', {'mood': 'not_great', 'note': 'Tired this week'})
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [qs[0]['id']]})
    me.api('POST', f'/runs/{R}/answers', {'answers': {qs[0]['id']: {'index': 1}}})
    prof.api('POST', f'/instructor/runs/{R}/close', {}); prof.api('PATCH', f"/instructor/runs/{R}/questions/{qs[0]['id']}", {'reveal': True})
    print('COURSE', [(r['email'], r['attended'], r['classes'], r['percent'], r['vibe'] and r['vibe']['mood']) for r in prof.api('GET', '/instructor/course')['rows']][:3])
    prof.goto('/instructor/course'); prof.page.wait_for_timeout(1200)
    print('PAGE', prof.page.inner_text('body')[:260].replace('\n',' | '), '| errors:', prof.errors[:2])
    prof.shot('n-course0')
    prof.page.get_by_role('button', name='Show vibe history').first.click(timeout=3000); prof.page.wait_for_timeout(600); prof.shot('n-course')
    # the account search on a journal entry
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [jr['id']]})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(1200)
    me.page.locator('input[role=combobox]').first.click(); me.page.keyboard.type('wage'); me.page.wait_for_timeout(300); me.shot('n-search')
    b.close()
