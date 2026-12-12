from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b)
    prof, studs, sess, qs, s1 = W['prof'], W['students'], W['sess'], W['qs'], W['s1']; mc = qs[0]
    results = []
    def check(name, ok, detail=''): results.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if detail else ''))
    run = prof.api('POST', f"/instructor/sessions/{sess['id']}/runs", {'section_id': s1['id']})['run']; R = run['id']
    prof.goto(f'/instructor/runs/{R}'); prof.page.wait_for_timeout(1000)
    check('no code is shown while attendance is closed', prof.page.locator('.att-code').count() == 0)
    with prof.page.context.expect_page() as pop:
        prof.page.locator('.attendance-row').get_by_role('button', name='Open').click()
    proj = pop.value; proj.wait_for_load_state(); proj.set_viewport_size({'width': 1600, 'height': 900})
    check('the projector view opened by itself', f'/present/{R}' in proj.url, proj.url)
    prof.page.wait_for_timeout(3500); proj.wait_for_timeout(1500)
    ctl = prof.page.locator('.att-code-digits').inner_text().replace(' ', '')
    on_screen = proj.locator('.big-code').inner_text().replace(' ', '')
    check('the control panel shows the code', len(ctl) == 6 and ctl.isdigit(), ctl)
    check('and it is the code the projector is showing', ctl == on_screen, f'{ctl} vs {on_screen}')
    btn = prof.page.locator('.attendance-row .btn-small'); box_code = prof.page.locator('.att-code').bounding_box(); box_btn = btn.bounding_box()
    check('the code sits to the left of the Close button', box_code['x'] + box_code['width'] <= box_btn['x'] + 2 and btn.inner_text().strip() == 'Close')
    prof.shot('u-ctl-attendance')
    # rotates: the same code stays in step with the projector
    proj.wait_for_timeout(22000); prof.page.wait_for_timeout(2500)
    ctl2 = prof.page.locator('.att-code-digits').inner_text().replace(' ', ''); on2 = proj.locator('.big-code').inner_text().replace(' ', '')
    check('after it rotates they still agree', ctl2 == on2 and ctl2 != ctl, f'{ctl} -> {ctl2}')
    # closing attendance, then a question on the projector
    prof.page.locator('.attendance-row').get_by_role('button', name='Close').click(); prof.page.wait_for_timeout(1200)
    check('closing removes the code', prof.page.locator('.att-code').count() == 0)
    prof.api('POST', f'/instructor/runs/{R}/open', {'question_ids': [mc['id']]})
    for i, idx in [(0, 1), (1, 1), (2, 1), (3, 0), (4, 2)]: studs[i].api('POST', f'/runs/{R}/answers', {'answers': {mc['id']: {'index': idx}}})
    proj.goto(BASE + f'/present/{R}'); proj.wait_for_timeout(1800)
    body = proj.inner_text('body')
    check('the projector question has the title, counts and QR code', 'Week 5' in body and proj.locator('.control-qr svg').count() == 1 and proj.locator('.control-stat').count() == 2)
    check('before results are chosen, a big count of answers in', proj.locator('.stage-waiting-number').inner_text() == '5')
    proj.screenshot(path=f'{OUT}/u-proj-open.png')
    prof.api('POST', f'/instructor/runs/{R}/close', {}); prof.api('PATCH', f'/instructor/runs/{R}/questions/{mc["id"]}', {'reveal': True, 'show_results': True})
    proj.wait_for_timeout(2200)
    check('after the answer is shown, standing bars with the right one highlighted', proj.locator('.vbar-correct').count() == 1 and proj.locator('.vbars').count() == 1)
    check('and no Got it / I\'m lost tally for the room', 'How sure' not in proj.inner_text('body'))
    check('it fits one screen', proj.evaluate('document.documentElement.scrollHeight <= window.innerHeight + 2'), proj.evaluate('[document.documentElement.scrollHeight, window.innerHeight]').__str__())
    proj.screenshot(path=f'{OUT}/u-proj-reveal.png')
    print(f"{sum(results)} of {len(results)} passed"); b.close()
