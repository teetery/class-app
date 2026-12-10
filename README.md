# Pitt Accounting Class

In-class questions and attendance for accounting lectures. Students join on a phone or laptop, answer the question you open, and check in with a code that changes every 30 seconds. You run it from a control panel and show a projector view with live results.

It runs on your own server as a single container that keeps all its data in one SQLite file. There is no separate database server. You reach it through a Cloudflare Tunnel you already run.

## What it does

- **Sign in** with a 6-digit code emailed to an `@pitt.edu` address. No passwords.
- **Question types:** multiple choice, number (with a tolerance; accepts `12,500`, `$12,500`, and `(3,200)`), and short text.
- **Participation questions** with no right answer (full points for answering).
- **Live tally** on the projector, including the most common answers for number and text questions, which is where the popular wrong answers show up.
- **Reveal control:** students see the correct answer only after you close the question and choose to show it.
- **Attendance** with a rotating 6-digit code and a QR code. A code works for about a minute, so a code texted to a friend goes stale.
- **Grades** for each session: attendance, points per question, total and percent. One click copies the table for a spreadsheet or Canvas, or downloads a CSV.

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

### 2. Make a folder for the data (recommended)

A folder on the server is easier to back up than a Docker volume:

```bash
sudo mkdir -p /srv/pitt-class
sudo chown 1000:1000 /srv/pitt-class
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
   | `APP_ORIGIN` | `https://class.pittaccounting.com` |
   | `INSTRUCTOR_EMAILS` | Your `@pitt.edu` address (comma-separate TAs) |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | From your email service |
   | `MAIL_FROM` | `no-reply@pittaccounting.com` |
   | `APP_PORT` | `3000`, unless that port is taken |
   | `DATA_PATH` | `/srv/pitt-class` (or leave empty for a Docker volume) |

4. **Deploy the stack.** The first build takes a few minutes and needs internet access (it downloads fonts).

Open https://class.pittaccounting.com and sign in with the address you listed. People listed in `INSTRUCTOR_EMAILS` get the instructor screens automatically; there is nothing else to configure.

If the stack fails to start with a "port is already allocated" error, choose a different `APP_PORT` and update the tunnel entry to match.

**Run only one copy of the app container.** Live updates are kept in the app's memory, so a second copy would not hear about changes made on the first.

### 5. Cloudflare settings that can break class

- **Don't put Cloudflare Access (a login prompt) in front of this hostname**, because phones can't answer it. If your existing tunnel has an Access policy or a wildcard rule, make sure this hostname is excluded.
- **Check Bot Fight Mode** (Security > Bots) with a phone on cellular data. If the app misbehaves, turn it off for this site.
- **No per-IP rate-limiting rules at Cloudflare.** A whole classroom may share one or two public addresses on campus Wi-Fi.
- Live updates use Server-Sent Events, which pass through the tunnel with no extra setting.

## Running a class

1. **Instructor > Create session.** You get a 5-character class code.
2. Click **Open projector view**, drag that window to the projector, and press **Full screen**. Keep the control panel on your laptop. The projector view also has a small control bar that appears when you move the mouse near the bottom.
3. Click **Open attendance.** The projector shows a rotating code and a QR code. Students scan the QR code, then type the code.
4. Add questions ahead of time (they stay hidden as drafts) or on the spot with **Add and open for answers.** Only one question is open at a time.
5. **Close question**, then **Show answer to students** when you're ready to discuss.
6. After class, open **Grades** and copy the table.

## Before the first real class

- **Have students sign in the day before.** They stay signed in on that device for 30 days. This avoids 300 people requesting email codes in the first minute of class.
- **Test with a few TAs or friends on their own phones**, on campus Wi-Fi and on cellular data. Confirm a question appears on their phones within a couple of seconds without refreshing.
- **Keep the projector tab visible** while attendance is open. Browsers slow down hidden tabs, and a code that stops rotating stops working after a minute (by design).

## Backups and restoring

The app makes a consistent copy of the database once a day in `backups/` inside the data folder and keeps the newest 14. That protects against mistakes and corruption, but not against losing the server's disk, so also copy the folder somewhere else. For example, nightly with `rclone` to Cloudflare R2 or Backblaze B2, or with `rsync` to another machine:

