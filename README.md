# Ghost Job Detector — Indeed (weekend build)

A zero-backend Chrome extension that flags Indeed job listings showing signs
of being "ghost jobs" — reposted to reset the clock, stale, or full of
pipeline/evergreen boilerplate.

## Load it

1. Open `chrome://extensions`
2. Toggle **Developer mode** on (top right)
3. Click **Load unpacked** and select this `ghost-job-detector` folder
4. Go to any Indeed job listing (`indeed.com/viewjob?jk=...`) — a small
   badge should appear under the job title. Hover it for the breakdown.

## How the score works

Everything is a simple additive heuristic, no ML:

- **Days posted**: >90 days = +4, >30 days = +2, >14 days = +1
- **Repost detection**: if the "posted X days ago" counter is lower than
  what elapsed real time would predict (based on the first time *you*
  visited that listing), it's flagged as a likely clock-reset repost = +3.
  This only works for listings you've personally revisited — there's no
  shared backend, so it can't catch reposts on a listing you're seeing for
  the first time.
- **Boilerplate phrases**: description text scanned for phrases like
  "talent pool," "future opportunities," "always accepting applications" —
  each hit adds up to +3 total.

Score ≥6 = high risk (red), ≥3 = medium (yellow), else low (green).

## Known limitations (real talk)

- **Indeed's DOM changes often** and uses obfuscated class names. The
  selectors in `content.js` are defensive (multiple fallbacks + text
  scanning) but may still break. Set `DEBUG = true` (already on by
  default) and check the console for `[GhostJobDetector]` logs to see
  what it's finding.
- **No cross-user data.** Repost detection only works on listings *you*
  personally revisit while the extension is installed — it can't tell you
  a listing was reposted before you ever saw it.
- **Applicant count isn't used** — unlike LinkedIn, Indeed doesn't
  reliably surface applicant counts, so that signal from the original plan
  was dropped for this version.
- **Heuristics, not proof.** A high score means "worth being skeptical,"
  not "definitely fake." Treat it as a prioritization signal, not a verdict.

## If the badge doesn't show up

Open devtools console on the job page and look for `[GhostJobDetector]`
logs — it'll tell you whether it found a title element, and what (if
anything) it parsed for days-posted. Most likely fix is updating the
`SELECTORS.title` or `SELECTORS.metaContainers` arrays in `content.js` to
match Indeed's current markup — right-click the "Posted X days ago" text
on the actual page → Inspect → grab whatever container wraps it.
