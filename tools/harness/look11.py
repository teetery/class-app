import json
from playwright.sync_api import sync_playwright
from lib import *
from seed import seed
def ok(route, data): route.fulfill(status=200, content_type='application/json', body=json.dumps(data))
with sync_playwright() as p:
    b = p.chromium.launch(); W = seed(b); prof = W['prof']; pg = prof.page
    paired = {'course': {'id': '101', 'name': 'ACCT 0301 Fall 2026'}, 'section': {'id': '1001', 'name': 'MWF 9:00'},
              'attendance': {'id': None, 'name': 'Attendance', 'per_class': 1}, 'participation': {'id': None, 'name': 'Participation', 'scale': None},
              'auto_sync': True, 'last_sync': {'ok': True, 'at': '2026-12-11T15:02:00Z', 'trigger': 'class ended'}, 'students': 28, 'linked': 26}
    state = {'connection': {'configured': True, 'host': 'canvas.pitt.edu', 'user': 'Pat Prof'},
             'sections': [{'id': 'a', 'name': 'ACCT 0301 · Section 1 (MWF 9:00)', 'canvas': paired}, {'id': 'b', 'name': 'ACCT 0301 · Section 2 (MWF 10:00)', 'canvas': None}]}
    pg.route('**/api/instructor/canvas', lambda r: ok(r, state))
    pg.route('**/api/instructor/canvas/courses', lambda r: ok(r, {'courses': [{'id': '101', 'name': 'ACCT 0301 Fall 2026', 'published': True, 'term': {'name': 'Fall 2026'}}, {'id': '103', 'name': 'ACCT 0302 Spring 2027', 'published': False, 'term': {'name': 'Spring 2027'}}]}))
    pg.route('**/api/instructor/canvas/courses/*/sections', lambda r: ok(r, {'sections': [{'id': '1001', 'name': 'MWF 9:00', 'students': 28}, {'id': '1002', 'name': 'MWF 10:00', 'students': 31}]}))
    pg.route('**/api/instructor/canvas/courses/*/assignments', lambda r: ok(r, {'assignments': [{'id': '5000', 'name': 'Participation', 'points': 100}, {'id': '5001', 'name': 'Homework 1', 'points': 20}]}))
    pg.route('**/api/instructor/sections/*/students', lambda r: ok(r, {'students': [{'id': 'u1', 'name': 'Ann Alpha', 'email': 'cv1@pitt.edu', 'canvas': True, 'signed_in': True}, {'id': 'u2', 'name': 'Bo Beta', 'email': 'bbeta@pitt.edu', 'canvas': True, 'signed_in': False}, {'id': 'u3', 'name': 'Max Manual', 'email': 'manual@pitt.edu', 'canvas': False, 'signed_in': False}]}))
    pg.route('**/api/instructor/sections/*/canvas/sync', lambda r: ok(r, {'kind': 'sync', 'ok': True, 'dry_run': True, 'attendance': {'assignment': 'Attendance', 'created': True, 'points_possible': 6, 'classes': 6, 'students': 26}, 'participation': {'assignment': 'Participation', 'created': False, 'points_possible': 100, 'students': 26}, 'notes': ['2 students aren’t linked to Canvas (added by hand, or not on its roster), so their scores were not sent.']}))
    prof.goto('/instructor/settings'); pg.wait_for_timeout(1500)
    pg.locator('.canvas-section summary').nth(0).click(); pg.wait_for_timeout(900)
    pg.get_by_role('button', name='Preview what would be sent').click(); pg.wait_for_timeout(800)
    pg.locator('.canvas-students summary').first.click(); pg.wait_for_timeout(500)
    pg.locator('.canvas').screenshot(path=f'{OUT}/cv-paired.png')
    pg.locator('.canvas-section summary').nth(0).click(); pg.locator('.canvas-section summary').nth(1).click(); pg.wait_for_timeout(700)
    pg.locator('select').filter(has_text='Choose a course').select_option('101'); pg.wait_for_timeout(500)
    pg.locator('.canvas').screenshot(path=f'{OUT}/cv-pair.png')
    b.close()
