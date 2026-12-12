from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b); me = W['students'][0]
    me.goto('/settings'); me.page.wait_for_timeout(500)
    for st in ['professional', 'friendly']:
        me.page.evaluate(f"document.documentElement.dataset.style='{st}'"); me.page.wait_for_timeout(250)
        me.page.locator('.style-grid').screenshot(path=f'{OUT}/st2-{st}.png')
    b.close()
