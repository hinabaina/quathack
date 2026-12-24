# QUATATHON 2027

Site of the republican AI hackathon QUATATHON 2027 (Kazakhstan): landing page, accounts, participant
profiles, people and team catalogs, join requests and invitations, Kaspi fee receipts, project
submission, jury scoring and the official regulations (PDF in ru/kz/en).

Facts on the site come from the official Instagram (@quatathon): online stage 27–29 December 2026,
final on 6 January 2027 in Aktobe, school students in grades 7–12, teams of 2–4, prize pool 850 000 ₸, free registration
through 18 December, then 3 000 ₸ per team.

## 1. Pages

| Route | What it does |
|---|---|
| `/` | Landing: about, schedule, what to do, cases, criteria, prizes, jury and partners, FAQ, registration form, official channels |
| `/#register` | Registration: creates a Supabase Auth account with the participant profile (school grade 7–12) |
| `/login` | Sign in, resend confirmation, password reset |
| `/cabinet` | Next step, create or rename a team, join by 6-character code, captain notices, requests and invitations, leaving a team, fee receipt, submission |
| `/cabinet/cases`, `/cabinet/cases/:id` | Countdown, then the cases with criteria, files and the choice of a case; opens by itself at `cases_publish_at` |
| `/cabinet/submit` | Project submission (links) with an automatic check of the repository, video, PDF and demo |
| `/people`, `/people/:id` | People catalog with search and filters, public profiles, "invite to my team" for captains |
| `/teams`, `/teams/:id` | Team catalog, team page, applications; captains manage the team name, description, needed roles, code, members |
| `/profile` | Edit own public profile: city, bio, skills, Telegram/GitHub/Instagram, "looking for a team", visibility |
| `/rules` | Regulations with full scoring criteria and PDF downloads |
| `/judge` | Jury: online stage by the criteria of the team's case, final by the common 5 criteria |
| `/admin` | Organizers: payments, teams, captain notices, registrations, jury results (ranking, CSV, judge assignment), cases (opening time, files, check of all submissions) |

Participants include minors, so the catalogs and profiles are visible only to signed-in users, and phone
numbers and emails are never returned by the catalog functions. Anonymous visitors see only counters.

## 2. Requirements
- Node.js ≥ 22.13, npm.
- Docker for the local Supabase used by tests and local development.

## 3. Local development
```bash
npm ci
npx supabase start                       # local Supabase (API 127.0.0.1:54321, Mailpit 127.0.0.1:54324)
set -a; . .work/local-supabase.env; set +a   # local URL and anon key, so the live project is never used
npm run dev
```
Variables already set in the environment take priority over `.env`, so the dev server talks to the
local Supabase.

## 4. Database

Path for a new Supabase project (SQL Editor or `psql`), in this order, each file once:

1. `supabase/schema.sql`
2. every file in `supabase/migrations/` in name order

The migrations are idempotent: running them again is safe. Running `schema.sql` again on top of the
migrations is not supported.

Settings that change without a deploy live in `public.registration_settings` (one row):
`opens_at`, `closes_at` (registration and team changes), `team_fee_kzt`, `fee_free_until`,
`submission_deadline`, `cases_publish_at` (from this moment participants see the cases and captains
choose one; also editable in `/admin` → cases), `cases_published` (true opens them at once). Jury rounds are opened and closed in `/admin` → jury results.

Rules enforced inside the database (the browser checks the same rules from `shared/registration.js`):
registration window, school grades 7–12 only, birth date sanity check (age 8–25 on 26 December 2026),
Kazakhstan phone `+7XXXXXXXXXX`, consent, team size 2–4 (max 4), one person — one team, team
changes only inside the window, fee only for teams created after `fee_free_until`.

## 5. Supabase dashboard (owner)
1. Authentication → Sign In / Providers → Email: "Confirm email" off (participants sign in right
   away), or on with your own SMTP (the built-in mailer sends only a few emails per hour).
2. Authentication → URL Configuration: Site URL = the site address; add `<site>/cabinet` and
   `https://quathack.onrender.com/reset-password` to Redirect URLs.
3. Organizer (admin) account: Authentication → Users → Add user (email, password, Auto Confirm User,
   no metadata), then in the SQL Editor:
   ```sql
   insert into public.profiles (id, full_name, role)
   select id, 'Full Name', 'admin' from auth.users where email = 'organizer@example.com'
   on conflict (id) do update set role = 'admin';
   ```
   Organizer and jury profiles need no birth date, phone or school (migration 20261217).
4. Jury: the jury is the organizing team. Admins score projects in `/judge`; extra jury accounts are
   assigned in `/admin` → jury results (the account must exist in Authentication first).
5. Cases: this repository is public, so case texts are never committed before publication. They are
   loaded straight into `public.cases`; `requirements.criteria` holds the ids and maximums the jury scores by; data files are uploaded in `/admin` → cases. Row-level security
   and storage policies keep both closed until `cases_publish_at`.
6. Deploy the Edge Function `supabase/functions/check-submission` (JWT verification on). It opens the
   links of a submission and writes the report to `public.submission_checks`.

The free Supabase plan pauses a project after a week without requests.
`.github/workflows/supabase-keepalive.yml` queries the database once a day and fails (GitHub emails
the repository owner) when it does not answer. Scheduled workflows run only from the default branch.

## 6. Hosting
Render Static Site from the `feature/production` branch: build `npm ci && npm run build`, publish
`dist`, rewrite `/*` → `/index.html`. Public build values (Supabase URL and anon key) are in
`.env.production`. The AI chat (`server/chatApi.js`, `CONFIG.CHAT_ENABLED`) is switched off.

Public links are configured in `src/config.js`. Leave `CONFIG.TELEGRAM_BOT_URL` empty until
the bot is available. After changing a channel URL, run `npm run docs:pdf` before building
the site to keep the three downloadable regulations in sync with `/rules`.

## 7. Checks
```bash
npm test        # unit + integration tests (integration tests need the local Supabase)
npm run lint
npm run build
npm run docs:pdf   # regenerate the regulations PDFs from src/i18n/rules.js
```
