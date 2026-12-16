# jobhunt

A job search assistant that anyone can run on their own computer. Tell it what you want (type or talk), add a resume if you have one, and it:

1. **Finds jobs** straight from company job boards (Greenhouse, Lever, Ashby, Workable, SmartRecruiters) for companies that fit you, plus LinkedIn (read as a logged-out visitor, slowly, never with your account) and LinkedIn job alert emails you import.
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

Then tell it what you're after in your own words, typed or spoken ("Python dev, want music tech not finance, $120K+, hybrid, Tampa or New York"), and add a resume if you have one. No resume? It writes one from what you said. That's all the setup. The app:
- builds your profile, picks companies to check and plans LinkedIn searches from it,
- searches, skips obvious mismatches, finds each job on the company's own site and scores it,
- shows progress on **Jobs**, where matches appear as they're scored (a full run takes 10 to 15 minutes because LinkedIn is read slowly),
- runs again by itself once a day while the app is open.

**Home** shows your profile, your best new matches, how your applications are going and every application's status. **Apply** walks you through your matches one at a time: draft, check, Send, next. Each person can have several **career tracks** (say "Software engineer, music tech" and "Photographer"), each with its own resume, searches and applications; switch from the menu at the top right. **Where we look** is optional: add companies, searches, alert emails or single links there.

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
