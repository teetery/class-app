from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, sess, s1 = W['prof'], W['sess'], W['s1']
    g = prof.api('POST', '/instructor/groups', {'name': 'Managerial Accounting', 'section_ids': [s1['id']]})['group']
    prof.api('PATCH', f"/instructor/sessions/{sess['id']}", {'group_id': g['id']})
    prof.goto('/instructor'); prof.page.wait_for_timeout(800)
    prof.page.get_by_role('button', name='Import / export').first.click(); prof.page.wait_for_timeout(1200)
    ta = prof.page.locator('textarea.course-text'); t = ta.input_value()
    ta.fill(t.replace('Which account is debited when wages are accrued?', 'Which account is DEBITED when wages are accrued?') + '\n=== SESSION: Week 6: New ===\nmode: live\n\n1. A new question?\nA. Yes *\nB. No\ntime: 30\n')
    prof.page.get_by_role('button', name='Preview the changes').click(); prof.page.wait_for_timeout(1200); prof.shot('o-modal')
    bad = ta.input_value().replace('time: 30', 'time: soon'); ta.fill(bad)
    prof.page.get_by_role('button', name='Preview the changes').click(); prof.page.wait_for_timeout(1000); prof.shot('o-modal-error')
    b.close()
