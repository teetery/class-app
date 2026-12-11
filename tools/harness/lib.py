"""Helpers for driving the real app in a real browser. Run tools/harness/server.mjs first."""
import json, os
from playwright.sync_api import sync_playwright

BASE = os.environ.get('HARNESS', 'http://localhost:4010')
OUT = os.environ.get('SHOTS', '/tmp/shots')
os.makedirs(OUT, exist_ok=True)

PHONE = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
             user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1')
DESKTOP = dict(viewport={'width': 1440, 'height': 900})
PROJECTOR = dict(viewport={'width': 1920, 'height': 1080})


class Who:
    """One signed-in person: a browser context (cookies) plus an API helper."""

    def __init__(self, browser, email, **device):
        self.email = email
        self.ctx = browser.new_context(**device)
        self.page = self.ctx.new_page()
        self.page.goto(f'{BASE}/__login?email={email}&next=/__blank')
        self.errors = []
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.on('console', lambda m: self.errors.append(m.text) if m.type == 'error' else None)

    def api(self, method, path, body=None):
        r = self.ctx.request.fetch(f'{BASE}/api{path}', method=method, data=json.dumps(body) if body is not None else None,
                                   headers={'content-type': 'application/json', 'origin': BASE})
        try:
            data = r.json()
        except Exception:
            data = r.text()
        if r.status >= 400:
            raise RuntimeError(f'{method} {path} -> {r.status}: {data}')
        return data

    def goto(self, path, wait=900):
        self.page.goto(BASE + path)
        self.page.wait_for_load_state('networkidle')
        self.page.wait_for_timeout(wait)

    def shot(self, name, full=False):
        self.page.wait_for_timeout(250)
        p = f'{OUT}/{name}.png'
        self.page.screenshot(path=p, full_page=full)
        return p
