import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const owner = process.env.GITHUB_REPOSITORY_OWNER || 'Trovoy';

async function api(route) {
  const response = await fetch(`https://api.github.com${route}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': `${owner}-profile-refresh`,
      ...(process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${route} returned ${response.status}`);
  }
  return response.json();
}

async function graphql(query, variables) {
  if (!process.env.GH_TOKEN) return null;
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': `${owner}-profile-refresh`,
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json();
  if (!response.ok || body.errors) return null;
  return body.data;
}

function formatDay(iso) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function getTaipeiHour(iso) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  return h === 24 ? 0 : h;
}

function cleanMessage(raw, maxLen = 72) {
  const firstLine = String(raw || '').split(/\r?\n/)[0].trim().replace(/\s+/g, ' ');
  const truncated = firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1).trimEnd()}…` : firstLine;
  return truncated.replace(/([*_`\[\]<>|])/g, '\\$1');
}

function classifyRhythm(hours) {
  const sumRange = (list) => list.reduce((acc, h) => acc + (hours[h] || 0), 0);
  const buckets = [
    { label: 'night owl · UTC+8', count: sumRange([21, 22, 23, 0, 1, 2]) },
    { label: 'evening · UTC+8', count: sumRange([17, 18, 19, 20]) },
    { label: 'afternoon · UTC+8', count: sumRange([12, 13, 14, 15, 16]) },
    { label: 'early bird · UTC+8', count: sumRange([6, 7, 8, 9, 10, 11]) },
  ];
  buckets.sort((a, b) => b.count - a.count);
  return buckets[0].count > 0 ? buckets[0].label : 'UTC+8';
}