```bash
rsync -a /srv/pitt-class/backups/ backup-host:/backups/pitt-class/
```

To restore: stop the stack, copy a file from `backups/` over `class.db` (delete `class.db-wal` and `class.db-shm` if they exist), and start the stack. **Try a restore once before you rely on it.**

## Security and privacy

- Answer keys are stored in the database but the server never includes them in what students receive until you close and reveal the question. Grading happens on the server only.
- Sign-in codes expire after 10 minutes, lock after 5 wrong tries, and are stored only as keyed hashes. Browser sign-in cookies are random, `HttpOnly`, and stored hashed.
- Requests from other websites are refused (`APP_ORIGIN` check plus `SameSite` cookies).
- This stores student names, emails, answers, and grades **on your server**, so you are responsible for it: keep the server patched, limit who has SSH access, and use disk encryption if you can. Before using it for anything that counts toward a grade, check with Pitt about what they expect for a tool that stores student records. That conversation is also the first step toward Pitt Passport sign-in.

## Switching to Pitt Passport (SAML) later

Sign-in lives in `lib/server/auth.js`, and the rest of the app only sees the session cookie. A SAML handler would verify the identity provider's response and then call `createSession()`, with no change to the question, attendance, or grading code. Pitt's process starts with an onboarding request form and may include a security review; other universities quote several weeks for this, so start the request early.

## What has been tested

`npm test` runs 38 checks against the real API with a throwaway database. They cover:

- Sign-in: expiry, lockout after wrong guesses, single use, hashed storage, throttling, and cross-site request blocking.
- Permissions: students cannot reach instructor routes, drafts are hidden, and answer keys never reach a student before the reveal.
- Grading: multiple choice, numeric tolerance, text normalization, and participation credit.
- Attendance: the rotation, the 20-second grace period, the 60-second expiry, and guess limiting.
- Live-update delivery, the gradebook totals, daily backups, and 300 students answering at once (about 130 ms on a test machine).

I also confirmed these checks catch real mistakes by deliberately breaking three security behaviors (leaking the answer key, never expiring attendance codes, and allowing unlimited sign-in guesses) and watching each get caught.

**Not tested:** how the screens look and behave in a real browser, the Docker image build, email delivery to `@pitt.edu`, and the Cloudflare Tunnel. Expect a small fix or two on first deploy, and run the classroom test above before you depend on it.

Node's built-in SQLite is still marked experimental by the Node project. All access goes through `lib/server/db.js`, so if it ever changes, that is the one file to adjust (the `better-sqlite3` package has a nearly identical API).

## Not built yet

- Full-screen lock and focus-loss flagging. A web page can request full screen and detect when a student switches tabs, but it cannot truly lock a phone.
- Accounting simulations (journal entry builder, T-accounts, adjusting entries, financial statements) with randomized numbers per student.
- Editing or reordering a question after it's created (delete and re-add for now).
- Grades across all sessions in one table.
- Manually marking a student present when their phone died.

## Updating

Push to Git, then in Portainer open the stack and choose **Pull and redeploy** with the rebuild option. Data lives in the data folder, so it survives updates. Database changes are applied automatically at startup.

## Files

| Path | What it is |
| --- | --- |
| `lib/server/db.js` | The SQLite database, schema, and daily backups |
| `lib/server/auth.js` | Sign-in by emailed code, sessions (swap for SAML later) |
| `lib/server/service.js` | Grading, attendance, and who can see what |
| `lib/server/api.js` | All HTTP routes and their permissions |
| `lib/server/events.js` | Live-update nudges |
| `lib/useLive.js` | Keeps a page fresh |
| `lib/grading.js` | Gradebook math and copy/CSV export |
| `app/s/[code]` | Student view |
| `app/instructor` | Dashboard, control panel, grades |
| `app/present/[id]` | Projector view |
| `app/globals.css` | All styling |
| `tests/server.test.mjs` | The test suite |
| `Dockerfile`, `docker-compose.yml` | Container build and Portainer stack |
