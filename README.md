# Pitt Accounting Class

In-class questions and attendance for accounting lectures. Students join on a phone or laptop, answer the question you open, and check in with a code that changes every 30 seconds. You run it from a control panel and show a projector view with live results.

It runs on your own server as a single container that keeps all its data in one SQLite file. There is no separate database server. You reach it through a Cloudflare Tunnel you already run.

## What it does

- **Sections, not codes.** Students pick their section once (in Settings). When you start a class for that section, it appears on their phones by itself.
- **Live questions or a quiz.** Live mode asks one question at a time. Quiz mode shows every question at once under one timer.
- **A timer on every question.** 60 seconds by default (you choose the default), changeable per question, with "no timer" and "add 30 seconds" when you need them. Late answers are refused by the server, not just hidden on screen.
- **Two kinds of points.** Points for answering (participation) and points for answering correctly. A question worth 1 + 1 gives an incorrect student 1 of 2. Defaults are 1 + 1 and you can change them.
- **A projector that doesn't give the answer away.** While a question is open it shows a countdown and "37 / 120 answered", nothing else. You choose when to show the results chart and when to show the correct answer.
- **Accounting problems with their own numbers for every student.** Journal entries, sets of adjusting entries, T-accounts, and fill-in-the-cell financial statements. Each student gets different figures (the same ones every time they look), the server grades each answer against that student's own key, and students earn partial credit line by line.
- **Multi-step scenarios.** One story and one set of numbers shared by several questions, released a stage at a time.
- **Paste a list of questions** and they're created for you, and **edit every question as one block of text** (reorder, reword, add, delete).
- **Run the same session again** for another section. Each class keeps its own answers, attendance, and open/closed state, so earlier scores are never disturbed, and the gradebook combines all of them.
- **Attendance** with a rotating 6-digit code and a QR code. A new code appears every 20 seconds and each one works for about 30 in total, so a code texted to a friend goes stale almost at once. You can make the window stricter or looser in Instructor settings.
- **Grades** for each session: attendance, points per question, total and percent, including students who were absent. One click copies the table for a spreadsheet or Canvas, or downloads a CSV.
- **Light and dark mode, and an accent color.** Everyone picks their own in Settings; it follows them to any device.
- **Installable on a phone.** Students can add it to their home screen and it opens like an app, with its own icon.
- **Student data is encrypted.** Names, emails, answers and grades are sealed in the database, and every backup is encrypted. You hold the key. See "Encryption of student data".
- **Your control panel is the action window.** The question, the results chart filling in live, the highlighted answer and its explanation once shown, and one big button for the next step. You don't need the projector.
- **Students say how sure they are.** After answering, "Got it!" or "I'm lost". Counts appear under your chart and in the gradebook (per student, per question, and in the export).
- **More ways to answer.** Select-all-that-apply questions (partial credit), open responses shown as a word cloud (you can hide an off-topic one), an anonymous question wall with upvotes, and a private "your rank" on each student's own phone.
- **Four looks to choose from** (bright and bold, clean and clear, professional, soft and friendly), each with its own bar charts, saved to the person's account.
- **Explanations.** Add a short "why" to any question; students see it on their phones, and it appears on the projector, once you show the answer.
- **A "My record" page for students.** Their attendance and points, class by class, with the same marked-up review they saw in class. It matches your gradebook exactly, and you choose what it shows.
- **Bad Wi-Fi doesn't lose answers.** If a phone's connection drops while someone submits, the answer is held on the phone, the screen says plainly that it is *not saved yet*, and it is retried automatically (and the moment the phone is back online). Even closing the page doesn't lose it.

## Sessions, classes, and sections

| Word | What it is |
| --- | --- |
| **Section** | A group of students, such as "Section 2 (Tue/Thu 11:00)". You create these once; students choose theirs. |
| **Session** | A set of questions you write once, for example "Week 5: Accruals". |
| **Class** | A session being presented to one section. It has its own answers and attendance. |

To teach the same session to another section, open the session and start a class for the next section. Both sections' scores appear together in the session's gradebook. If a section runs the same session twice, each student's best score on each question counts.

## Try it on your computer first (5 minutes)

You need Node 22.13 or newer.

```bash
npm install
cp .env.example .env.local      # put your own Pitt email in INSTRUCTOR_EMAILS
npm run dev
```

Open http://localhost:3000 and sign in. With no email server configured, the sign-in code is printed in the terminal where `npm run dev` is running. Your data goes in a `data/` folder next to the project.

## Put it on your server (Portainer and Cloudflare Tunnel)

### 1. Set up outgoing email

Sign-in codes are sent by email, so the app needs an SMTP account. Use a sending service (Resend, Postmark, Amazon SES, Mailgun, or similar) rather than sending directly from your own server, because mail from a home or office address is often rejected or lands in spam.

Verify `pittaccounting.com` with the service (they give you DNS records to add in Cloudflare, usually SPF and DKIM), then create SMTP credentials. **Send a test to a real `@pitt.edu` address early**, since university mail systems can be strict with new senders.

### 2. Create the data folder

The database and its daily backups are stored in `/opt/docker/class` on the server. Create it before the first start and give it to the app's user (uid 1000), because Docker would otherwise create it owned by root and the app couldn't write to it:

```bash
sudo mkdir -p /opt/docker/class
sudo chown 1000:1000 /opt/docker/class
```

Keep it on a local disk, not a network share (SQLite needs a normal filesystem).

### 3. Point your existing tunnel at the app

This stack doesn't include a tunnel. Your existing `cloudflared` runs on the host network, so the app publishes one port on the server's loopback address (`127.0.0.1`) and the tunnel connects to it there. Nothing else on your network can reach that port.

In Cloudflare, open that tunnel's **Public Hostname** tab and add one entry:

| Hostname | Service |
| --- | --- |
| `class.pittaccounting.com` | HTTP, `localhost:3000` |

If something else on the server already uses port 3000, set `APP_PORT` in step 4 to a free port and use the same port here.

### 4. Deploy the stack in Portainer

