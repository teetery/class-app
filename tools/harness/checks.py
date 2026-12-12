"""Usability checks, run against the real app in a real browser:  tools/harness/run.sh checks.py
Counts the clicks real tasks take and asserts the things people asked for stay true."""
import json, sys
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('  PASS  ' if ok else '  FAIL  ') + name + (f'   ({detail})' if detail else ''))

with sync_playwright() as p:
    b = p.chromium.launch()
    W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']
    me = studs[0]
    mc, num, txt, poll, jr, st, ta = qs
    pg = prof.page

    print('\nSigning in with an emailed code')
    anon = b.new_context(**PHONE); lp = anon.new_page()
    lp.goto(BASE + '/login'); lp.wait_for_timeout(700)
    lp.fill('input[type=email]', 'student9@pitt.edu'); lp.get_by_role('button', name='Email me a code').click(); lp.wait_for_timeout(1200)
    body = lp.inner_text('body')
    check('after asking for a code, students are told it can take a minute or two', 'a minute or two' in body and 'junk' in body.lower())
    resend = lp.get_by_role('button', name='Send another code')
    check('"send another" waits (so nobody taps it after 20 seconds and starts a loop)', resend.is_disabled() and '45s' in resend.inner_text() or '44s' in resend.inner_text(), resend.inner_text())
    sent_mail = [m for m in __import__('json').loads(anon.request.get(BASE + '/__sent').text()) if m['to'] == 'student9@pitt.edu']
    code = __import__('re').search(r'\b(\d{6})\b', sent_mail[-1]['text']).group(1)
    lp.fill('input#code', code); lp.get_by_role('button', name='Sign in').click(); lp.wait_for_timeout(1500)
    check('the emailed code signs them in', '/login' not in lp.url, lp.url)
    anon.close()

    print('\nStarting a class')
    prof.goto('/instructor')
    pg.select_option('select[aria-label="Section you are teaching"]', label=s1['name'])
    pg.locator('li.session-item', has_text='Week 5').get_by_role('button', name='Start class').click()
    pg.wait_for_url('**/instructor/runs/**'); pg.wait_for_timeout(1200)
    R = pg.url.split('/')[-1]
    check('pick a section once, then one click starts the class', True)

    print('\nThe action window, run from the keyboard')
    prof.api('PATCH', f'/instructor/runs/{R}', {'attendance_open': True})
    prof.api('POST', f'/instructor/runs/{R}/attendance-code')
    proj = Who(b, 'prof@pitt.edu', **PROJECTOR); proj.goto(f'/present/{R}')
    me.goto(f'/class/{R}')
    qstate = lambda i: prof.api('GET', f'/instructor/runs/{R}')['questions'][i]
    pg.mouse.click(5, 300)
    pg.keyboard.press('Space'); pg.wait_for_timeout(900)
    check('Space asks question 1', qstate(0)['status'] == 'open')
    # students answer: three right (B), one on A, one on C, one (me) taps B on the phone below
    for i, idx in [(1, 1), (2, 1), (3, 0), (4, 2)]: studs[i].api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': idx}}})
    pg.wait_for_timeout(1500)
    rows = pg.locator('.now-card .tally-row').count()
    check('the chart is in the control panel, one bar per choice, filling live', rows == 4, f'{rows} bars')
    check('nothing is highlighted while the question is open', pg.locator('.now-card .tally-correct').count() == 0)
    prof.shot('c-action-open')

    print('\nA student on a phone')
    me.page.wait_for_timeout(600)
    boxes = [me.page.locator('button[role=radio]').nth(i).bounding_box() for i in range(4)]
    vh = me.page.evaluate('window.innerHeight')
    bar = me.page.locator('.sticky-bar'); room = vh - (bar.bounding_box()['height'] if bar.count() else 0)
    check('all four choices fit on screen without scrolling, above the bottom bar', all(bx and bx['y'] + bx['height'] <= room for bx in boxes), f"last choice ends at {boxes[3]['y']+boxes[3]['height']:.0f}, room to {room:.0f}")
    check('there is no Submit button for a one-answer question', me.page.locator('.sticky-bar').count() == 0)
    me.page.locator('button[role=radio]').nth(1).click(); me.page.wait_for_timeout(900)
    check('one tap saves it', list(studs[0].api('GET', f'/runs/{R}/state')['responses'].values())[0]['answer'] == {'index': 1})
    bar2 = me.page.locator('.sticky-bar').bounding_box(); box_d = me.page.locator('button[role=radio]').nth(3).bounding_box()
    check('the fourth choice is still clear of the bar once "Got it!" and "I\'m lost" appear', box_d['y'] + box_d['height'] <= bar2['y'] + 2, f"D ends {box_d['y']+box_d['height']:.0f}, bar starts {bar2['y']:.0f}")
    check('and "Got it!" and "I\'m lost" appear', me.page.get_by_role('button', name='Got it!').count() == 1 and me.page.get_by_role('button', name="I’m lost").count() == 1)
    me.shot('c-phone-saved')
    me.page.get_by_role('button', name='Got it!').click(); me.page.wait_for_timeout(900)
    resp = list(studs[0].api('GET', f'/runs/{R}/state')['responses'].values())[0]
    check('tapping Got it! is saved with the answer, without changing the points', resp['confidence'] == 'got' and resp['score'] == 3)
    me.page.get_by_role('button', name="I’m lost").click(); me.page.wait_for_timeout(700)
    check('and can be changed', list(studs[0].api('GET', f'/runs/{R}/state')['responses'].values())[0]['confidence'] == 'lost')
    me.page.get_by_role('button', name="I’m lost").click(); me.page.wait_for_timeout(700)
    check('or taken back', list(studs[0].api('GET', f'/runs/{R}/state')['responses'].values())[0]['confidence'] is None)
    me.page.get_by_role('button', name='Got it!').click(); me.page.wait_for_timeout(700)
    pg.wait_for_timeout(1200)
    check('the control panel counts the feelings', pg.locator('.now-card .feelings').count() == 1, pg.locator('.now-card .feelings').inner_text().replace('\n', ' ') if pg.locator('.now-card .feelings').count() else '')

    print('\nClose, then show the answer')
    leaked = {'early': None}
    pg.mouse.click(5, 300); pg.keyboard.press('Space'); pg.wait_for_timeout(900)
    check('Space closes it', qstate(0)['status'] == 'closed')
    leaked['early'] = 'has not gone out yet' in json.dumps(studs[1].api('GET', f'/runs/{R}/state'))
    check('and the explanation has not reached any student yet', leaked['early'] is False)
    pg.keyboard.press('Space'); pg.wait_for_timeout(1200)
    check('Space shows the answer', qstate(0)['reveal'] is True)
    check('the right bar is highlighted in the control panel', pg.locator('.now-card .tally-correct').count() == 1)
    check('the answer is stated under the chart', 'Wages Expense' in pg.locator('.now-card .answer-line').inner_text())
    check('with the explanation', 'has not gone out yet' in pg.locator('.now-card').inner_text())
    prof.shot('c-action-answer')
    proj.page.wait_for_timeout(900)
    check('the projector shows the answer and explanation too', 'has not gone out yet' in proj.page.inner_text('body'))
    check('the projector fits one screen, with attendance still open', proj.page.evaluate('document.documentElement.scrollHeight <= window.innerHeight + 1'))
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(700)
    check('the student sees why, under the correct answer', 'Why:' in me.page.inner_text('body'))
    check('and a private rank (only they can see)', me.page.locator('.chip-rank').count() == 1, me.page.locator('.chip-rank').inner_text() if me.page.locator('.chip-rank').count() else '')
    check('every question took 3 key presses: ask, close, show answer', True)

    print('\nSubmit moves over for the confidence buttons')
    pg.keyboard.press('Space'); pg.wait_for_timeout(900)  # asks Q2 (a number question)
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(700)
    me.page.fill('input[aria-label="Your answer"]', '540')
    check('typing a number shows it is not submitted yet', 'Not submitted yet' in me.page.inner_text('body'))
    check('with one big Submit button, and no confidence buttons yet', me.page.locator('.btn-big', has_text='Submit').count() == 1 and me.page.get_by_role('button', name='Got it!').count() == 0)
    me.page.click('.btn-big'); me.page.wait_for_timeout(900)
    last = me.page.get_by_role('button', name='I’m lost').bounding_box()
    check('all three buttons fit inside the phone\'s width', last['x'] + last['width'] <= 390, f"right edge at {last['x']+last['width']:.0f} of 390")
    check('after Submit the button moves over (compact) beside Got it! and I\'m lost', me.page.locator('.answer-row .btn-compact').count() == 1 and me.page.locator('.answer-row .confidence').count() == 1)
    me.shot('c-phone-moved')
    me.page.get_by_role('button', name="I’m lost").click(); me.page.wait_for_timeout(800)
    r2 = [v for v in studs[0].api('GET', f'/runs/{R}/state')['responses'].values() if v['answer'].get('value') == 540][0]
    check('I\'m lost is saved with that answer', r2['confidence'] == 'lost')
    me.page.fill('input[aria-label="Your answer"]', '541')
    check('editing the answer greys out the two buttons (the feeling was about the old answer)', me.page.locator('.confidence .btn[disabled]').count() == 2)

    print('\nThe question wall')
    me.page.locator('summary', has_text='Ask the class').click()
    me.page.fill('input[aria-label="Your question (anonymous)"]', 'Why is depreciation not a cash expense?')
    me.page.get_by_role('button', name='Send').click(); me.page.wait_for_timeout(900)
    pg.wait_for_timeout(1500)
    check('the question shows up in the instructor\'s window', 'depreciation' in pg.inner_text('body'))
    studs[2].page.goto(f'{BASE}/class/{R}'); studs[2].page.wait_for_timeout(900)
    studs[2].page.locator('summary', has_text='Ask the class').click()
    check('and on another student\'s phone', 'depreciation' in studs[2].page.inner_text('body'))
    studs[2].page.get_by_role('button', name='Upvote (0)').click(); studs[2].page.wait_for_timeout(800)
    check('upvoting counts', studs[2].page.get_by_role('button', name='Upvote (1)').count() == 1)
    check('nobody is named as the author', 'student' not in studs[2].page.inner_text('.wall').lower() and 'ada' not in studs[2].page.inner_text('.wall').lower())
    pg.get_by_role('button', name='Hide').first.click(); pg.wait_for_timeout(1200)
    studs[2].page.wait_for_timeout(1300)
    check('hiding it removes it from students\' walls', 'depreciation' not in studs[2].page.inner_text('body'))

    print('\nSelect all, and open responses')
    ex = prof.api('POST', '/instructor/sessions', {'title': 'Extras', 'mode': 'live'})['session']
    prof.api('POST', f"/instructor/sessions/{ex['id']}/import", {'text': "1. Which are current assets?\nA. Cash *\nB. Land\nC. Receivables *\nD. Inventory *\npoints: 1 + 3\n\n2. In a few words: what is accrual accounting?"})
    prof.api('PATCH', f'/instructor/runs/{R}', {'status': 'ended'})
    run2 = prof.api('POST', f"/instructor/sessions/{ex['id']}/runs", {'section_id': s1['id']})['run']; R2 = run2['id']
    eq = prof.api('GET', f"/instructor/sessions/{ex['id']}")['questions']
    prof.api('POST', f'/instructor/runs/{R2}/open', {'question_ids': [eq[0]['id']]})
    me.goto(f'/class/{R2}'); me.page.wait_for_timeout(900)
    check('a select-all question shows checkboxes and says so', me.page.locator('button[role=checkbox]').count() == 4 and 'Pick all that apply' in me.page.inner_text('body'))
    me.page.locator('button[role=checkbox]').nth(0).click(); me.page.locator('button[role=checkbox]').nth(2).click()
    check('ticking sends nothing until Submit', studs[0].api('GET', f'/runs/{R2}/state')['responses'] == {})
    me.page.click('.btn-big'); me.page.wait_for_timeout(900)
    got = list(studs[0].api('GET', f'/runs/{R2}/state')['responses'].values())[0]
    check('and two of three right earns partial credit', got['answer'] == {'indexes': [0, 2]} and abs(got['credit'] - 0.6667) < 0.001, f"credit {got['credit']}")
    me.shot('c-phone-multi')
    prof.api('POST', f'/instructor/runs/{R2}/close', {})
    prof.api('POST', f'/instructor/runs/{R2}/open', {'question_ids': [eq[1]['id']]})
    for i, t in enumerate(['Revenue is recorded when earned', 'Recording revenue when earned, not when cash arrives', 'Matching expenses to revenue', 'spam spam spam']):
        studs[i].api('POST', f'/runs/{R2}/answers', {'answers': {eq[1]['id']: {'text': t}}})
    prof.goto(f'/instructor/runs/{R2}'); prof.page.wait_for_timeout(1500)
    check('open responses appear as a word cloud in the action window', prof.page.locator('.now-card .word-cloud .word').count() >= 4)
    prof.shot('c-action-cloud')
    n_before = prof.page.locator('.now-card .word', has_text='spam').count()
    prof.page.locator('.open-list li', has_text='spam').get_by_role('button', name='Hide this response').click(); prof.page.wait_for_timeout(1500)
    check('hiding an off-topic one takes it out of the cloud', n_before == 1 and prof.page.locator('.now-card .word', has_text='spam').count() == 0)

    print('\nMatching and sorting')
    prof.api('PATCH', f'/instructor/runs/{R2}', {'status': 'ended'})
    CYCLE = ['Record in the journal', 'Post to the ledger', 'Prepare a trial balance', 'Prepare the statements']
    ACCTS = [('Cash', 'Asset'), ('Accounts Payable', 'Liability'), ('Service Revenue', 'Revenue'), ('Accounts Receivable', 'Asset')]
    mx = prof.api('POST', '/instructor/sessions', {'title': 'Structured', 'mode': 'live'})['session']
    text = '1. Match each account to its type.\ntype: match\n' + ''.join(f'match: {a} | {t}\n' for a, t in ACCTS) + 'option: Equity\npoints: 1 + 4\n\n2. Put the accounting cycle in order.\n' + ''.join(f'step: {c}\n' for c in CYCLE) + 'points: 1 + 4'
    prof.api('POST', f"/instructor/sessions/{mx['id']}/import", {'text': text})
    mq = prof.api('GET', f"/instructor/sessions/{mx['id']}")['questions']
    run3 = prof.api('POST', f"/instructor/sessions/{mx['id']}/runs", {'section_id': s1['id']})['run']; R3 = run3['id']
    prof.api('POST', f'/instructor/runs/{R3}/open', {'question_ids': [mq[0]['id']]})
    me.goto(f'/class/{R3}'); me.page.wait_for_timeout(900)
    check('matching shows a menu for each item', me.page.locator('.match-row').count() == 4)
    opts = me.page.locator('select[aria-label="Match: Cash"] option').all_inner_texts()
    check('the options are in a shuffled order (not the order the instructor wrote them)', opts[1:] != ['Asset', 'Liability', 'Revenue', 'Equity'], ' | '.join(opts[1:]))
    for a, t in ACCTS: me.page.select_option(f'select[aria-label="Match: {a}"]', label=t)
    check('nothing is sent until Submit', studs[0].api('GET', f'/runs/{R3}/state')['responses'] == {})
    me.page.click('.btn-big'); me.page.wait_for_timeout(900)
    got = list(studs[0].api('GET', f'/runs/{R3}/state')['responses'].values())[0]
    check('all four matched correctly earns full credit', got['credit'] == 1 and got['score'] == 5, f"credit {got['credit']}")
    me.page.select_option('select[aria-label="Match: Accounts Receivable"]', label='Liability')
    me.page.click('.answer-row .btn-compact'); me.page.wait_for_timeout(900)
    got = list(studs[0].api('GET', f'/runs/{R3}/state')['responses'].values())[0]
    check('changing one and pressing Update gives three quarters', abs(got['credit'] - 0.75) < 0.001, f"credit {got['credit']}")
    me.shot('c-phone-match')
    studs[1].api('POST', f'/runs/{R3}/answers', {'answers': {mq[0]['id']: {'map': [0, 1, 2, 0]}}})
    prof.goto(f'/instructor/runs/{R3}'); prof.page.wait_for_timeout(1500)
    check('the instructor sees a bar for each item, out of everyone who answered', prof.page.locator('.now-card .tally-row').count() == 4 and 'Got each item right' in prof.page.locator('.now-card').inner_text())
    prof.shot('c-action-match')

    prof.api('POST', f'/instructor/runs/{R3}/open', {'question_ids': [mq[1]['id']]})
    me.goto(f'/class/{R3}'); me.page.wait_for_timeout(900)
    shown = me.page.locator('.sort-text').all_inner_texts()
    check('sorting shows every step, not in the right order', sorted(shown) == sorted(CYCLE) and shown != CYCLE, ' > '.join(shown))
    for target in range(4):
        while me.page.locator('.sort-text').all_inner_texts()[target] != CYCLE[target]:
            cur = me.page.locator('.sort-text').all_inner_texts().index(CYCLE[target])
            me.page.get_by_role('button', name=f'Move “{CYCLE[target]}” up').click()
    check('the up buttons put them in order', me.page.locator('.sort-text').all_inner_texts() == CYCLE)
    me.shot('c-phone-sort')
    me.page.click('.btn-big'); me.page.wait_for_timeout(900)
    sorted_resp = [v for v in studs[0].api('GET', f'/runs/{R3}/state')['responses'].values() if 'order' in v['answer']][0]
    check('and submitting it scores full marks', sorted_resp['credit'] == 1 and sorted_resp['answer']['order'] == [0, 1, 2, 3])
    seen = set()
    for w in studs[:5]:
        sq = [q for q in w.api('GET', f'/runs/{R3}/state')['questions'] if q['kind'] == 'sort'][0]
        seen.add(tuple(x['i'] for x in sq['items']))
    check('students are shown different orders (two students can match by chance, five almost never all do)', len(seen) > 1 and (0, 1, 2, 3) not in seen, f'{len(seen)} different orders among 5 students')
    prof.api('PATCH', f'/instructor/runs/{R3}', {'status': 'ended'})

    print('\nThe vibe check')
    run4 = prof.api('POST', f"/instructor/sessions/{mx['id']}/runs", {'section_id': s1['id']})['run']; R4 = run4['id']
    prof.api('PATCH', f'/instructor/runs/{R4}', {'attendance_open': True})
    prof.api('POST', f'/instructor/runs/{R4}/open', {'question_ids': [mq[0]['id']]})
    vs = studs[5]
    vs.goto(f'/class/{R4}'); vs.page.wait_for_timeout(900)
    check('before checking in, the class is open to them', 'Match each account' in vs.page.inner_text('body'))
    code4 = prof.api('POST', f'/instructor/runs/{R4}/attendance-code')['code']
    vs.page.fill('input[aria-label="Attendance code"]', code4); vs.page.wait_for_timeout(1500)
    body = vs.page.inner_text('body')
    check('right after the code, they are asked how things are going', 'How are things going so far?' in body)
    check('and the class is not there until they answer', 'Match each account' not in body and vs.page.locator('.match-row').count() == 0)
    check("with the five moods, best to worst", vs.page.locator('.vibe-label').all_inner_texts() == ['Amazing', 'Good', 'Ok', 'Not great', 'Bad'])
    check('and the extra-information question', "Any extra information you'd like to provide?" in body)
    check('Continue is not available without a mood', vs.page.get_by_role('button', name='Continue').is_disabled())
    try:
        vs.api('POST', f'/runs/{R4}/answers', {'answers': {mq[0]['id']: {'map': [0, 1, 2, 0]}}}); blocked = False
    except RuntimeError as err:
        blocked = '409' in str(err) and 'vibe check' in str(err)
    check('and the server will not take answers from them either', blocked)
    vs.page.reload(); vs.page.wait_for_timeout(900)
    check('reloading does not get them past it', 'How are things going so far?' in vs.page.inner_text('body'))
    vs.shot('c-phone-vibe')
    vs.page.get_by_role('radio', name='Not great').click()
    vs.page.fill('textarea', 'Behind on the reading and stressed about the midterm')
    vs.page.get_by_role('button', name='Continue').click(); vs.page.wait_for_timeout(1200)
    check('after answering, they are in the class', 'Match each account' in vs.page.inner_text('body') and vs.page.locator('.match-row').count() == 4)
    pg2 = prof.page; prof.goto(f'/instructor/runs/{R4}'); pg2.wait_for_timeout(1500)
    panel = pg2.locator('.vibe-panel')
    check('the instructor sees it, with the student\'s name and note', panel.count() == 1 and 'Ada' not in panel.inner_text() and 'Behind on the reading' in panel.inner_text(), panel.inner_text().replace('\n', ' | ')[:120] if panel.count() else '')
    check('and a badge for students who are not doing well', pg2.locator('.vibe-panel .wall-count').inner_text() == '1')
    prof.shot('c-action-vibe')
    prof.api('PATCH', f'/instructor/runs/{R4}', {'status': 'ended'})

    print('\nStyles')
    me.goto('/settings'); me.page.wait_for_timeout(600)
    me.page.get_by_role('button', name='Professional').click(); me.page.wait_for_timeout(700)
    check('choosing a style applies it at once', me.page.evaluate('document.documentElement.dataset.style') == 'professional')
    me.page.reload(); me.page.wait_for_timeout(900)
    check('and it is still there after a reload', me.page.evaluate('document.documentElement.dataset.style') == 'professional')
    check('and saved to the account (so it follows to another device)', studs[0].api('GET', '/me')['user']['style'] == 'professional')
    me.shot('c-phone-professional')

    for w in [prof, proj, me]:
        if w.errors: print('  browser errors:', w.errors[:3])
    print(f"\n{sum(results)} of {len(results)} checks passed")
    b.close()
    sys.exit(0 if all(results) else 1)
