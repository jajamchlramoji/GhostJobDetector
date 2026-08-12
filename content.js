/**
 * Ghost Job Detector — Indeed
 *
 * Heuristic-based, zero-backend. Everything runs client-side using
 * chrome.storage.local as the only persistence.
 *
 * IMPORTANT: Indeed's DOM structure and CSS class names change often and
 * are frequently obfuscated (e.g. "css-abc123"). The selectors below are
 * written defensively (multiple fallbacks + text-pattern scanning instead
 * of relying on exact classnames) but you WILL likely need to open devtools
 * and adjust SELECTORS if badges stop appearing. Set DEBUG = true below to
 * get console logging of what was found.
 */

const DEBUG = true;

function log(...args) {
  if (DEBUG) console.log("[GhostJobDetector]", ...args);
}

// ---------- Config ----------

const SELECTORS = {
  // Where the job title lives (used both to extract text context and as
  // the anchor point to inject the badge next to).
  title: [
    '[data-testid="jobsearch-JobInfoHeader-title"]',
    ".jobsearch-JobInfoHeader-title",
    "h1.icl-u-xs-mb--xs",
    "h1",
  ],
  // Containers likely to hold the "Posted X days ago" / "Employer active" text.
  metaContainers: [
    '[data-testid="jobsearch-JobMetadataFooter"]',
    ".jobsearch-JobMetadataFooter",
    "#jobsearch-ViewjobPaneWrapper",
    ".jobsearch-JobComponent",
  ],
  description: [
    "#jobDescriptionText",
    '[data-testid="jobsearch-jobDescriptionText"]',
  ],
};

// Phrases that commonly show up in pipeline-building / evergreen listings.
const BOILERPLATE_PATTERNS = [
  /always accepting applications/i,
  /talent pool/i,
  /talent pipeline/i,
  /future opportunit/i,
  /may not be actively hiring/i,
  /keep (your )?resume on file/i,
  /evergreen/i,
  /large pool of candidates/i,
];

// How much a repost has to "roll back" the displayed days-posted counter
// (relative to what we'd expect given elapsed real time) before we call it
// a likely clock-reset repost.
const REPOST_RESET_THRESHOLD_DAYS = 5;

// ---------- Parsing helpers ----------

function parseDaysPosted(text) {
  if (!text) return null;
  if (/just posted|posted today|active today/i.test(text)) return 0;
  if (/yesterday/i.test(text)) return 1;
  const rangeMatch = text.match(/(\d+)\+?\s*days?\s*ago/i);
  if (rangeMatch) return parseInt(rangeMatch[1], 10);
  const activeMatch = text.match(/active\s+(\d+)\+?\s*days?\s*ago/i);
  if (activeMatch) return parseInt(activeMatch[1], 10);
  return null;
}

