# jobhunt

A job search assistant that anyone can run on their own computer. Upload your resume once, and it:

1. **Finds jobs** from LinkedIn (read as a logged-out visitor, slowly, never with your account) and from LinkedIn job alert emails you import.
2. **Finds the real posting** on the company's own careers site or ATS (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday or a company page). You apply there, never through LinkedIn Easy Apply.
3. **Scores each job** against your profile with Claude: skills, seniority, location, salary, and the industries you want more or less of. You see why it fits and where you fall short.
4. **Quick apply.** Reads the real application form on the company's site, and Claude drafts every answer from your profile, with written answers tailored to that job. You get a preview of exactly what will be sent and can edit anything. Questions it can't answer honestly (sponsorship, start date...) are flagged for you.
5. **Send.** Only when you press Send: a visible Chrome or Edge window opens, fills the form, attaches your resume and submits. If the site asks for a CAPTCHA or something looks off, it stops and leaves the window open for you to finish. It never solves CAPTCHAs, and sites that need an account (Workday and similar) are left for you to apply on directly.
6. **Tracks every application** on the home page with its status.

## Run it

Needs Node.js 22 or later and Google Chrome or Microsoft Edge (used for reading forms and sending).

```bash
npm install
cp .env.example .env   # then add your Claude API key (or run `ant auth login` and leave it empty)
npm run dev            # open http://localhost:3000
```

Then:
1. **Profile:** upload your resume, check what it read, and fill in what you're looking for.
2. **Sources:** add one or more LinkedIn searches (for example "audio software engineer" in "Miami, Florida") and press Run. You can also paste a LinkedIn alert email or a single job link.
3. **Jobs:** review the jobs that fit and press **Quick apply**. Check the preview, fix anything, press **Send**, then move to the next one.

Your data stays in `data/jobhunt.db` on your machine.

## How it stays polite

- LinkedIn: no login and no cookies, at least ~4 seconds between requests, past 24 hours only, at most a few pages per search. LinkedIn's terms don't allow automated access, so it may be throttled; alert emails are the backup.
- Company boards are read through the public feeds the ATS vendors publish for career pages.
- Nothing is ever submitted without you pressing Send.
- Daily cap (default 15 in 24 hours), at least 3 minutes between sends, and at most 2 applications to the same company in 30 days. Change the first two with `JOBHUNT_DAILY_CAP` and `JOBHUNT_MIN_GAP_MINUTES`.
- Set `JOBHUNT_SUBMIT_MODE=manual` to have Send fill the form and leave the final submit click to you.

## Development

```bash
npm test          # unit tests (parsers, ATS detection, title matching)
npm run typecheck
npm run lint
```

Layout:
- `src/lib/sources/linkedin.ts` LinkedIn search, posting and alert email parsing
- `src/lib/ats/` ATS detection, public board readers, and matching a listing to its company posting
- `src/lib/profile.ts` resume parsing into a profile
- `src/lib/match.ts` fit scoring
- `src/lib/apply/` reading real forms, drafting answers, filling and sending, pacing rules
- `src/lib/pipeline.ts` find, resolve, store and score
- `src/lib/db.ts` SQLite schema (one profile per install today; tables carry `profile_id` for a hosted version)

The data model already allows open-ended posts (Reddit, X, forums) through `listings.kind = 'post'`, `listings.scam_score`, and `applications.channel` for reaching out to a poster instead of filling a form.