function renderStatsSvg(theme, metrics, hours, rhythmLabel) {
  const dark = theme === 'dark';
  const fg = dark ? '#e6edf3' : '#1f2328';
  const muted = dark ? '#8b949e' : '#656d76';
  const subtle = dark ? '#6e7681' : '#8b949e';
  const line = dark ? '#21262d' : '#eaeef2';
  const barEmpty = dark ? '#21262d' : '#d8dee4';
  const accent = dark ? '#56b38b' : '#3d8b6c';
  const mid = dark ? '#6e7681' : '#8b949e';

  const rows = [
    { k: 'public repos', v: String(metrics.publicRepos), highlight: false },
    { k: 'stars earned', v: String(metrics.stars), highlight: false },
    { k: 'commits (1y)', v: metrics.commitsYear !== null ? String(metrics.commitsYear) : `${metrics.recentSampled}+`, highlight: false },
    { k: 'longest streak', v: metrics.longestStreak !== null ? `${metrics.longestStreak} days` : `${metrics.activeRepos} repos`, highlight: true },
    { k: 'last push', v: metrics.lastPush, highlight: false },
  ];

  const rowMarkup = rows
    .map((r, i) => {
      const y = 16 + i * 24;
      const divider = i < rows.length - 1 ? `<line x1="0" y1="${y + 8}" x2="340" y2="${y + 8}" stroke="${line}"/>` : '';
      return `<text x="0" y="${y}" fill="${muted}">${r.k}</text><text x="340" y="${y}" text-anchor="end" fill="${r.highlight ? accent : fg}" font-weight="600">${r.v}</text>${divider}`;
    })
    .join('\n      ');

  const maxH = Math.max(1, ...hours);
  const barsMarkup = hours
    .map((count, h) => {
      const ratio = count / maxH;
      const height = count === 0 ? 3 : Math.max(5, Math.round(ratio * 58));
      const x = h * 14 + 2;
      const fill = count === 0 ? barEmpty : ratio >= 0.55 ? accent : mid;
      const opacity = count === 0 ? 0.65 : ratio >= 0.55 ? (0.65 + ratio * 0.35).toFixed(2) : (0.4 + ratio * 0.45).toFixed(2);
      const delay = (h * 0.025).toFixed(2);
      return `<rect class="bar" x="${x}" y="${-height}" width="8" height="${height}" rx="2" fill="${fill}" opacity="${opacity}" style="animation-delay:${delay}s"/>`;
    })
    .join('\n      ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="128" viewBox="0 0 760 128" role="img" aria-label="Troy GitHub summary and 24-hour coding rhythm">
  <style>
    @keyframes rise {
      from { transform: scaleY(0); }
      to { transform: scaleY(1); }
    }
    .bar {
      transform-box: fill-box;
      transform-origin: bottom center;
      animation: rise 0.75s cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
    @media (prefers-reduced-motion: reduce) {
      .bar { animation: none; }
    }
  </style>
  <!-- Left: Minimal Key-Value Ledger -->
  <g transform="translate(10, 4)" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11.5">
      ${rowMarkup}
  </g>
  <!-- Right: 24h Coding Rhythm -->
  <g transform="translate(410, 4)" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace">
    <text x="0" y="16" font-size="11.5" fill="${muted}">coding rhythm</text>
    <text x="336" y="16" text-anchor="end" font-size="11.5" fill="${accent}" font-weight="600">${rhythmLabel}</text>
    <g transform="translate(0, 92)">
      ${barsMarkup}
    </g>
    <g font-size="10" fill="${subtle}">
      <text x="2" y="112">00h</text>
      <text x="86" y="112">06h</text>
      <text x="170" y="112">12h</text>
      <text x="254" y="112">18h</text>
      <text x="336" y="112" text-anchor="end">23h</text>
    </g>
  </g>
</svg>
`;
}

async function collect() {
  const repos = (await api(`/users/${owner}/repos?type=owner&sort=pushed&per_page=100`)).filter(
    (r) => r.private === false && !r.fork && r.owner?.login?.toLowerCase() === owner.toLowerCase()
  );
  const nonProfile = repos
    .filter((r) => !r.archived && r.name.toLowerCase() !== owner.toLowerCase())
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at));

  if (!nonProfile.length) {
    throw new Error('No active public repositories found.');
  }

  // Fetch recent commits across up to 8 most recently pushed repos for activity list + 24h rhythm
  const sampledRepos = nonProfile.slice(0, 8);
  const commitLists = await Promise.all(
    sampledRepos.map(async (repo) => {
      try {
        const list = await api(`/repos/${owner}/${repo.name}/commits?per_page=30`);
        return { repo, commits: Array.isArray(list) ? list : [] };
      } catch {
        return { repo, commits: [] };
      }
    })
  );

  const activity = commitLists
    .filter((entry) => entry.commits.length > 0)
    .slice(0, 3)
    .map(({ repo, commits }) => {
      const last = commits[0];
      return {
        repo: repo.name,
        url: repo.html_url,
        commitUrl: last.html_url,
        date: formatDay(last.commit.author.date),
        message: cleanMessage(last.commit.message),
      };
    });

  const hours = Array(24).fill(0);
  let recentSampled = 0;
  for (const { commits } of commitLists) {
    for (const c of commits) {
      const authorLogin = c.author?.login?.toLowerCase();
      if (authorLogin && authorLogin !== owner.toLowerCase()) continue;
      const dateStr = c.commit?.author?.date;
      if (!dateStr) continue;
      hours[getTaipeiHour(dateStr)] += 1;
      recentSampled += 1;
    }
  }

  // Optional GraphQL calendar stats (available in GitHub Actions via GH_TOKEN)
  let commitsYear = null;
  let longestStreak = null;
  const cal = await graphql(
    'query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}',
    { login: owner }
  );
  if (cal?.user?.contributionsCollection?.contributionCalendar) {
    const calendar = cal.user.contributionsCollection.contributionCalendar;
    commitsYear = calendar.totalContributions;
    const days = calendar.weeks.flatMap((w) => w.contributionDays);
    let longest = 0;
    let run = 0;
    for (const d of days) {
      run = d.contributionCount > 0 ? run + 1 : 0;
      if (run > longest) longest = run;
    }
    longestStreak = longest;
  }

  const metrics = {
    publicRepos: nonProfile.length,
    stars: repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0),
    commitsYear,
    longestStreak,
    recentSampled,
    activeRepos: nonProfile.length,
    lastPush: activity[0]?.date || formatDay(nonProfile[0].pushed_at),
  };

  return { activity, metrics, hours, rhythmLabel: classifyRhythm(hours) };
}

async function updateBlock(fileName, content) {
  const filePath = path.join(root, fileName);
  const original = await fs.readFile(filePath, 'utf8');
  const pattern = /(<!-- ACTIVITY:START -->\r?\n)([\s\S]*?)(\r?\n<!-- ACTIVITY:END -->)/;
  if (!pattern.test(original)) {
    throw new Error(`Missing <!-- ACTIVITY:START --> / <!-- ACTIVITY:END --> markers in ${fileName}`);
  }
  const updated = original.replace(pattern, `$1${content}$3`);
  if (updated !== original) {
    await fs.writeFile(filePath, updated, 'utf8');
    return true;
  }
  return false;
}

const { activity, metrics, hours, rhythmLabel } = await collect();

await fs.mkdir(path.join(root, 'assets'), { recursive: true });
await fs.writeFile(path.join(root, 'assets/stats-light.svg'), renderStatsSvg('light', metrics, hours, rhythmLabel), 'utf8');
await fs.writeFile(path.join(root, 'assets/stats-dark.svg'), renderStatsSvg('dark', metrics, hours, rhythmLabel), 'utf8');

const lines = activity
  .map((it) => `- [**${it.repo}**](${it.url}) — *${it.message}* · [\`${it.date}\`](${it.commitUrl})`)
  .join('\n');

const changedEn = await updateBlock('README.md', lines);
const changedZh = await updateBlock('README.zh-CN.md', lines);

console.log(
  `Refreshed stats (${metrics.publicRepos} repos, ${metrics.stars} stars, ${rhythmLabel}) & activity (${activity.map((i) => i.repo).join(', ')}) | README.md=${changedEn}, README.zh-CN.md=${changedZh}`
);
