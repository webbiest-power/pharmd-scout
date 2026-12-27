# PharmD Scout

A phone-first job search app for U.S. pharmacists and PharmD graduates. It reads full job descriptions on employers' own sites, keeps only fully remote U.S. jobs, and shows the exact wording that proves each one fits. It never uses job boards.

It is set up for 101 employers: insurers, pharmacy benefit managers, drug makers, distributors, health systems, research services and others. The full list is in `config/employers.json`. What has and has not been proven is in `docs/REPORT.md`.

## Free ways to run it

- **GitHub.** Runs by itself four times a day and gives you a web page that opens on your phone. Your computer can stay off. The page and the code are public.
- **Your own computer.** Free, private, and has every feature. It searches only while the computer is on.

## Run it free on GitHub

GitHub does not charge for this in a public repository. Written and rehearsed, but not yet run on GitHub itself.

1. Make a free account at github.com and create a new repository named `pharmd-scout`. Choose Public.
2. In the repository, open Settings, then Pages. Under "Build and deployment", set Source to "GitHub Actions".
3. Put the code in, one of two ways:
   - With Claude: connect GitHub to Claude, allow this repository, and ask Claude to put the code in it.
   - On a computer: choose "uploading an existing file" and drag in everything from the unzipped folder, including the folder `.github`. A Mac hides that folder until you press Command, Shift and period.
4. The first search starts by itself. If it does not, open Actions, choose "Find jobs" and press "Run workflow".
5. Your page is `https://YOUR-NAME.github.io/pharmd-scout/`. Expect a first list after about 25 minutes and the full one within a few hours. Open it on your phone and add it to the home screen.

Good to know:

- Anyone with the address can open the page. It asks search engines not to list it. The only thing it shows about you is your GitHub name in the address.
- Unclear jobs are listed under Sources, but you cannot show or drop them there.
- To change the employer list, edit `config/employers.json` on GitHub. A search starts when you save.
- GitHub pauses the schedule after 60 days without a change to the repository. The page tells you when its list is old and links to the button that starts a search.
- Some employers may refuse GitHub's computers. The Sources page says which.
- GitHub's free pages may not be used to run a business, and GitHub can limit heavy use. If you ever charge for this app, move it to a paid host.

## Run it on your computer

You need Node.js 22 (22.21 or newer), 24 (24.5 or newer) or 26. If your network uses a proxy, the app follows the usual `HTTPS_PROXY` setting.

```
npm ci
cp .env.example .env
npm start
```

Open http://localhost:8080. The first scan starts by itself.

1. First it asks each employer's own job search for words such as PharmD and pharmacist, and opens what comes back. Expect most likely matches within 10 to 20 minutes.
2. Then it reads every employer's whole list, so jobs those searches miss are found too. Expect 1 to 3 hours the first time.

Those times are estimates from the app's own waiting rules and a test with made-up jobs, not from a live scan. Later scans are much shorter, because unchanged jobs are not opened again. You can stop a scan at any time. The next one continues where it stopped.

Put an email or web address in `CONTACT` in `.env`, so an employer can reach you if a scan causes trouble.

While it runs, a phone on the same Wi-Fi can open it too, at `http://` followed by your computer's network address and `:8080`.

## Run it in Claude

1. In Settings, open Capabilities and turn on internet use for making files. This needs a paid plan.
2. Add these allowed websites: `*.myworkdayjobs.com`, `*.greenhouse.io`, `*.ashbyhq.com`, `*.smartrecruiters.com` and `careers.unitedhealthgroup.com`.
3. Start a new chat, attach this project's zip file and ask: "Run a live scan with PharmD Scout and show me every job that fits."

For whoever runs it: `npm ci`, then `npm run scan` in the background. If it is cut off, run it again and it continues. `npm run cli -- jobs --days 30` lists the matches at any point, and `npm run preview` builds a page with them.

## Commands

```
npm start                              app and scheduled scans together
npm run worker                         scheduled scans only
npm run scan                           scan every employer now
npm run scan -- --source prime-workday scan one employer
npm run scan -- --minutes 20           stop after 20 minutes, the same command continues
npm run site                           build the free web page in the folder site
npm run cli -- status                  last scan of each employer
npm run cli -- jobs --days 30          matches with links
npm run cli -- review                  jobs that need a person to decide
npm run cli -- audit-facts audit/facts.json
                                       compare pay and location with an answer list
npm test                               automated tests
npm run typecheck                      check the code for type errors
npm run cli                            every other command
```

## Put it on a paid server

Only needed if you want every feature online, such as approving unclear jobs from your phone. Written for Render, not yet tried there.

