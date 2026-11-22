# QUATATHON 2026

## 1. What This Is
QUATATHON 2026 landing page, participant registration, and Supabase-based participant portal:
- **Landing Page:** Event overview, schedule, problem tracks, FAQ, contacts, and an interactive AI assistant chatbot (`/api/chat`).
- **Registration Flow:** Landing page registration form (`/#register`) that creates a Supabase Auth account (email + password) with participant profile metadata.
- **Participant Portal (Supabase):**
  - `/login`: User authentication, email confirmation resend, and password reset.
  - `/cabinet`: Next-step guidance by participation role, team creation (captain selects case) / joining by team ID, roster management, Kaspi payment receipt confirmation, and project submission (`/cabinet/submit`).
  - `/lobby`: Matchmaking board for solo participants and teams seeking members.
  - `/admin`: Organizer backoffice for viewing participants, managing teams, and confirming payments.

## 2. Requirements
- **Node.js ≥ 22.13**
- **npm:** Package management and script runner.
- **Docker:** (Optional) For running the local Supabase development environment.

## 3. Local Development
1. Install dependencies:
   ```bash
   npm ci
   ```
2. Copy `.env.example` to `.env` and fill in secrets:
   ```bash
   cp .env.example .env
   ```
   > **Warning (Groq API Key):** Revoke the old Groq keys, then put a newly issued key in `.env` as `GROQ_API_KEY`. The Groq key is used only by the server. Do not rename it to `VITE_GROQ_API_KEY` or place it in client-side code.

3. **Local Testing with a Local Supabase:**
   To test authentication and registration flows locally without contacting the live Supabase project, start the local Supabase containers:
   ```bash
   npx supabase start
   ```
   Export the local Supabase URL and anon key before running the dev server so the live project is never contacted:
   ```bash
   set -a; . .work/local-supabase.env; set +a
   npm run dev
   ```

4. Run the development server:
   ```bash
   npm run dev
   ```
   Vite serves the client application and proxies/handles local server endpoints (`/api/chat`).

## 4. Production
Build the frontend and start the Node.js server:
```bash
npm run build && npm start
```
The production server (`server.js`) serves static assets from `dist/` and hosts the `/api/chat` endpoint on the same origin. Production hosting must support a running Node.js process; static-only hosting cannot run the server endpoints.

Configure `PORT` (default `4173`) and `HOST` (defaults to `0.0.0.0` in production, `127.0.0.1` otherwise).

## 5. Registration Architecture & Database Validation
Registration directly creates a Supabase Auth user account (email + password) via the landing form (`supabase.auth.signUp`).
Server-side validation rules are strictly enforced inside the database via migration `supabase/migrations/20261122_registration_v2.sql` (and `supabase/schema.sql`):
- **Registration Window:** Window bounds are defined in the `public.registration_settings` table (`opens_at`: 2026-11-23 00:00:00+05:00, `closes_at`: 2026-12-03 23:59:59+05:00). A `before insert` trigger on `public.profiles` checks the current timestamp and raises `registration_closed` if outside the window.
- **Eligibility & Grades:** Participants are school students in grades 7–12. Grade is required (7–12). Birth date is kept as a sanity check (ages 8–25).
- **Phone Format:** Must match Kazakhstan phone format `^\+7\d{10}$` (trigger raises `invalid_phone`).
- **Consent:** Mandatory personal data processing consent timestamp `consent_at` (trigger raises `consent_required`).
- **No Parental Consent:** Parental consent is not required for anyone.
- **Participation Fee:** 4,000 ₸ per team (teams of 2–4 people). First registration week (teams created in the cabinet 23–29 November 2026) is free; teams created from 30 November to 3 December pay 4,000 ₸. Paid via one Kaspi transfer per team to +7 708 471 08 15 (Өмірәлі Әмірхан), transfer comment = team name; captain attaches receipt in cabinet; organizers confirm payment. Non-refundable except if organizers cancel hackathon.
- **Atomic Abort:** Because profile creation runs inside the user creation transaction, any trigger exception automatically aborts the entire sign-up transaction, preventing orphan auth users.
- **Team creation fix:** the original role guard blocked the `participant → captain` change made by `on_team_created`, so creating a team in the cabinet failed ("Пользователю запрещено изменять собственную роль"). The migration allows that one change only from inside the trigger; users still cannot change their own role.

## 6. Supabase Dashboard Checklist (Owner)
1. **Run Database Migration:**
   Execute `supabase/migrations/20261122_registration_v2.sql`, then `supabase/migrations/20261122_grants.sql` in the Supabase SQL Editor (new Supabase projects do not grant table privileges to `authenticated` automatically; without the second file the cabinet cannot create teams). For a brand-new project run `supabase/schema.sql` instead: it already contains both.
2. **Authentication → Sign In / Providers → Email:**
   - Either turn **OFF** "Confirm email" (participants can log in immediately after registering), or
   - Keep it **ON** and configure custom SMTP (**Authentication → Emails → SMTP**), because the built-in Supabase mailer sends only to project team members and is limited to a few emails per hour.
3. **Authentication → URL Configuration:**
   - Set **Site URL** to the production domain.
   - Add `<site>/cabinet` to **Redirect URLs**.
4. **Optional Security & Rate Limits:**
   - **Attack Protection → CAPTCHA:** Enable Cloudflare Turnstile (free).
   - **Rate Limits:** Configure rate limits for sign-ups under the dashboard rate limit settings.

## 7. Tests and Checks
Verify code quality and system integrity:
```bash
# Run unit and integration tests
npm test

# Run Oxlint linter
npm run lint

# Build client production bundle
npm run build
```

## 8. Before Launch Checklist
- [ ] Set `CONFIG.TELEGRAM_URL` in `src/config.js` (Telegram community links in the navigation bar and footer remain hidden while this string is empty).
- [ ] Confirm second case partner name, description, and task data.
- [x] Participation fee confirmed: 4,000 ₸ per team; first registration week (Nov 23–29) free; Kaspi to +7 708 471 08 15 (Өмірәлі Әмірхан), receipt attached in cabinet.
