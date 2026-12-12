from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, s1 = W['prof'], W['students'], W['s1']; me = studs[0]
    ex = prof.api('POST', '/instructor/sessions', {'title': 'Timeout', 'mode': 'live'})['session']
    prof.api('POST', f"/instructor/sessions/{ex['id']}/import", {'text': "1. How much?\nanswer: 540\npoints: 1 + 2\n\n2. Which are current assets?\nA. Cash *\nB. Land\nC. Receivables *\nD. Inventory *\npoints: 1 + 3"})
    qs = prof.api('GET', f"/instructor/sessions/{ex['id']}")['questions']
    run = prof.api('POST', f"/instructor/sessions/{ex['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    results = []
    def check(name, ok, detail=''): results.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if detail else ''))
    # 1. a number typed but never submitted is sent when the timer runs out
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [qs[0]['id']], 'seconds': 8})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(800)
    me.page.fill('input[aria-label="Your answer"]', '540')
    check('typed, not submitted yet', 'Not submitted yet' in me.page.inner_text('body') and me.api('GET', f'/runs/{R}/state')['responses'] == {})
    me.page.wait_for_timeout(9500)
    r = list(me.api('GET', f'/runs/{R}/state')['responses'].values())
    check('when time ran out it was sent for them', len(r) == 1 and r[0]['answer'].get('value') == 540, str(r and r[0]['answer']))
    # 2. two of three right boxes ticked and submitted: partial credit once the answer is shown, in a Most recent section
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [qs[1]['id']]})
    me.goto(f'/class/{R}'); me.page.wait_for_timeout(800)
    me.page.locator('button[role=checkbox]').nth(0).click(); me.page.locator('button[role=checkbox]').nth(2).click()   # Cash and Receivables: two of the three right ones, nothing wrong
    me.page.click('.btn-big'); me.page.wait_for_timeout(900)
    prof.api('POST', f'/instructor/runs/{R}/close', {}); prof.api('PATCH', f'/instructor/runs/{R}/questions/{qs[1]["id"]}', {'reveal': True})
    prof.api('PATCH', f'/instructor/runs/{R}/questions/{qs[0]["id"]}', {'reveal': True})
    me.page.wait_for_timeout(1800)
    body = me.page.inner_text('body')
    check('a Most recent section appears', 'Most recent' in body)
    check('above Earlier questions', 'Most recent' in body and 'Earlier questions' in body and body.index('Most recent') < body.index('Earlier questions'))
    recent = me.page.locator('section[aria-label="Most recent"]').inner_text()
    check('it holds the newest answer, not the older one', 'current assets' in recent and 'How much' not in recent)
    check('the older one is listed under Earlier questions', 'How much' in body.split('Earlier questions')[1])
    check('partial credit is labelled as such', 'Partial credit' in recent and 'Not correct' not in recent, recent.replace('\n', ' | ')[:160])
    me.shot('x-recent')
    print(f"{sum(results)} of {len(results)} passed")
    b.close()
