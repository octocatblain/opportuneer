# Opportuneer

Blain's strategic job search and Red Star Standard client pipeline. It runs locally at **http://localhost:3000**.

## Two workspaces

One sign-in (`/login`), two workspaces that never share screens:

| Workspace | URL | Who | What |
| --- | --- | --- | --- |
| **My Workspace** | `/me` | Only the owner, signed in **with Google** | Jobs (scan, score, apply) and Pitching for Red Star Standard: companies, pitch emails, proposals and **pitch decks** (`/me/decks`: AI draft, slide editor, presenter view, 16:9 PDF export). |
| **Public Workspace** | `/app` | Members | Job board, applications pipeline, profile, usage and settings. No pitch features. |
| **Public Workspace admin** | `/app/admin` | Administrators (the owner included) | Accounts, waitlist and invites, credits, feedback, analytics, configuration. |

- The owner is the SUPERUSER whose email is `SUPERUSER_EMAIL`. Signing in with Google as the owner opens the **workspace chooser** (`/choose`). Everyone else goes straight to their workspace.
- `/me`, `/choose`, deck PDFs and every pitch action answer **404** to anyone else (members, other administrators, and the owner signed in with a password), so My Workspace does not reveal that it exists.
- **Resume where you left off**: the last workspace page is saved on the account. On the next sign-in, members and administrators go back to it if it is newer than `auth.resumeDays` days (App configuration; default 7, 0 turns it off). The owner always gets the chooser, which offers a "continue where you left off" link.
- Old URLs (`/client/...`, `/admin/...`) redirect to the new ones.

## What it does