1. Put this folder in a private GitHub repository.
2. In Render, choose New, then Blueprint, and pick the repository. `render.yaml` sets up one server with 2 GB of memory and a permanent disk.
3. Fill in `CONTACT`. Leave `ANTHROPIC_API_KEY` empty unless you want AI review.
4. When it is live, open the address Render gives you. Your password for the private page is `ADMIN_TOKEN`, under Environment in Render.
5. On your phone, open the address and add it to the home screen.

Any host that runs a Docker container with a permanent disk works too. Keep it to one copy of the app, because the database is a single file.

## Monthly cost

Prices checked on December 27, 2026.

- GitHub or your own computer: $0.
- On a paid server, five employers: about $7.35. Server $7, 1 GB of disk $0.25, AI review about $0.10.
- On a paid server, about 100 employers, as set up now: about $28. Larger server $25, 5 GB of disk $1.25, AI review about $2.

Assumptions: Render's Hobby workspace, one server that is always on, light personal traffic, and 300 or 6,000 unclear jobs a month sent to Claude Haiku 5.5 at about 2,500 tokens in and 150 out. Without an API key the AI cost is zero and unclear jobs wait for you. A custom domain is extra. The larger server is for memory: two tests with up to 49,000 made-up jobs used 332 and 452 MB, and the database reached 316 MB.

Sources: https://render.com/pricing and https://platform.claude.com/docs/en/about-claude/pricing

## How it decides

1. Every listed job from the last 30 days is opened, whatever its title or location label. Only jobs clearly outside the U.S. are skipped by label. Eight employers are read side by side, but each hiring system gets one request at a time with a pause.
2. Rules read the qualifications and separate role, license and degree. A PharmD is Required, Accepted, Preferred or not named. A generic "advanced degree" does not count.
3. Remote work needs the employer's own words. Hybrid schedules, set office days and sales territories are left out. Travel, working hours, required states, living near an office and occasional on-site visits are shown as warnings.
4. A small language model that runs inside the app looks for unusual wording that means the same thing. It can only send a job to review, never publish it.
5. If you add an API key, Claude reads the jobs that are still unclear. It may only point to sentences that are in the posting. Everything it cannot settle goes to your review list.
6. Before a job is shown, its page is opened to confirm the same requisition, an open application path and no closure notice. A temporary failure hides the job without marking it closed.

Posting dates come from the employer and never move later, even if the employer refreshes the job.

## Add or change an employer

Open Source status, then Edit the employer list. Or edit `config/employers.json`. Each entry is one parent company with one or more career sites. Each site has the careers page, the hosts the app may contact and how to read it. Add `brand` when a site belongs to one part of the company, such as CenterWell at Humana. Job boards are refused.

Ready to use: Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Oracle, iCIMS, and career sites that publish a sitemap. Workday (106 sites), Greenhouse (22), Ashby (3), SmartRecruiters (1) and UnitedHealth Group's site are in use. Only Workday and UnitedHealth Group's site have been compared with full real postings so far. Every site on the list was checked on December 27, 2026: Workday sites by their robots.txt, the others by opening the public job feed. Check an employer's robots.txt and site terms before adding another. The app obeys robots.txt, waits between requests and stops if a site refuses.

## API

- `GET /api/jobs` returns jobs. Filters: `q`, `view` (all, hidden, eligible, pharmacist), `days` (1, 2, 7, 30), `state`, `licensedIn`, `license`, `degrees`, `types`, `payMin`, `payUnlisted`, `hideTitle`, `seen`.
- `GET /api/meta` returns the last scan, the employers and how many jobs the last 30 days hold.
- `/api/owner/...` is private: status, manual scan, review decisions and the employer list. Send `Authorization: Bearer <ADMIN_TOKEN>` or sign in on the status page.

## Database

One SQLite file. The full schema, with comments, is `db/schema.sql`.

- `employers`, `sources`: who is scanned and how.
- `scans`, `source_scans`: every scan, with counts, failures and coverage for each employer.
- `listings`: every job an employer listed, including the ones not opened and why.
- `postings`, `posting_variants`: one row per job, with location copies merged into it.
- `classifications`, `reviews`: the decision, its evidence and any human decision.
- `link_checks`: each test of an Apply link.

## Known limits

- Employers give a date, not a time, so "24 hours" means today or yesterday.
- A scan opens at most 4,000 descriptions per employer. The rest wait for the next scan and the employer is marked partly scanned.
- If an employer changes its site, that source fails and says so on the status page.
- Some employers could not be added. Thermo Fisher and Genmab close their job lists to scanners. Takeda, Walmart and Navitus use addresses that could not be confirmed.
- No list of employers is complete. A remote job at a company that is not on the list will not show up.
