# PharmD Scout

A phone-first job search app for U.S. pharmacists and PharmD graduates. It reads full job descriptions on employers' own sites, keeps only fully remote U.S. jobs, and shows the exact wording that proves each one fits. It never uses job boards.

It is set up for 132 employers: insurers, pharmacy benefit managers, drug makers, distributors, health systems, research services and others. The full list is in `config/employers.json`. What has and has not been proven is in `docs/REPORT.md` and on the page's Report tab.

## Free ways to run it

- **GitHub.** Searches by itself about every six hours and gives you a web page that opens on your phone. Your computer can stay off. The page and the code are public. It reads 83 of the 132 employers.
- **Your own computer.** Free, private, and has every feature. It searches only while the computer is on. It may also reach the other 49 employers. That has not been tried yet.

## Run it free on GitHub

GitHub does not charge for this in a public repository. It has been running at https://webbiest-power.github.io/pharmd-scout/ since December 27, 2026. To set up a copy of your own:

1. Make a free account at github.com and create a new repository named `pharmd-scout`. Choose Public.
2. In the repository, open Settings, then Pages. Under "Build and deployment", set Source to "GitHub Actions".
3. Put the code in, one of two ways:
   - With Claude: connect GitHub to Claude, allow this repository, and ask Claude to put the code in it.
   - On a computer: choose "uploading an existing file" and drag in everything from the unzipped folder, including the folder `.github`. A Mac hides that folder until you press Command, Shift and period.
4. The first search starts by itself. If it does not, open Actions, choose "Find jobs" and press "Run workflow".
5. Your page is `https://YOUR-NAME.github.io/pharmd-scout/`. Expect a first list after about 25 minutes. Reading every recent job the first time takes about 8 hours of searching, spread over two or three runs, and the page is updated along the way. Open it on your phone and add it to the home screen.

Good to know:

- Anyone with the address can open the page. It asks search engines not to list it. The only thing it shows about you is your GitHub name in the address.
- The time of the last search is at the top of the page. A job can close between two searches.
- GitHub starts scheduled runs late and leaves many out. Asked every two hours, it searched only every 8 to 10 hours. So since December 29 it is asked every 15 minutes whether a search is due. Most of those runs end within a minute or two.
- Unclear jobs are listed under Sources, but you cannot show or drop them there. On this version everyone can open Sources. A private page needs a server.
- The app keeps what it has read in GitHub's cache. If GitHub clears that, the next searches build it again, and "first seen" dates start over.
- To change the employer list, edit `config/employers.json` on GitHub. A search starts when you save. If one is already running, yours starts after it.
- GitHub pauses the schedule after 60 days without a change to the repository. The page tells you when its list is old and links to the button that starts a search.
- 48 employers post only on Workday's shared site, which asks GitHub's computers to prove they are human. The app does not try to get around that, so on GitHub those employers are not read. One more, Guidehealth, closes its list to scanners. The Sources page names them all.
- GitHub's free pages may not be used to run a business, and GitHub can limit heavy use. If you ever charge for this app, move it to a paid host.

## Run it on your computer

You need Node.js 22 (22.21 or newer), 24 (24.5 or newer) or 26. If your network uses a proxy, the app follows the usual `HTTPS_PROXY` setting.

```
npm ci
cp .env.example .env
npm start
```

Open http://localhost:8080. The first scan starts by itself.

1. First it opens the likeliest jobs at each employer: jobs that say they are remote, what the employer's own search finds for words such as PharmD, or pages with such words in their address. Expect these matches within about 30 minutes.
2. Then it opens every other job from the last 30 days, so jobs those searches miss are found too. The first time this takes about 8 hours, because the app opens about one page a second on each site, and one a second in total on sites run by the same company.

Later scans are much shorter, because unchanged jobs are not opened again. You can stop a scan at any time. The next one continues where it stopped.

Put an email or web address in `CONTACT` in `.env`, so an employer can reach you if a scan causes trouble.

While it runs, a phone on the same Wi-Fi can open it too, at `http://` followed by your computer's network address and `:8080`.

## Run it in Claude

1. In Settings, open Capabilities and turn on internet use for making files. This needs a paid plan.
2. Allow all websites, or add the ones listed under `hosts` in `config/employers.json`.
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

1. Every listed job from the last 30 days is opened, whatever its title or location label. Only jobs clearly outside the U.S. are skipped by label. Several employers are read side by side, but each site gets one request at a time with a pause. Sites run by the same company share one queue. A site that refuses five times in a row, or asks for proof of being human, is left alone until the next scan.
2. Rules read the qualifications and separate role, license and degree. A PharmD is Required, Accepted, Preferred or not named. A generic "advanced degree" does not count.
3. Remote work needs the employer's own words. Hybrid schedules, set office days and sales territories are left out. Travel, working hours, required states, living near an office, the last day to apply and occasional on-site visits are shown on the card.
4. A small language model that runs inside the app looks for unusual wording that means the same thing. It can only send a job to review, never publish it.
5. If you add an API key, Claude reads the jobs that are still unclear. It may only point to sentences that are in the posting. Everything it cannot settle goes to your review list.
6. Before a job is shown, its page is opened to confirm the same requisition, an open application path and no closure notice. A temporary failure hides the job without marking it closed.

Posting dates come from the employer and never move later, even if the employer refreshes the job.

## Add or change an employer

Open Source status, then Edit the employer list. Or edit `config/employers.json`. Each entry is one parent company with one or more career sites. Each site has the careers page, the hosts the app may contact and how to read it. Add `brand` when a site belongs to one part of the company, such as CenterWell at Humana. Job boards are refused.

Ready to use: Workday, Phenom, Greenhouse, Lever, Ashby, SmartRecruiters, Oracle, iCIMS, and careers sites that publish a list of their job pages for search engines. In use: Workday (73 sites), Phenom (27), other careers sites (34), Greenhouse (22), Ashby (3) and SmartRecruiters (1). Every site on the list was checked on December 27, 2026: Workday sites by their robots.txt, the others by reading real jobs from GitHub's computers.

For a Phenom site, `options` needs only its address. For other careers sites it says where the list is, what a job address looks like and, if needed, which facts only the visible page shows. `pages` adds the site's own list pages where the published list stops at a round number, and `words` adds its keyword search. Check an employer's robots.txt and site terms before adding another. The app obeys robots.txt, waits between requests and stops if a site refuses.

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
- Few jobs are posted on weekends and holidays, so "24 hours" and "48 hours" can be empty. The page then says how many jobs of any kind were read from those days, and when the newest one that fits was posted.
- Some sites print a posting day on the page that is older than the one in the data they publish for search engines. The older day counts (`printsDate` in the employer list).
- A scan opens at most 4,000 descriptions per employer. The rest wait for the next scan and the employer is marked partly scanned.
- If an employer changes its site, that source fails and says so on the status page.
- Each scan compares how many jobs a site says it has with how many it showed, where the site gives a total. A list that stops at a round number, such as 500, counts as partly read.
- Walgreens publishes only 500 of its roughly 20,000 jobs. The app adds what the site's own search finds for pharmacy words, so Walgreens always counts as partly read.
- Some employers cannot be read. On GitHub, Centene, Johnson & Johnson, Novartis and Pfizer refuse on their own sites too. Bristol Myers Squibb, Bayer, Teva and Genmab close their job lists to scanners. Walmart's job pages leave out the facts the app needs.
- Labcorp and Novo Nordisk do not give a posting date, so their jobs show only under "First seen".
- No list of employers is complete. A remote job at a company that is not on the list will not show up.