1. Push this project to a Git repository (a private GitHub repo is fine).
2. In Portainer: **Stacks > Add stack > Repository.** Enter the repository URL and branch, and use the compose path `docker-compose.yml` (add credentials if the repo is private).
3. Add the environment variables from `stack.env.example`:

   | Variable | What to put |
   | --- | --- |
   | `APP_SECRET` | A long random string: `openssl rand -base64 48` |
   | `DB_ENCRYPTION_KEY` | The key that encrypts student data: `openssl rand -hex 32`. **Save a copy in your password manager before you do anything else.** See "Encryption of student data" below. |
   | `APP_ORIGIN` | `https://class.pittaccounting.com` |
   | `INSTRUCTOR_EMAILS` | Your `@pitt.edu` address (comma-separate TAs) |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | From your email service |
   | `CANVAS_BASE_URL`, `CANVAS_API_TOKEN` | Optional. To connect to Canvas LMS (see "Canvas LMS" below): the address you open Canvas at, and an access token from an instructor |
   | `MAIL_FROM` | `no-reply@pittaccounting.com` |
   | `APP_PORT` | `3000`, unless that port is taken |
   | `DATA_PATH` | `/opt/docker/class` (already the default) |

4. **Deploy the stack.** The first build takes a few minutes and needs internet access (it downloads fonts).

Open https://class.pittaccounting.com and sign in with the address you listed. People listed in `INSTRUCTOR_EMAILS` get the instructor screens automatically; there is nothing else to configure.

If the stack fails to start with a "port is already allocated" error, choose a different `APP_PORT` and update the tunnel entry to match.

**Run only one copy of the app container.** Live updates are kept in the app's memory, so a second copy would not hear about changes made on the first.

### 5. Cloudflare settings that can break class

- **Don't put Cloudflare Access (a login prompt) in front of this hostname**, because phones can't answer it. If your existing tunnel has an Access policy or a wildcard rule, make sure this hostname is excluded.
- **Check Bot Fight Mode** (Security > Bots) with a phone on cellular data. If the app misbehaves, turn it off for this site.
- **No per-IP rate-limiting rules at Cloudflare.** A whole classroom may share one or two public addresses on campus Wi-Fi.
- Live updates use Server-Sent Events, which pass through the tunnel with no extra setting.

## First-time setup in the app

1. Sign in with the address you listed in `INSTRUCTOR_EMAILS`.
2. Open **Sessions > Defaults and sections** and add your sections (one per class meeting time). Set your default time per question and default points if you want something other than 60 seconds and 1 + 1.
3. Tell students to sign in, enter their name, and choose their section. That's all they ever do to join.

## Running a class

**Getting started.** On the **Sessions** page, choose the section you're teaching once (it's remembered), then press **Start class** next to a session. That's one click. Any class that's running now appears in a green banner at the top of the page, with buttons for its control panel and projector view.

1. **New session** (the **+ New session** button): give it a name and choose **Live questions** or **Quiz**. An empty session opens straight onto a box for writing or pasting questions (see below).
2. Press **Open projector view** on the control panel, drag that window to the projector, and press **F** (or **Full screen**). Keep the control panel on your laptop.
3. **Live questions:** the **Now** card at the top of the control panel always shows what's happening (which question, the countdown, how many have answered, and what the projector is showing) and has **one big button for the next step**: *Ask question 1 → Close question → Show results chart → Show answer → Ask question 2* and so on. **Press Space** (or the right arrow) on the control panel or the projector window to do the same thing, like advancing slides. Ending the class is never done by a key. The list of every question stays below it for jumping around, asking one again, or pinning one to the projector.
4. **Quiz:** press **Start the quiz** (the time defaults to each question's time added up; change it if you like). Everyone sees all questions and one timer. When it ends, use **Show on projector** to review one question at a time, and **Show every answer to students** when you're ready.
5. **Attendance:** press **Open attendance**. The projector shows a rotating code and a QR code. **When you ask a question, the question takes the big screen and the check-in code moves to the footer**, so it never hides your questions and latecomers can still check in. **Show the check-in code** brings the big code back. Students type the code and it submits itself on the sixth digit.
6. When you're done, **End class**. To teach the same session again, start another class. Your scores stay.

**What students see on their phones.** Multiple-choice questions are answered with **one tap**: it's sent immediately, and they can tap another choice until time runs out, so there's no Submit button to forget. Number, text, and accounting questions have a **Submit** button, and the screen says **"Not submitted yet"** in amber while they've typed something they haven't sent. The timer stays pinned to the top while they scroll a long problem.

## What's new in class

**Vibe check.** The moment a student's attendance code is accepted, they're asked *How are things going so far?* (😀 Amazing, 🙂 Good, 😐 Ok, 🙁 Not great, 😞 Bad) with an optional *Any extra information you'd like to provide?* box, and they can't join the class until they answer. It's enforced by the server, so reloading the page or sending answers some other way doesn't get around it. Students who never check in aren't held up, and you can switch the whole thing off in Instructor settings (for an exam day, say). **You see each answer with the student's name**, and the screen tells students that; the panel on your control panel shows the spread of moods, then each student with their note, with "Not great" and "Bad" first and highlighted. The gradebook adds a Vibe column (and "Vibe" and "Vibe note" in the export). The mood and note are encrypted like answers, so nothing about how a student is feeling is readable in the database file.

**Control panel.** Press **Space** (or →) to step through each question: *Ask → Close → Show answer → next question*. You watch the results build live in your own window, so there is no "show results" step; the chart-bars icon puts the chart on the projector if you use one. The row of icons under a question: **+30** adds time, the circular arrow asks it again, the chart icon shows the chart on the projector, and the QR icon brings the check-in code back to the big screen.

**"Got it!" and "I'm lost".** When a student sends an answer, their Submit button shrinks to one side and two buttons appear beside it. It's saved *with* that answer (encrypted like the answer), is cleared if they change the answer (the feeling was about the old one), and has no effect on points. You see the counts under the chart, and the gradebook has a "Got it" and a "Lost" total for each student, a feeling per question, and class counts in each question's header; the CSV/spreadsheet export adds the same columns.

**Select all that apply.** Mark several choices with `*` in the text format (or use `type: multi` for a poll that allows several). Students tick any number and press Submit. Scoring is right picks minus wrong picks, out of how many were right, so ticking everything earns nothing. Students are told it allows several, never which.

**Matching and sorting.** Write them in the text format (or use the *Matching* and *Sorting* example buttons):

```
1. Match each account to its type.
type: match
match: Cash | Asset
match: Accounts Payable | Liability
match: Accounts Receivable | Asset
option: Equity
points: 1 + 4

2. Put the accounting cycle in order.
step: Record transactions in the journal
step: Post to the ledger
step: Prepare a trial balance
```

For **matching**, each `match: item | option` line is a pair; an option can be used more than once, so it also sorts items into categories, and `option:` adds a wrong choice nobody matches. For **sorting**, write the steps in the *correct* order. Each student sees them shuffled in an order of their own. Neither the correct order nor the options' order is ever sent to a student's phone. Each item (or each place in the order) is worth the same, so a student who gets three of four right earns three quarters of the points. Your chart shows how many got each item right, as bars out of everyone who answered. After students have answered, the number of items and options is fixed (you can still reword them).

**Open responses.** A question with no answer line is an open response. You see every response (anonymously) and a word cloud; the eye icon hides an off-topic one from the cloud and the list. The student still counts as having answered and keeps their point.

**Question wall.** Students open "Ask the class", ask anonymously, and upvote. Nobody is shown who asked, not even you; the author's id is kept only to stop double votes and flooding (5 a minute, 20 a class). You can pin, mark answered, or hide any question. What students write is encrypted. Turn it off in Instructor settings.

**Private rank.** Each student sees "3rd of 28 · 12 pts" on their own phone only. It counts only questions whose answers you've shown (so it can't reveal who got what right early), waits until at least one right-or-wrong answer has been shown and three students have answered, and is never sent to anyone else. Turn it off in Instructor settings.