- **Scans job boards**:
  - Kenya: BrighterMonday (it keeps the board's "verified employer" badge) and MyJobMag.
  - Remote: Remote4Africa, Himalayas (roles open to Kenya), Remotive, Jobicy and Remote OK.
  - It keeps only your target titles and scores each job from 0 to 100 on title, industry, how late the employer is to AI, pay and location.
- **Remote jobs must name Africa or Kenya** in the location or the description. Otherwise they are archived.
- **Trust check**: posts that ask for fees, use free-mail or WhatsApp recruiters, hide the employer, are agency posts for an unnamed client, or have no clear duties are archived as "Possible scam" or "Unclear post".
- **Auto-archives poor fits**: jobs paying far below your floor (about $2,000 a month for local jobs, $2,500 for remote), on-site jobs in East Africa, and jobs abroad without visa sponsorship.
- **Add job**: paste a LinkedIn, BrighterMonday or Fuzu post, or give the URL of a public page. The AI extracts the details.
- **Companies**: researches a prospect's website and estimates size, AI maturity, growth signals and recurring needs. It then recommends one of: **Apply**, **Pitch Red Star Standard**, **both**, or **hold**. Prospects that can't afford a KES 60,000 Strategy Sprint or a retainer are held back.
- **Applications**: a tailored CV PDF built from `C:/home/personal/cv/source/blain-muema-cv.html`, plus a cover letter PDF and an application email. Red Star Standard is mentioned only for contract, fractional and AI-lead roles.
- **Pitches**: weighs the whole Red Star Standard menu (consulting, AI development, software and web, industry solutions, and the AI Growth Studio), ranks the 3–5 best angles for the prospect, then writes a pitch email and a one-page proposal PDF using your real package prices. The 30% founding-client offer is included until you win 5 founding clients.
- **Gmail**: puts emails into your Gmail as **drafts**, with the PDFs attached. You send them yourself.
- **Pipeline**: Shortlisted → Drafted → Sent → Replied → Interview → Won. Follow-ups come due 6 days after a job application and 4 days after a pitch.

## Setup

1. Fill in `.env` (copy it from `.env.example`): your database password, at least one AI key, and the Google client ID and secret.
   - AI keys: any of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY` and `GEMINI_API_KEY`. A free Gemini key is at https://aistudio.google.com/apikey.
   - Every provider with a key is used. `AI_PROVIDERS` sets the order they are tried in; a keyed provider left out of the list is tried after the listed ones. Remove a key to turn its provider off.
   - DeepSeek: `DEEPSEEK_MODEL` defaults to `deepseek-flash`; set `DEEPSEEK_PREMIUM_MODEL` (e.g. `deepseek-v4-pro`) for CVs, cover letters, pitches and proposals. DeepSeek processes data on servers in China.
   - Claude, OpenAI and DeepSeek keys are paid (prepaid credit): get them at https://console.anthropic.com (Settings → API Keys), https://platform.openai.com (API keys) and https://platform.deepseek.com (API keys), and set a monthly spend limit in each console.
   - `ANTHROPIC_MODEL` defaults to Claude Sonnet. Set `ANTHROPIC_PREMIUM_MODEL` (e.g. `claude-opus-5-5`) to use a stronger model only for CVs, cover letters, pitches and proposals.
   - `AI_DAILY_PAID_CALL_LIMIT` (default 60) caps Claude + OpenAI + DeepSeek calls per day across the app; App configuration shows today's count.
   - Every AI call is logged with its tokens and real cost (model prices are in App configuration, section "ai", along with an optional monthly budget per provider).

## Credits and payments

- Each AI action costs credits (App configuration, section "credits"). Users see their balance, history, limits and a 30-day chart on the **Usage** page, and the cost on each AI button.
- Credits come in lots: the plan allowance (expires when the billing period ends), top-ups and welcome credits (never expire), and admin grants (optional expiry). The allowance is spent first. A failed action is refunded into the lots it came from.
- Paying: set `PAYSTACK_SECRET_KEY` and point the Paystack webhook at `/api/billing/webhook`. Users then pay for their plan or buy a top-up (card or M-Pesa) from the Usage page; every payment is checked with Paystack before credits are added.
- Emails: users get one when their balance drops below `lowBalanceAt` and when they reach a monthly cap; the owner (or `ADMIN_ALERT_EMAIL`) gets one when spend reaches the alert or pause level, or a provider reaches its budget.
- Admin → Credits: real vs estimated cost per action, cost by provider and model, heaviest accounts, single and bulk grants with a reason and optional expiry, and the full ledger with filters and CSV export. Admin → an account: custom limits and prices for that account.
   - Gemini's free tier may let Google use your prompts, including CV details, to improve its products. Keep it last in `AI_PROVIDERS` once you have a paid key.
2. Port 3000 is also used by DossierIQ's dev server. Stop it before starting Opportuneer; otherwise `npm run dev` fails with "port in use".
3. Run `npm install`, then `npm run db:setup`, then `npm run dev`. Open http://localhost:3000.
4. Gmail: in Google Cloud Console → Credentials → your OAuth client, add the redirect URI `http://localhost:3000/api/auth/callback/google`. Then go to Settings → Connect Gmail.

## Changing targets

Edit `src/config/profile.ts` to change job titles, industries, pay floors, the exchange rate, locations, packages and prices.

## Notes

- Job boards ask for attribution: every job links back to its original post. Remotive asks for no more than 4 calls a day.
- Generated files are saved in `storage/`. Cover letters are also copied to `C:/home/personal/cover-letters`.

## Scanning

Scans never run automatically: not on startup, not on login, not on a schedule. They run only when a user presses the Scan button (or you run `npm run scan` by hand).

While a scan is running, the app shows a full-screen overlay and blocks other actions until it finishes. Then the page refreshes with the new jobs. A scan that hasn't finished after 30 minutes is treated as crashed, so the overlay can't stay stuck.

## Pilot operations

**Inviting a cohort** (`/app/admin/waitlist`): add the people as Google test users first (the page lists their emails), then press *Invite cohort A* (30 Nov) or *B* (7 Dec). That creates one single-use link per waiting person (stored only as a hash, valid 7 days, works only for their email), marks them invited, and downloads the links as a CSV. Links are shown once; use *Get new link* on `/app/admin` if one is lost. Nothing is emailed: send each link yourself.

**Spend guards** (config section `credits`, `/app/admin/config`): 30 AI actions per user per day, 8 per minute, monthly per-track caps, and a monthly kill-switch on estimated provider cost: at KES 6,000 the alert shows on `/app/admin` and free-trial (cohort A) AI use pauses; at KES 8,000 AI pauses for everyone except the owner account.

**Tests**: `npm test`. It creates a separate `<db>_test` database, applies the migrations, starts its own server on port 3199 (build folder `.next-test`) and never touches the real data. It covers user-to-user isolation, the workspace split (My Workspace is a 404 for everyone but the owner's Google session; landing and resume rules), invites, credits and caps, and delete-my-data.

**Secrets**: `npm run check:secrets` fails if a key is tracked by git or sits in its history. Keep `.env` and the Google client JSON (`~/.secrets/opportuneer/`) out of zips and screenshots. Set `PRIVACY_EMAIL` in `.env` to show a contact address on `/privacy`.

**Backups**: `npm run backup` writes a database dump and a `storage/` archive to `~/backups/opportuneer` (override with `BACKUP_DIR`), checks the dump reads back, and keeps the newest 14 (`BACKUP_KEEP`). Schedule it daily (Task Scheduler, one line in PowerShell):

```powershell
schtasks /Create /TN "Opportuneer backup" /SC DAILY /ST 02:00 /TR "cmd /c cd /d C:\home\apps\opportuneer && npm run backup >> %USERPROFILE%\backups\opportuneer\backup.log 2>&1"
```

Restore: `pg_restore --clean --if-exists --no-owner -d "<database url>" <file>.dump`. Copy backups off this laptop too (a second disk or private cloud folder); a laptop failure takes the live database and its backups together. Backups hold users' data, so keep them private.

**Retention**: `npm run prune` deletes product events older than 12 months, expired sessions and stale invitations (the privacy note promises this). Run it monthly.
