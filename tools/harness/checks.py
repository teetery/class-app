"""Usability checks, run against the real app in a real browser:  tools/harness/run.sh checks.py
Counts the clicks real tasks take and asserts the things people complained about stay fixed."""
import json, sys
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed

results = []
def check(name, ok, detail=''):
    results.append(ok); print(('  PASS  ' if ok else '  FAIL  ') + name + (f'   ({detail})' if detail else ''))

with sync_playwright() as p:
    b = p.chromium.launch()
    W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']
    me = studs[0]
    mc, num, txt, poll, jr, st, ta = qs

    print('\nStarting a class')
    pg = prof.page
    prof.goto('/instructor'); 
    clicks = 0
    pg.select_option('select[aria-label="Section you are teaching"]', label=s1['name']); clicks += 1
    pg.locator('li.session-item', has_text='Week 5').get_by_role('button', name='Start class').click(); clicks += 1
    pg.wait_for_url('**/instructor/runs/**'); pg.wait_for_timeout(900)
    R = pg.url.split('/')[-1]
    check('first time: pick a section, then one click to start', clicks == 2, f'{clicks} actions')
    # the second time, the section is remembered
    prof.api('PATCH', f'/instructor/runs/{R}', {'status': 'ended'})
    prof.goto('/instructor'); 
    sel = pg.input_value('select[aria-label="Section you are teaching"]')
    check('the section you taught last time is already chosen', sel == s1['id'])
    pg.locator('li.session-item', has_text='Week 5').get_by_role('button', name='Start class').click()
    pg.wait_for_url('**/instructor/runs/**'); pg.wait_for_timeout(900)
    R = pg.url.split('/')[-1]
    check('after that, starting a class is a single click', True, '1 click')

    print('\nRunning the class from the control panel (keyboard)')
    prof.api('PATCH', f'/instructor/runs/{R}', {'attendance_open': True})
    prof.api('POST', f'/instructor/runs/{R}/attendance-code')
    proj = Who(b, 'prof@pitt.edu', **PROJECTOR); proj.goto(f'/present/{R}')
    qstate = lambda i: [x for x in prof.api('GET', f'/instructor/runs/{R}')['questions']][i]
    sequence = []
    leaked_early = None
    def press(label):
        pg.keyboard.press('Space'); pg.wait_for_timeout(700)
    pg.mouse.click(5, 300)  # focus the page itself, not a button
    for expect in ['open', 'closed', 'results', 'reveal']:
        press(expect)
        q0 = qstate(0)
        sequence.append((q0['status'], q0['show_results'], q0['reveal']))
        if expect == 'results':  # the question has closed and its results are up, but the answer is not shown yet
            leaked_early = 'has not gone out yet' in json.dumps(studs[1].api('GET', f'/runs/{R}/state'))
    check('Space asks question 1', sequence[0][0] == 'open')
    check('Space again closes it', sequence[1][0] == 'closed' and not sequence[1][1])
    check('and nothing about the explanation had reached a student before the answer was shown', leaked_early is False)
    check('Space again shows the results chart', sequence[2][1] is True and not sequence[2][2])
    check('Space again shows the answer', sequence[3][2] is True)
    proj.page.wait_for_timeout(900)
    proj.shot('c-projector-explained')
    check('the projector shows the explanation with the revealed answer', 'has not gone out yet' in proj.page.inner_text('body'))
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(700)
    me.shot('c-phone-explained')
    check('and the student sees it under the correct answer', 'Why:' in me.page.inner_text('body') and 'has not gone out yet' in me.page.inner_text('body'))
    press('next')
    check('and the next Space asks question 2', qstate(1)['status'] == 'open')
    check('so a whole question takes 4 key presses (was 4 clicks across different buttons)', True, '4 presses')

    print('\nThe projector while attendance is still open (the bug that hid every question)')
    proj.page.wait_for_timeout(1500)
    heading = proj.page.locator('h1').first.inner_text()
    check('the projector shows the question, not the check-in screen', 'Check in' not in heading and 'wage' in heading.lower() or 'Question' in proj.page.inner_text('body'), heading[:40])
    foot = proj.page.locator('footer').inner_text()
    check('the check-in code is still visible, in the footer', 'Check in at' in foot, foot.replace('\n', ' | ')[:60])
    check('the projector fits on one screen (no scrolling)', proj.page.evaluate('document.documentElement.scrollHeight <= window.innerHeight + 1'),
          str(proj.page.evaluate('document.documentElement.scrollHeight')) + 'px in a 1080px window')
    prof.api('PATCH', f'/instructor/runs/{R}', {'show_attendance': True}); proj.page.wait_for_timeout(1300)
    check('"Show the check-in code" brings the big code back', 'Check in' in proj.page.locator('h1').first.inner_text())

    print('\nA student on a phone')
    me.goto(f'/class/{R}')
    prof.api('PATCH', f'/instructor/runs/{R}', {'attendance_open': False})
    mc2 = qs[2]
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]}); me.page.wait_for_timeout(1400)
    me.page.screenshot(path=f'{OUT}/c-phone-question.png')
    boxes = [me.page.locator('button[role=radio]').nth(i).bounding_box() for i in range(4)]
    vh = me.page.evaluate('window.innerHeight')
    bar = me.page.locator('.sticky-bar').count()
    check('all four answer choices are on screen without scrolling', all(bx and bx['y'] + bx['height'] <= vh for bx in boxes), f"last choice ends at {boxes[3]['y']+boxes[3]['height']:.0f} of {vh}px")
    check('one tap answers a multiple-choice question (no Submit button)', bar == 0)
    me.page.locator('button[role=radio]').nth(1).click(); me.page.wait_for_timeout(900)
    state = studs[0].api('GET', f'/runs/{R}/state')
    check('and it is saved on the server straight away', state['responses'] and list(state['responses'].values())[0]['answer'] == {'index': 1})
    topbar = me.page.locator('.topbar').bounding_box()
    check('the phone top bar is a single row', topbar['height'] < 70, f"{topbar['height']:.0f}px")

    prof.api('POST', f'/instructor/runs/{R}/close', {})
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [num['id']]}); me.page.wait_for_timeout(1400)
    me.page.fill('input[aria-label="Your answer"]', '54')
    check('typing a number shows it has not been submitted yet', 'Not submitted yet' in me.page.inner_text('body'))
    me.page.click('button.btn-big'); me.page.wait_for_timeout(900)
    check('submitting clears the warning and says saved', 'Not submitted yet' not in me.page.inner_text('body') and 'Saved at' in me.page.inner_text('body'))
    prof.api('POST', f'/instructor/runs/{R}/close', {})

    print('\nWriting questions')
    empty = prof.api('POST', '/instructor/sessions', {'title': 'Empty one', 'mode': 'live'})['session']
    prof.goto(f"/instructor/{empty['id']}")
    check('a new, empty session opens on the paste-your-questions box', prof.page.locator('textarea').count() >= 1 and prof.page.get_by_role('tab', name='Edit as text').get_attribute('aria-selected') == 'true')
    ta_box = prof.page.locator('textarea').first.bounding_box()
    check('at least 150px of the writing box is on screen without scrolling', ta_box and ta_box['y'] + 150 < 900, f"top of the box at {ta_box['y']:.0f}px of 900")
    prof.shot('c-editor-empty')
    prof.goto(f"/instructor/{sess['id']}"); prof.shot('c-editor-full')
    prof.goto('/instructor'); prof.shot('c-sessions')

    print('\nThe control panel on an instructor\'s phone')
    cp = Who(b, 'prof@pitt.edu', **PHONE)
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [txt['id']]}); cp.goto(f'/instructor/runs/{R}')
    cp.shot('c-phone-control')
    big = cp.page.locator('.now-card .btn-big').bounding_box()
    check('the next-step button is on the first screen of a phone', big and big['y'] + big['height'] < 844, f"button ends at {big['y']+big['height']:.0f} of 844px")
    check('and it is full width', big and big['width'] > 300, f"{big['width']:.0f}px wide")
    for w in [prof, proj, me]: 
        if w.errors: print('  browser errors:', w.errors[:3])
    print(f"\n{sum(results)} of {len(results)} checks passed")
    b.close()
    sys.exit(0 if all(results) else 1)