**Styles.** In Settings, each person picks a look, with a live sample of each: **Bright and bold** (big rounded cards, vivid answer colors, lime highlights; the only one that uses the accent color), **All around** (clean slides, one-color bars, simple rounded buttons, a white projector), **Hoot** (a game show: purple, big red/blue/gold/green answer tiles with a triangle, diamond, circle and square, buttons with a solid bottom edge, a purple projector) and **Trix** (survey-tool calm: cobalt, teal and violet, square corners, tidy rows with round markers, underlined tabs, a light projector). Each works in light and dark, and follows the person to another device. The looks are inspired by the kinds of tools people already know; none uses any product's name, logo or artwork.

**Icons.** Short labels with Font Awesome icons throughout. *Icons: Font Awesome Free by Fonticons, Inc., licensed CC BY 4.0 (https://fontawesome.com/license/free).* Only the 98 icons used are included, as path data in `lib/icons.js`; `node tools/build-icons.mjs` rebuilds it.

## Pasting and editing questions as text

On a session, the **Edit as text** tab shows every question as one block you can edit, and a box to paste a list of new ones. It checks as you type and reports problems by line number; nothing is saved until it's all valid.

```
1. Which account is debited when wages are accrued?
A. Cash
B. Wages Expense *
C. Wages Payable
points: 1 + 2
time: 90
explain: The wages are owed but not yet paid, so the credit is a liability.

2. How much wage expense should be accrued?
answer: 12,500 ± 1

3. Name the account for amounts customers owe us.
answer: Accounts Receivable | A/R

4. How confident are you?
A. Very
B. Not yet
```

- Start each question with a number. Mark the correct choice with `*`.
- `answer:` is for number and short-text questions. A number can take a tolerance (`± 1`); short text can list several accepted answers separated by `|`.
- A question with no `*` and no `answer:` has no right answer, so it earns only participation points.
- `explain: Wages are owed but unpaid, so the credit is Wages Payable.` is a note students see **after you show the answer** (up to 1000 characters). It appears with the answer on their phones, on the projector, and in their record, and never before. It goes with questions that have an answer to show.
- `points: 1 + 2` is 1 for answering plus 2 for being correct. A single number (`points: 3`) is the points for a correct answer.
- `time: 90` is seconds (`1:30` and `2m` also work); `time: none` means no timer. Leave points and time out to use your defaults.
- When you edit the block, the `id:` lines keep each block attached to its question. Delete a block to delete the question; leave the `id:` off to add a new one.
- If students have already answered a question, you can reword it and change its answer or points (everyone is re-scored), but you can't change its type or add or remove choices.

## Accounting problems

In the session's **Edit as text** tab, a row of buttons inserts a starting example you can change: a journal entry, a set of adjusting entries, T-accounts, a financial statement, a multi-step scenario, or an ordinary number question with random figures. Under the text, a **live preview** shows each problem exactly as a student will see it, with the answer key for those numbers. Press **Show another student** to try different numbers and make sure they all work.

**Every student gets their own numbers.** Variables are defined with `let`, and each student's values come from their own account, so they never change on reload and the server can re-create them exactly when grading.

```
1. On December 31, {company} owes its employees for {days} days of work at ${rate} per day. Record the adjusting entry.
let company = pick Hartwell Consulting, Brookside Design, Cedar Grove Landscaping
let rate = random 150..250 step 10
let days = random 2..4
type: journal
entry: Dec 31
Dr Wages Expense | rate * days
Cr Wages Payable | rate * days
```

- `random 150..250 step 10` picks a value in that range; `pick 3, 4, 5` picks from a list (numbers or words); `let pay = rate * days` is a formula. Formulas can use `+ - * / ^`, parentheses, `6%`, and `round`, `floor`, `ceil`, `abs`, `min`, `max`.
- Write `{rate}` in the question text to show a number, and `${rate}` for a dollar amount.
- `numbers: same` gives every student identical figures (for a problem you want everyone to share).
- An ordinary number question can use a formula as its answer (`answer: principal * rate% * months / 12 ± 0.5`), so everyone has a different right answer.

**The three kinds of problem**

| Type | What the student does | How you write it |
| --- | --- | --- |
| `journal` | Picks accounts and enters debits and credits, for one entry or several. | `entry:` then `Dr Account \| amount` and `Cr Account \| amount` lines. Alternative account names: `Wages Payable / Salaries Payable`. |
| `taccount` | Posts transactions to T-accounts and finds each ending balance. `ask: balance` shows the postings and asks only for balances. | `account: Cash \| begin Dr cash`, then the entries to post. |
| `statement` | Fills in the blank cells of a statement. | `row: Net income \| ? rev - wages \| double`. `?` marks a blank, `?~` accepts either sign, `>` indents, `single` and `double` draw the total lines, `columns: Debit, Credit` makes two columns. |

**Partial credit.** Each line of an entry, each posting and ending balance in a T-account, and each blank cell is worth the same. A student's points are the points for answering, plus the points for a correct answer multiplied by the fraction they got right. A wrong line that stands in for a missing one just isn't credited; adding lines the answer doesn't need costs credit, so listing every account doesn't pay. Amounts must match to the cent unless the problem says `tolerance: 1`.

**Scenarios.** `Scenario: Hartwell Consulting` followed by some background text and `let` lines starts a story that the questions below it share, so a three-stage problem (record the entry, post it, prepare the statement) stays consistent for each student. End it with `Scenario: none`. In a live class you release one stage at a time with **Ask now**; in a quiz the stages appear together.

**On the projector** there is one worked example, since every student's numbers differ. After the question closes you can show how many students got it all, some of it, or none of it, and then the example answer.

**After you show the answer**, each student sees their own work marked line by line next to the correct entry or cell values for *their* numbers.

**Changing a problem after students have answered.** You can change the numbers, wording, and answers, and everyone is re-scored using their own figures (and re-scored again if you change it back). You can't add or remove entries, T-accounts, or blank cells once there are answers, because the answers are tied to those positions.

**Your own accounts.** Students pick accounts from a standard chart. Add your own under **Instructor settings** (one per line, `Name | Type`), and any account used in an answer key is added automatically.

## Installing it on a phone

Students can open the site and use it in the browser, or add it to their home screen so it opens like an app, with no address to type. **Settings > Install on your phone** shows a one-tap button on Android and the steps on iPhone (Safari: Share, then Add to Home Screen). The icon is a T-account, the sketch accountants draw to track debits and credits, with a gold double rule under it, the mark for a final total.

The installed app needs the same internet connection as the website, and it never stores questions or answers, so it always shows the current question. To change the icon, edit the colors or shapes in `tools/make-icons.py` and run `python3 tools/make-icons.py` (it needs `pip install pillow`).

## What students see in "My record"

Students have a **My record** page showing their attendance and points across the semester, so they aren't left asking you or waiting for Canvas. It adds up to exactly what you see in the gradebook for them, including best-score-per-question when a session was run more than once.

**Nothing gives away an answer before you do.** A total score would reveal which questions someone got wrong ("7 of 9" means two were missed), so a question only counts toward a student's record once you've **shown its answer** (or if it has no right answer, like a poll). Until then it's held back, and the page says how many are not counted yet. When you show an answer, it appears in everyone's record. Tapping **Review my answers** on a class shows each released question as it appeared to that student, with *their* numbers for accounting problems, their answer, the correct one, and the line-by-line marking.

**"Absent" only means something if you took attendance.** A class where you never opened attendance shows "Attendance not taken", not "Absent", and doesn't count in anyone's attendance total. Classes where you did take it show Present or Absent, and the page lists the ones a student missed.

**You decide how much they see.** In **Instructor settings**, "What students see on their My record page" can be *Attendance and points* (the default), *Attendance only*, or *Nothing* (everything stays in Canvas). It applies immediately.

A student who switches sections keeps the history of classes they attended or answered in.

## When a student's connection drops

Lecture-hall Wi-Fi is not reliable, and the worst outcome is a student who believes their answer was saved when it wasn't. So:

- **The screen always says what happened to an answer:** "Saving…", "Saved at 10:02", or, if it couldn't be sent, a warning that it is *not saved yet*, why, and a **Try again now** button. A banner at the top says when the phone is offline and that answers are being held.
- **The phone keeps trying.** A failed answer is retried after 1, 2, 4, then 8 seconds and every 10 seconds after that, and immediately when the phone comes back online or the page becomes visible again. Closing or reloading the page doesn't lose it: unsent answers are kept in the phone's storage (for that student only, so a shared computer never sends one person's answer as another's) and sent when the page reopens.
- **Changing your mind is safe.** Only one request is out at a time, and if a student changes an answer while an older one is waiting, only the latest is sent. Every answer also carries a revision number, so even if an old request limps in late (a slow request that timed out on the phone but is still travelling), the server keeps the newer answer.
- **Quizzes** send all their answers in one request, and one refused answer doesn't stop the rest being saved. The summary shows how many aren't saved yet.
- **Check-in** retries a few times through a brief drop, within the life of the code.

**One deliberate limit.** If time runs out while a student is offline, their answer is *not* accepted when the connection returns; they are told "Time's up" instead. A phone can claim any timestamp it likes, so honoring "I answered before the deadline" would let someone go offline, wait for the answer to be discussed, and then submit. If a dropped connection cost a student an answer, you can add time with **Add 30 seconds** while the question is open, or reopen the question with **Ask again**.

**What to tell students:** keep the page open when you see "Not saved yet." Don't close it or switch to another app for long.

## In class, a few things worth knowing

**The instructor's window.** The session title is at the top left; students here, answers in, and a QR code for the class site are at the top right. Below, the **left two-thirds** is the question with its solution (the choices with the right ones picked out, or the worked answer for an accounting problem), and the **right third** is the responses as bars that stand up as answers arrive. The solution is yours alone until you press *Show answer*; then it turns green on every screen and the right bar glows while the others fade. Restarting a question ("ask again") starts its clock bar full again.

**Taking attendance.** Press **Open** next to attendance on the control panel: the projector view opens in its own window (if your browser asks, allow pop-ups for this site; it reuses the same window next time), and the current check-in code appears beside the **Close** button, with a thin bar counting down to the next one. It is the same code the projector is showing. The projector makes the new codes; if no projector window is open, the control panel makes them itself, so the code you see is always one students can use.

**The projector.** A question on the projector now looks like the control panel: the session title at the top left, how many students are here, how many answers are in, and a QR code for the class site at the top right, then the question on the left two-thirds and the responses on the right third. Until you show the chart, the right side is a big count of answers in; when you show it, standing bars appear and the right one lights up once you show the answer. The solution stays hidden until you show it, and the class's Got it / I'm lost counts are only on your screen.

**What students see while they wait.** Between questions, a **burn bar** at the top: a bar from 🌱 to 🔥 with a faint dot for each classmate and a bright dot for them, so they can see where they stand without any numbers (only they see it; turn it off with "Private rank" in settings). When you close a question that has a right answer, they see one of ten drumroll lines (*Drumroll please…*, *Checking the ledgers…*) until you show it. A row of emoji reactions (🤯 🤔 👍 🔥 👏 😵‍💫) floats up the projector, your window, and every student's waiting screen. **Ask the class** sits above **Earlier questions**, and the most recently shown answer is highlighted until the next question opens.

**Most recent, and partial credit.** While nothing is open, the newest answer that has been shown sits in its own **Most recent** section (highlighted) above **Earlier questions**; when the next question opens it moves down into the list. When a student got some of a question right (parts of an accounting problem, some of the right boxes in a select-all, some matches or places), the review says **Partial credit** with the percentage instead of "Not correct".

**When time runs out.** Anything a student has entered but not submitted (a typed number or text, ticked boxes, matches, a sort order, the answers across a quiz) is sent automatically, once about 1.5 seconds before the clock reaches zero and again at zero, so they keep whatever credit it earns. The server accepts answers for 1.5 seconds past zero to allow for a slow connection. A half-typed entry that isn't a valid answer yet (a number that can't be read) is not sent.

