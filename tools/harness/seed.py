"""Fills the harness with a realistic class: sections, students, and a session with every kind of question."""
import json, os, subprocess
from lib import Who, PHONE, DESKTOP, PROJECTOR

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
_JS = "import fs from 'node:fs';const m=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(process.argv[1],'utf8')).toString('base64'));console.log(JSON.stringify(m.TEMPLATES))"
TEMPLATES = {t['id']: t for t in json.loads(subprocess.check_output(['node', '--input-type=module', '-e', _JS, os.path.join(ROOT, 'lib/simTemplates.js')]))}

PLAIN = """1. Which account is debited when wages are accrued?
A. Cash
B. Wages Expense *
C. Wages Payable
D. Accounts Payable
points: 1 + 2
time: 60
explain: Accruing wages is an expense, so Wages Expense is debited. The credit goes to Wages Payable because the cash has not gone out yet.

2. How much wage expense should be accrued for 3 unpaid days at $180 per day?
answer: 540
points: 1 + 2

3. Name the account for amounts customers owe us.
answer: Accounts Receivable | A/R

4. How confident are you about adjusting entries?
A. Very
B. Mostly
C. Not yet"""

NAMES = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson', 'Dennis Ritchie', 'Margaret Hamilton', 'Linus Torvalds', 'Radia Perlman']


def seed(browser):
    prof = Who(browser, 'prof@pitt.edu', **DESKTOP)
    s1 = prof.api('POST', '/instructor/sections', {'name': 'ACCT 0301 · Section 1 (MWF 9:00)'})['section']
    s2 = prof.api('POST', '/instructor/sections', {'name': 'ACCT 0301 · Section 2 (MWF 10:00)'})['section']
    students = []
    for i, name in enumerate(NAMES):
        w = Who(browser, f'student{i+1}@pitt.edu', **PHONE)
        w.api('PATCH', '/me', {'full_name': name, 'section_ids': [s1['id']] if i < 6 else [s2['id']]})
        students.append(w)
    sess = prof.api('POST', '/instructor/sessions', {'title': 'Week 5: Accruals and adjusting entries', 'mode': 'live'})['session']
    prof.api('POST', f"/instructor/sessions/{sess['id']}/import", {'text': PLAIN})
    for t in ('journal', 'statement', 'taccount'):
        prof.api('POST', f"/instructor/sessions/{sess['id']}/import", {'text': TEMPLATES[t]['text']})
    quiz = prof.api('POST', '/instructor/sessions', {'title': 'Quiz 2: Cash and receivables', 'mode': 'quiz'})['session']
    prof.api('POST', f"/instructor/sessions/{quiz['id']}/import", {'text': PLAIN})
    qs = prof.api('GET', f"/instructor/sessions/{sess['id']}")['questions']
    return dict(prof=prof, students=students, s1=s1, s2=s2, sess=sess, quiz=quiz, qs=qs)
