from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch()
    W = seed(b); prof, sess = W['prof'], W['sess']
    prof.goto('/instructor'); prof.shot('i01-sessions')
    prof.goto(f"/instructor/{sess['id']}")
    prof.page.get_by_role('tab', name='Edit as text').click(); prof.page.wait_for_timeout(900); prof.shot('i07-edit-text')
    prof.page.get_by_role('button', name='Add an accounting problem').click() if prof.page.get_by_role('button', name='Add an accounting problem').count() else None
    b.close()