**Saving as they type, and locking in.** Accounting problems save themselves a moment after each change, so a half-finished journal entry or T-account is kept (and earns partial credit for the parts that are right) even if time runs out. Any question can be **locked in** before the timer ends: a deliberate two-tap, and after that the answer can't be changed (how sure they are still can).

**Game mode** (Instructor settings). Every question is worth 1000 points, split between taking part and getting it right with a slider (50/50 is 500 + 500). You can also re-set every question you've already written, which re-marks everyone's answers. Turning it off puts back the 1 + 1 defaults. Accounting problems give partial credit for each correct part either way.

## Canvas LMS: rosters, attendance, and participation

Connect the app to Canvas and it can bring each section's students over and keep two Canvas assignments up to date: **attendance** and **participation**.

**Set up.** In Canvas, go to *Account, Settings, New Access Token* (an instructor's token) and put two settings in the stack's environment, then redeploy: `CANVAS_BASE_URL` (the address you open Canvas at, for example `https://canvas.pitt.edu`) and `CANVAS_API_TOKEN`. The token stays on the server: it is never sent to a browser or shown in a message. Then open **Instructor settings, Canvas**, which shows whether the connection works and as whom.

**Pair a section.** Open a section there, choose the Canvas course (courses in a current or future term are listed, including ones not yet published) and the section within it, and press *Pair*.

**Students.** *Import the roster* makes an account for each student in the Canvas section (using their Canvas email if it's a school address, otherwise their Canvas username plus the school's domain, which it flags so you can check), puts them in the section, and links them to their Canvas user. They don't need to sign up or choose a section: they sign in with an emailed code, or with your day-one class code (an account nobody has signed into yet can be claimed with it). *Preview* shows what would happen first. Students who leave the Canvas section are told to you and left alone, never removed. You can also **add a student by hand** (email and optional name); they get an account and a place in the section but are not in Canvas, so their scores are not sent there.

**Scores.** Choose, for attendance and for participation, an existing assignment or leave it on "find or create automatically". If no assignment with that name exists in the course, one is created (a points assignment with no submission, published). At the **end of every class**, in the background, the app sends:
- **Attendance:** the assignment's points possible become *(classes where you took attendance) x (points per class)*, and each student's score is *(classes they attended) x (points per class)*.
- **Participation:** the points possible and each student's score come from the points earned on answers you've shown (the same numbers as the course gradebook). Or choose a fixed total ("out of 100") and everyone's score is scaled to it.

*Preview what would be sent* does everything except send or create anything. *Send scores now* sends right away (for example after you reveal more answers). Turn off "send scores automatically" to only send by hand. If Canvas is down or the token has expired, the class still ends normally, and the failure is shown in the Canvas settings. Nothing is ever deleted in Canvas. If you delete an assignment in Canvas, the next send makes a new one with the same name.

**What this was built from.** The Canvas REST API's documented endpoints (courses with terms, sections, course users with emails, assignments, and the bulk grade update with its progress job). Because the app can't be tested against your Canvas from where it was written, it is covered by tests against a faithful stand-in for Canvas, and the preview buttons exist so you can see exactly what will be sent before the first real send. A first run on a small or empty test section is a good idea.

## Writing a whole course as text (and having an AI help)

On the Sessions page, a group's **Import / export** button shows every session and question in the group as one block of text. Copy it into Claude or another AI assistant, ask for your changes, paste the result back, and press **Preview the changes**: you'll see exactly which sessions would be created, updated, or removed, and nothing changes until you press **Apply changes**. **Import a course** (top of the page) does the same for a brand-new course: paste the whole thing and it creates the group, its sections, and every session and question at once.

The format is plain text:

```
GROUP: Managerial Accounting
SECTIONS: ACCT 0301 Section 1; ACCT 0301 Section 2

=== SESSION: Week 5: Accruals ===
mode: live                 (live = one question at a time, quiz = all at once)
id: k7f3m2qa               (written on export so an edit updates the same session)

1. Which account is debited when wages are accrued?
A. Cash
B. Wages Expense *
points: 1 + 2
time: 90
```

Lines starting with `//` are notes and are ignored. Keep the `id:` lines when you edit an export (they keep changes attached to the right session or question); leave them out for something new. Sessions are matched by `id:`, or by title within the group. Missing sessions are left alone unless you tick "also remove sessions that aren't in the text" (and a session you've already run is never removed). Sections named in `SECTIONS:` that don't exist yet are created, and the preview tells you so. A mistake is reported with its line number and nothing is changed.

**The template.** *Copy the template* (in the Import / export window, and in the session editor as *Copy the template (every question type)*) gives you a ready-made example with notes covering **every question type**: multiple choice, select-all, number (with tolerance), short text (with accepted answers), open response, matching, sorting, journal entries, T-accounts, financial statements, formula answers, and a quiz built on a shared scenario, plus **points** (`1 + 2`, `3`, `1 + 0`) and **time** (`90`, `2 min`, `1:30`, `none`). It is also a valid course, so you can try it as-is. Individual sessions work the same way in their own editor: the question text there uses exactly the same format.

## Tables and pictures in a question

**Tables.** Write one in the question with `|` between columns, like a table in a chat message:

```
1. Using the trial balance below, what is the total of the debit column?
| Account | Debit | Credit |
|---|---:|---:|
| Cash | 4,000 | |
| Accounts Payable | | 3,500 |
answer: 4,000
```

The dashes line is optional (`:` in it sets left, right, or centre alignment), a column of figures lines up on the right by itself, and a wide table scrolls sideways on a phone. It appears as a real table on students' phones, in your control panel, on the projector, and in their reviews. Press **Add table** in the editor to drop in a starter table. In a student's review of the answer, a question with a table gets the full width, with their answer and the correct answer underneath it.

**Pictures.** Press **Add image** (in the session editor, or on a question's form) and choose a PNG, JPEG, GIF, or WebP. The browser shrinks it (longest side 1400 px) before uploading, the server checks it really is a picture (no SVG, 2 MB at most), and it is stored in the database, so it's backed up with everything else. In the text it appears as a line like `image: k7f3m2qa`; keep that line when you edit an export in an AI assistant and the picture stays attached (an AI can't make new pictures, so add those in the editor). A picture that no question uses any more is cleared out automatically.

## Groups, the course gradebook, and locked-out students

**Groups of sessions.** On the Sessions page, sessions live in collapsible groups (every group starts closed). Make a group with *New group*, choose the sections it's taught to, and file sessions in it with the menu on each row. Starting a class from a group uses its section (if it has several, choose one in the group). Deleting a group keeps its sessions; they move to *Ungrouped*.

**Clearing test data and deleting.** Every session row has **Clear responses** (removes every class run of that session: answers, check-ins, vibe checks, and wall posts; the questions stay, so you can run it again from scratch) and **Delete** (removes the session, its questions, and everything students did in it). Both say exactly how much would be lost before you confirm, and both work even if a test class is still running (it is ended and removed). Neither can be undone.

**Course gradebook** (top bar → *Gradebook*). One row per student for the whole course (or one section): name and email, **attendance** as classes attended out of the classes where you took attendance, **points** as a percent of the points available from answers you've shown, and their **latest vibe**. Click the emoji for that student's full vibe history with notes. Click a column heading to sort.

**A student who is locked out.** In the course gradebook, *Sign-in code* makes a one-time six-digit code for that one student. They tap *I have a code from my instructor* on the sign-in screen and enter their email and the code. It works once, for 30 minutes, and only for that student; instructor accounts can't use it. (The day-one class code still only creates new accounts.)

**Typing to find an account.** In journal entries the account box is a search: type a few letters (*rec* finds Accounts Receivable) and the list narrows; tap one or use the arrow keys and Enter. Only real accounts can be chosen.

**Unlocking.** A student who has locked in an answer can unlock it to change it (then lock again). **Game mode** now has an editable total (1000 by default) and scores are whole points.

## Class code for day one

Email can be slow, and a whole class signing in at once is the worst case. So on the first day, make a **class code** (Instructor settings → "Class code for day one" → *Make a class code*, good for as long as you choose) and read it out. Students open the app, tap **I have the class code**, type their Pitt email and the six digits, and they are signed in on their own device with no email. From then on a phone stays signed in for **150 days** (the clock restarts each time it's used). On a new device, or after 150 days of not using it, they sign in with an emailed code as usual.

Because a code the whole room knows must not be a way to pose as somebody else, it is deliberately narrow: **it only creates new accounts** (an email that has ever signed in must use an emailed code, so one student can't sign in as a classmate), it **never works for instructor addresses**, it **expires** when you say, you can **end it at once**, and guessing it is rate limited. The code is stored encrypted. The page shows how many students have joined with it.

## What it looks like

The default style ("Bright and bold") follows AskLoop: a warm cream canvas, big white rounded cards, heavy headline type, electric blue for actions, a neon-lime highlight, and four vivid answer colors (blue, purple, pink, orange). When results appear the bars grow in, one after another, and when you show the answer the right bar pops in bright green while the others fade; a student whose own answer was just revealed gets confetti for a right answer. Animations are switched off for anyone whose device is set to reduce motion. The projector view is a dark navy stage with neon accents. A highlighted **Join** pill appears in a student's top bar whenever one of their classes is running, and takes them straight to it. The other looks (All around, Hoot, Trix) are in Settings.

## If sign-in emails are slow

A code should reach an inbox in seconds. If it takes minutes, the delay is almost never in this app, which hands the message to your sending service immediately and keeps a connection open to do it. Find out where the time goes:

1. **Instructor settings → "Send me a test email."** It shows how long our server took to hand the message over, and the exact time it was sent. Note when it reaches your inbox. (The server log also records `[mail] … accepted by <host> in N ms` for every sign-in email, without the address.)
2. **If our side was quick but the message took minutes to arrive,** open your sending service's activity log and find that message. *Queued* or *deferred* means the service itself is slow or the school's mail system turned it away and the service is retrying. *Delivered* at the time you sent it, yet late in your inbox, means the school's filtering.

The usual causes, and what helps:

- **A free plan on shared infrastructure.** Transactional mail can wait in a queue behind everyone else's. There are public reports of 5 to 10 minute delays on Brevo's free plan and status-page incidents of delayed transactional mail. Services built for sign-in codes and receipts (Postmark, Resend, Amazon SES, Mailgun) are generally faster. At this volume the cost is small. Switching is only four settings: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (and verifying `pittaccounting.com` with the new service).
- **Microsoft 365 holding the message briefly.** Microsoft's mail system sometimes defers mail from senders it doesn't know yet (you may see `451 4.7.500 Server busy` or a reputation-based deferral in your service's log); the sender retries a few minutes later, which looks exactly like a two-minute delay. To help: make sure SPF, DKIM and DMARC all pass for the sending domain; send from a dedicated subdomain (Microsoft recommends separate subdomains for transactional mail, for example `t.pittaccounting.com`, set up with its own SPF/DKIM/DMARC records, and then `MAIL_FROM=no-reply@t.pittaccounting.com`); keep sending steady rather than in one burst; and ask Pitt IT to run a *message trace* on one delayed message, which shows whether it was deferred and why, and whether they can allow your service's sending addresses.

**What the app already does about slow email.** A new code no longer cancels the one before it: up to three recent codes work at once, each for ten minutes, so a slow first email still works after a student asks for another. "Send another code" waits 45 seconds and the screen says it can take a minute or two. Sign-ins last 150 days (and renew each time the app is used), and on day one you can skip email entirely with the class code (see "Class code for day one").

## Looking at the app in a real browser (optional)

`tools/harness/` runs the real pages and server code, with a throwaway database, in a real browser, so you can look at any screen on a phone-sized or projector-sized display and count the clicks real tasks take. You need `npm install` in the project, then `pip install playwright` and `playwright install chromium`.

- `tools/harness/run.sh checks.py` starts the app, runs 26 usability checks in Chromium, and stops it. They cover starting a class in one click, running a question with Space, the projector keeping questions on screen while attendance is open, one-tap answering, the "not submitted yet" warning, and the phone layouts.
- `tools/harness/run.sh tour2.py` takes screenshots of every student, projector, and instructor screen into `/tmp/shots`.
- `tools/harness/audit.js` measures tap-target sizes, text sizes, sideways scrolling, and text contrast on any screen.

Fonts differ slightly from the real thing (the IBM Plex fonts load from the internet in the real app), and the QR code is a stand-in of the same size.

## How long a check-in code works

A code is shown for a while, then replaced by a new one; the old one still works for a short grace period so someone halfway through typing isn't cut off. Add the two together and you have the longest a code could be passed to a friend who isn't there. In **Instructor settings** you choose:

| Setting | New code every | Old code still works for | A code can be used for at most |
| --- | --- | --- | --- |
| Strict | 12 seconds | 6 more | about 18 seconds |
| **Standard (the default)** | 20 seconds | 10 more | about 30 seconds |
| Relaxed | 30 seconds | 20 more | about 50 seconds |
| Custom | 8 to 120 seconds | 0 to 60 more | whatever you set |

A shorter window makes sharing harder but leaves slower typists less time, so try Strict with a few friends before you rely on it. It can't make remote check-in impossible: someone really determined could still read a code to a friend out loud. It does make it a hassle that is rarely worth the trouble. If the projector tab stops refreshing, the code stops working within a few seconds rather than lingering.

## Before the first real class

- **Have students sign in the day before, and choose their section.** They stay signed in on that device for 150 days. This avoids 300 people requesting email codes in the first minute of class, and means their class is already waiting on their phone when you press Start. Remind students who attend a different section occasionally that they can tick more than one in Settings.
- **Test with a few TAs or friends on their own phones**, on campus Wi-Fi and on cellular data. Confirm a question appears on their phones within a couple of seconds without refreshing.
- **Keep the projector tab visible** while attendance is open. Browsers slow down hidden tabs, and a code that stops refreshing stops working within a few seconds (by design).

## Encryption of student data

The database holds student grades, so it is encrypted. A copy of the database file or of a backup (a stolen or discarded disk, a backup that ends up in the wrong place, someone else with access to the data folder) shows nothing without the key.

**What is encrypted (AES-256-GCM):**
- every student's **name and email address** (the email column holds only a fingerprint, so people can still be found by their address at sign-in)
- every **answer and every grade**: the answer, whether it was right, the partial credit, and the points
- **every backup file, in full** (daily backups and the copy made before an upgrade)
- pending sign-in codes are filed under the same fingerprint

Each sealed value is tied to the record it belongs to, so a grade can't be copied onto a different student, and any change to the stored data is detected rather than silently believed.

**What is not encrypted:** anonymous record ids, timestamps, and counts (so someone with a copy can see *that* an anonymous id answered 30 questions in a class, but not who they are or what they answered); and your own content, such as session titles, question text, and answer keys.

**What it does not protect against:** someone who takes over the running server, because the running app has to be able to read grades to show them to you. It also doesn't replace turning on disk encryption for the server itself, which is a good extra layer.

**The key.** `DB_ENCRYPTION_KEY` is required: the app refuses to start without one, and the container shows as unhealthy in Portainer if it is wrong. Make one with `openssl rand -hex 32` and **keep a copy somewhere that is not this server**. If it is lost, the data (and every backup) can't be recovered by anyone. The key lives in your stack's settings, never in the database or the backup folder.

**Upgrading an existing installation.** The first start after upgrading encrypts everything already stored, in place. It takes a safety copy first (encrypted), then rewrites the database file so the old readable text is gone from the file and its journal, and it encrypts and wipes any readable backups an older version left behind. Make sure the key is in your stack settings *before* you redeploy.

**Restoring from a backup.** Backups end in `.db.enc`. On any machine with Node 22.13 or newer and a copy of this project:

```
DB_ENCRYPTION_KEY='your key' node tools/db-tool.mjs decrypt-backup backups/class-2026-12-11.db.enc restored.db
```

Stop the app, put `restored.db` in the data folder as `class.db`, delete the old `class.db-wal` and `class.db-shm` files if they exist, and start the app with the same key. Delete `restored.db` afterwards. `node tools/db-tool.mjs check` tells you whether a key is the right one for a database.

**Changing the key** (for instance if you think it was exposed). Stop the app, then:

```
DB_ENCRYPTION_KEY='the old key' node tools/db-tool.mjs rotate-key 'the new key'
```

It re-encrypts every name, email, grade and backup under the new key (after taking an encrypted safety copy), and the old key stops working. Put the new key in your stack settings and start the app.

## Backups and restoring

The app makes a consistent copy of the database once a day in `backups/` inside the data folder and keeps the newest 14. That protects against mistakes and corruption, but not against losing the server's disk, so also copy the folder somewhere else. For example, nightly with `rclone` to Cloudflare R2 or Backblaze B2, or with `rsync` to another machine:

```bash
rsync -a /opt/docker/class/backups/ backup-host:/backups/pitt-class/
```

Backups are encrypted (files ending in `.db.enc`), so copying them off the server is safe, but they are only useful together with your `DB_ENCRYPTION_KEY`: **store the key separately from the backups.** To restore, decrypt a backup with `tools/db-tool.mjs` as described under "Encryption of student data" above, put the result in place as `class.db`, and start the stack with the same key. **Try a restore once before you rely on it.**

## Security and privacy

- Answer keys are stored in the database but the server never includes them in what students receive until you close and reveal the question. Grading happens on the server only.
- Sign-in codes expire after 10 minutes, lock after 5 wrong tries, and are stored only as keyed hashes. Browser sign-in cookies are random, `HttpOnly`, and stored hashed.
- Requests from other websites are refused (`APP_ORIGIN` check plus `SameSite` cookies).
- This stores student names, emails, answers, and grades **on your server**, so you are responsible for it: keep the server patched, limit who has SSH access, and use disk encryption if you can. Before using it for anything that counts toward a grade, check with Pitt about what they expect for a tool that stores student records. That conversation is also the first step toward Pitt Passport sign-in.

## Switching to Pitt Passport (SAML) later

Sign-in lives in `lib/server/auth.js`, and the rest of the app only sees the session cookie. A SAML handler would verify the identity provider's response and then call `createSession()`, with no change to the question, attendance, or grading code. Pitt's process starts with an onboarding request form and may include a security review; other universities quote several weeks for this, so start the request early.

## What has been tested

`npm test` runs ten suites (the 67 browser checks above are separate, since they need Chromium):

- **Accounting engine (34 checks).** Formulas (including that they can't run code), random numbers (stable per student, evenly spread, independent of each other), and the grading rules for journal entries, T-accounts, and statements, including partial credit.
- **Question text (parser).** Reading pasted text, turning questions back into text and reading them again, every starter template, and error messages with line numbers.
- **The server (95 checks).** Sign-in; who can see what; sections and settings; a student's own record (held back until an answer is shown, "not taken" versus "absent", agreeing with the gradebook); timers; both kinds of points; text import and editing; running a session twice; upgrading an older database (with a backup); and for accounting problems, that each student gets their own numbers, answers are graded against *their* numbers, later stages stay hidden, the key never reaches a student before the reveal, re-scoring when numbers change, the rules about changing a problem that has answers, and 300 students answering a randomized statement at once (about 0.2 seconds on a test machine).
- **Bad connections (20 checks, plus tests against the real server).** The retry queue driven with a pretend network and clock: back-off timing, retry on reconnect, answers replaced while a request is out, one request at a time, revisions that keep increasing even if the clock steps backwards, refused answers dropped, a signed-out phone keeping its answers, and answers surviving a reload. Then the same queue against the real server with the network failing at the worst moments: a request that never arrives, a request the server saved but whose reply was lost, a request that times out and then lands *after* the student changed their answer, and going offline until the question closes.
- **Encryption (10 + 13 checks).** The cryptography on its own (a value opens only with the right key and only for its own record, any change is detected, backups round-trip), and then real server processes against real data folders, scanning the actual bytes of every file for a student's name, email, answer, and email domain; the wrong key and a missing key; upgrading an old unencrypted database without leaving readable copies; and the restore and key-rotation tools.
- **Class flow (16 checks).** The "what's the next step" logic that drives the Now card and the Space key: the sequence, skipping around, polls with no answer to show, ending a class never being a shortcut, and what the big screen shows.
- **Build rules (10 checks).** The compose file being valid YAML (a ": " inside a value once broke a deploy), the stack building rather than downloading the app, and things Next.js refuses to build and that can't be tried without a full install: a page exporting anything but its screen, browser code reaching into server code, a file using hooks without being marked as client code.
- **Installing (7 checks).** The manifest, every icon file at the size it claims, the iPhone icon having no transparency, the browser-tab icon, and the service-worker rules.
- **The screens (87 checks).** The real components are rendered to HTML with real data from the accounting engine: every kind of problem as a student sees it, the review after the answer is shown, the projector, the preview, and every page's first screen, plus the code that turns typed text into answers, every state an answer can be in when the connection is bad (saving, saved, not saved yet, refused), how network failures are told apart from the server saying no, and the My record page. This one needs `esbuild` (installed by `npm install`) and skips itself if it's missing.

I also confirmed the checks catch real mistakes by deliberately breaking sixty-four behaviors (among them: a sort's correct order reaching a student, every student being shown the same order, matching scored all-or-nothing, the vibe check enforced only on the screen, and a new sign-in code cancelling the old one) (among them: an explanation reaching students before the answer, student data written readable, the wrong database upgrade leaving old text on disk, Space ending a class, a question hidden behind the check-in code, a missing "not submitted yet" warning, totals that give away which answers were wrong, an untaken attendance shown as "Absent", a late, older answer overwriting a newer one, retries ignoring their back-off, every student getting the same numbers, the answer key reaching students, grading against the wrong student's numbers, no re-scoring after a change, no partial credit, the projector showing a chart too early, and the shared story repeating on every quiz question) and watching each get caught.

**Not tested:** how the screens actually look and feel in a real browser (layout, tapping and typing on a phone, the dark theme, the accent colors), the install flow on real phones, the Docker image build, email delivery to `@pitt.edu`, and the Cloudflare Tunnel. The screen tests read the HTML a component produces; they can't tell you a button is too small to tap. Expect a small fix or two on first deploy, try a journal entry and a statement on your own phone before class, and run the classroom test above before you depend on it.

Node's built-in SQLite is still marked experimental by the Node project. All access goes through `lib/server/db.js`, so if it ever changes, that is the one file to adjust (the `better-sqlite3` package has a nearly identical API).

## Upgrading from an earlier version

The app converts your data the first time it starts and saves a copy of your database first (`backups/before-v<number>-<date>.db` in your data folder). If you ran the very first version, every old session becomes a session with one class in a section called "Imported classes". Questions that existed before keep working exactly as they did.

## Not built yet

- Full-screen lock and focus-loss flagging. A web page can request full screen and detect when a student switches tabs, but it cannot truly lock a phone.
- Grades across all sessions in one table (each session has its own gradebook for now).
- Manually marking a student present when their phone died.
- More kinds of accounting problem (for example bank reconciliations, or inventory cost flows with several columns of working). The journal, T-account, and statement types cover a lot, and new kinds slot into the same engine.

## Updating

Push the change to Git, then in Portainer open the stack and choose **Pull and redeploy**. The app is built on your server from the repository (it is never downloaded from anywhere), and every redeploy rebuilds it, so a pushed change always reaches the running app. Rebuilds are quick when little has changed. Your data lives in `/opt/docker/class`, so it survives updates. Database changes are applied automatically at startup.

If a redeploy ever fails with "pull access denied for pitt-class-web", your `docker-compose.yml` is an older copy that names an image. Delete the line `image: pitt-class-web:local` and add `pull_policy: build` under `build:`, or copy the current file from this project.

To check that a redeploy really rebuilt the app, look at the image's created time under Portainer's **Images** page.

## Files

| Path | What it is |
| --- | --- |
| `lib/server/db.js` | The SQLite database, schema, and daily backups |
| `lib/server/auth.js` | Sign-in by emailed code, sessions (swap for SAML later) |
| `lib/server/service.js` | Grading, attendance, and who can see what |
| `lib/server/api.js` | All HTTP routes and their permissions |
| `lib/server/events.js` | Live-update nudges |
| `lib/useLive.js` | Keeps a page fresh |
| `lib/answerQueue.js` | Holds and retries answers when the connection drops |
| `lib/server/cipher.js`, `lib/server/records.js` | Encrypts and decrypts student names, emails, answers and grades, and backups |
| `tools/db-tool.mjs` | Restore a backup, check the key, rotate the key |
| `lib/classFlow.js` | Works out the next step of a live class (and what the big screen shows) |
| `lib/useNextStepKeys.js` | Space / right arrow does the next step, F goes full screen |
| `components/NowCard.js` | The "what's happening, and the one next thing to do" card on the control panel |
| `tools/harness` | Runs the real app in a real browser for looking at screens and counting clicks |
| `app/record` | The student's own attendance and points |
| `components/ReviewItem.js` | How a student reviews a question afterwards (in class and in My record) |
| `lib/sim.js` | The accounting engine: formulas, per-student random numbers, answer keys, and grading |
| `lib/simTemplates.js` | The starter examples in the text editor |
| `lib/accounts.js` | The chart of accounts students pick from |
| `lib/questionText.js` | Turns pasted text into questions, and back (used by the browser and the server) |
| `lib/grading.js` | Copy/CSV export of the gradebook |
| `lib/theme.js` | Light/dark mode and accent colors |
| `app/class` | Student pages: your class, and the live class screen |
| `app/settings` | Name, section, light/dark, accent color |
| `app/instructor` | Sessions, session editor, class control panel, grades, defaults and sections |
| `app/present/[runId]` | Projector view |
| `components/sim/` | The journal, T-account, and statement forms, and how they look marked up |
| `app/manifest.js`, `public/sw.js`, `public/icons/` | What makes it installable on a phone |
| `tools/make-icons.py` | Draws the app icon |
| `app/globals.css` | All styling |
| `tests/` | The test suites |
| `Dockerfile`, `docker-compose.yml` | Container build and Portainer stack |