function findFirstMatch(selectorList) {
  for (const sel of selectorList) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function extractDaysPosted() {
  // Try the narrow, likely-correct containers first.
  for (const sel of SELECTORS.metaContainers) {
    const el = document.querySelector(sel);
    if (el) {
      const days = parseDaysPosted(el.innerText);
      if (days !== null) return days;
    }
  }
  // Fallback: scan the whole page text (slower but robust to markup changes).
  const days = parseDaysPosted(document.body.innerText);
  return days;
}

function extractDescriptionText() {
  const el = findFirstMatch(SELECTORS.description);
  return el ? el.innerText : "";
}

function extractJobId() {
  const url = new URL(window.location.href);
  const jk = url.searchParams.get("jk");
  if (jk) return jk;
  // Some Indeed layouts encode the id in the path instead of a query param.
  const pathMatch = window.location.pathname.match(/\/viewjob\/([a-zA-Z0-9]+)/);
  return pathMatch ? pathMatch[1] : window.location.href;
}

function countBoilerplateHits(text) {
  if (!text) return 0;
  return BOILERPLATE_PATTERNS.reduce(
    (count, pattern) => count + (pattern.test(text) ? 1 : 0),
    0
  );
}

// ---------- Storage / repost detection ----------

function getStored(jobId) {
  return new Promise((resolve) => {
    chrome.storage.local.get([jobId], (result) => resolve(result[jobId] || null));
  });
}

function setStored(jobId, record) {
  chrome.storage.local.set({ [jobId]: record });
}

async function checkRepost(jobId, daysPosted) {
  if (daysPosted === null) return { isRepost: false, record: null };

  const now = Date.now();
  const existing = await getStored(jobId);

  if (!existing) {
    const record = {
      firstSeenAt: now,
      firstSeenDaysPosted: daysPosted,
      lastSeenAt: now,
      lastSeenDaysPosted: daysPosted,
      timesSeen: 1,
    };
    setStored(jobId, record);
    return { isRepost: false, record };
  }

  const elapsedDays = (now - existing.firstSeenAt) / (1000 * 60 * 60 * 24);
  const expectedDaysPostedNow = existing.firstSeenDaysPosted + elapsedDays;
  const isRepost =
    expectedDaysPostedNow - daysPosted > REPOST_RESET_THRESHOLD_DAYS;

  const updated = {
    ...existing,
    lastSeenAt: now,
    lastSeenDaysPosted: daysPosted,
    timesSeen: (existing.timesSeen || 1) + 1,
  };
  setStored(jobId, updated);

  return { isRepost, record: updated };
}

// ---------- Scoring ----------

function scoreListing({ daysPosted, isRepost, boilerplateHits }) {
  let score = 0;
  const reasons = [];

  if (daysPosted !== null) {
    if (daysPosted > 90) {
      score += 4;
      reasons.push(`Posted ${daysPosted} days ago (very stale, >90d)`);
    } else if (daysPosted > 30) {
      score += 2;
      reasons.push(`Posted ${daysPosted} days ago (stale, >30d)`);
    } else if (daysPosted > 14) {
      score += 1;
      reasons.push(`Posted ${daysPosted} days ago`);
    }
  } else {
    reasons.push("Couldn't detect a posted date (informational only)");
  }

  if (isRepost) {
    score += 3;
    reasons.push("Posted-date counter appears to have been reset (likely repost)");
  }

  if (boilerplateHits > 0) {
    const capped = Math.min(boilerplateHits, 3);
    score += capped;
    reasons.push(
      `${boilerplateHits} pipeline/evergreen-style phrase(s) found in description`
    );
  }

  let level = "low";
  if (score >= 6) level = "high";
  else if (score >= 3) level = "medium";

  return { score, level, reasons };
}

// ---------- UI ----------

function removeExistingBadge() {
  const existing = document.getElementById("ghost-job-badge-root");
  if (existing) existing.remove();
}

function renderBadge({ level, score, reasons }) {
  removeExistingBadge();

  const titleEl = findFirstMatch(SELECTORS.title);
  if (!titleEl) {
    log("Could not find a title element to anchor the badge to.");
    return;
  }

  const labelMap = {
    low: "Low ghost-job risk",
    medium: "Medium ghost-job risk",
    high: "High ghost-job risk",
  };

  const wrapper = document.createElement("span");
  wrapper.id = "ghost-job-badge-root";
  wrapper.className = `gjd-badge gjd-badge--${level}`;
  wrapper.textContent = `${labelMap[level]} (${score})`;

  const tooltip = document.createElement("div");
  tooltip.className = "gjd-tooltip";
  const list = document.createElement("ul");
  reasons.forEach((r) => {
    const li = document.createElement("li");
    li.textContent = r;
    list.appendChild(li);
  });
  tooltip.appendChild(list);
  wrapper.appendChild(tooltip);

  titleEl.insertAdjacentElement("afterend", wrapper);
}

// ---------- Orchestration ----------

let lastAnalyzedHref = null;
let debounceTimer = null;

async function analyzeCurrentJob() {
  const titleEl = findFirstMatch(SELECTORS.title);
  if (!titleEl) {
    log("No title element found yet, skipping this pass.");
    return;
  }

  const jobId = extractJobId();
  const daysPosted = extractDaysPosted();
  const descriptionText = extractDescriptionText();
  const boilerplateHits = countBoilerplateHits(descriptionText);
  const { isRepost, record } = await checkRepost(jobId, daysPosted);

  const result = scoreListing({ daysPosted, isRepost, boilerplateHits });

  log("Analysis:", {
    jobId,
    daysPosted,
    isRepost,
    boilerplateHits,
    record,
    result,
  });

  renderBadge(result);
  lastAnalyzedHref = window.location.href;
}

function scheduleAnalysis() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    if (window.location.href !== lastAnalyzedHref) {
      analyzeCurrentJob();
    } else {
      // Same URL but content may have re-rendered (SPA panel swap without
      // a URL change in some Indeed layouts) — re-check if badge is missing.
      if (!document.getElementById("ghost-job-badge-root")) {
        analyzeCurrentJob();
      }
    }
  }, 400);
}

const observer = new MutationObserver(() => scheduleAnalysis());
observer.observe(document.body, { childList: true, subtree: true });

// Also poll for SPA route changes that MutationObserver might miss.
setInterval(() => {
  if (window.location.href !== lastAnalyzedHref) scheduleAnalysis();
}, 1000);

// Initial run.
scheduleAnalysis();
