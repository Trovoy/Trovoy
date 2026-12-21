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

function cleanMessage(raw, maxLen = 88) {
  const firstLine = String(raw || '').split(/\r?\n/)[0].trim().replace(/\s+/g, ' ');
  const truncated = firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1).trimEnd()}…` : firstLine;
  return truncated.replace(/([*_`\[\]<>|])/g, '\\$1');
}

function classifyRhythm(hours) {
  const sumRange = (list) => list.reduce((acc, h) => acc + (hours[h] || 0), 0);
  const buckets = [
    { en: 'night owl · UTC+8', zh: '深夜活跃 · UTC+8', count: sumRange([21, 22, 23, 0, 1, 2]) },
    { en: 'evening · UTC+8', zh: '晚间活跃 · UTC+8', count: sumRange([17, 18, 19, 20]) },
    { en: 'afternoon · UTC+8', zh: '午后活跃 · UTC+8', count: sumRange([12, 13, 14, 15, 16]) },
    { en: 'early bird · UTC+8', zh: '上午活跃 · UTC+8', count: sumRange([6, 7, 8, 9, 10, 11]) },
  ];
  buckets.sort((a, b) => b.count - a.count);
  return buckets[0].count > 0 ? buckets[0] : { en: 'UTC+8', zh: 'UTC+8' };
}

function renderStatsSvg(theme, lang, metrics, hours, rhythm) {
  const dark = theme === 'dark';
  const zh = lang === 'zh';
  const fg = dark ? '#f0f6fc' : '#1f2328';
  const muted = dark ? '#8b949e' : '#656d76';
  const subtle = dark ? '#6e7681' : '#8b949e';
  const line = dark ? '#21262d' : '#eaeef2';
  const barEmpty = dark ? '#21262d' : '#d8dee4';
  const accent = dark ? '#f0f6fc' : '#1f2328';
  const mid = dark ? '#6e7681' : '#8b949e';
  const labelFont = zh
    ? "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', ui-monospace, monospace"
    : 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  const monoFont = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

  const rows = [
    { k: zh ? '公开仓库' : 'public repos', v: String(metrics.publicRepos) },
    { k: zh ? '获得星标' : 'stars earned', v: String(metrics.stars) },
    {
      k: zh ? '近一年提交' : 'commits (1y)',
      v: metrics.commitsYear !== null ? String(metrics.commitsYear) : `${metrics.recentSampled}+`,
    },
    {
      k: zh ? '最长连续' : 'longest streak',
      v:
        metrics.longestStreak !== null
          ? zh
            ? `${metrics.longestStreak} 天`
            : `${metrics.longestStreak} days`
          : String(metrics.activeRepos),
    },
    { k: zh ? '最近推送' : 'last push', v: metrics.lastPush },
  ];

  const rowMarkup = rows
    .map((r, i) => {
      const y = 16 + i * 24;
      const divider = i < rows.length - 1 ? `<line x1="0" y1="${y + 8}" x2="340" y2="${y + 8}" stroke="${line}"/>` : '';
      return `<text x="0" y="${y}" font-family="${labelFont}" fill="${muted}">${r.k}</text><text x="340" y="${y}" text-anchor="end" font-family="${monoFont}" fill="${fg}" font-weight="600">${r.v}</text>${divider}`;
    })
    .join('\n      ');

  const maxH = Math.max(1, ...hours);
  const barsMarkup = hours
    .map((count, h) => {
      const ratio = count / maxH;
      const height = count === 0 ? 3 : Math.max(5, Math.round(ratio * 58));
      const x = h * 14 + 2;
      const fill = count === 0 ? barEmpty : ratio >= 0.55 ? accent : mid;
      const opacity =
        count === 0 ? 0.6 : ratio >= 0.55 ? (0.65 + ratio * 0.35).toFixed(2) : (0.4 + ratio * 0.4).toFixed(2);
      const delay = (h * 0.014).toFixed(3);
      return `<rect class="bar" x="${x}" y="${-height}" width="8" height="${height}" rx="2" fill="${fill}" style="--o:${opacity};animation-delay:${delay}s"/>`;
    })
    .join('\n      ');

  const rhythmTitle = zh ? '写代码节律' : 'coding rhythm';
  const rhythmBadge = zh ? rhythm.zh : rhythm.en;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="128" viewBox="0 0 760 128" role="img" aria-label="${zh ? 'GitHub 概览与 24 小时写代码节律' : 'Troy GitHub summary and 24-hour coding rhythm'}">
  <style>
    @keyframes rise {
      from { transform: scaleY(0.12); opacity: 0; }
      to { transform: scaleY(1); opacity: var(--o, 1); }
    }
    .bar {
      transform-box: fill-box;
      transform-origin: bottom center;
      opacity: var(--o, 1);
      animation: rise 0.45s cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    @media (prefers-reduced-motion: reduce) {
      .bar { animation: none; }
    }
  </style>
  <g transform="translate(10, 4)" font-size="11.5">
      ${rowMarkup}
  </g>
  <g transform="translate(410, 4)">
    <text x="0" y="16" font-family="${labelFont}" font-size="11.5" fill="${muted}">${rhythmTitle}</text>
    <text x="336" y="16" text-anchor="end" font-family="${labelFont}" font-size="11.5" fill="${fg}" font-weight="600">${rhythmBadge}</text>
    <g transform="translate(0, 92)">
      ${barsMarkup}
    </g>
    <g font-family="${monoFont}" font-size="10" fill="${subtle}">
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

  const sampledRepos = nonProfile.slice(0, 10);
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
    .slice(0, 6)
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

  return { activity, metrics, hours, rhythm: classifyRhythm(hours) };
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

const { activity, metrics, hours, rhythm } = await collect();

await fs.mkdir(path.join(root, 'assets'), { recursive: true });
await fs.writeFile(path.join(root, 'assets/stats-v2-light.svg'), renderStatsSvg('light', 'en', metrics, hours, rhythm), 'utf8');
await fs.writeFile(path.join(root, 'assets/stats-v2-dark.svg'), renderStatsSvg('dark', 'en', metrics, hours, rhythm), 'utf8');
await fs.writeFile(path.join(root, 'assets/stats-v2-zh-light.svg'), renderStatsSvg('light', 'zh', metrics, hours, rhythm), 'utf8');
await fs.writeFile(path.join(root, 'assets/stats-v2-zh-dark.svg'), renderStatsSvg('dark', 'zh', metrics, hours, rhythm), 'utf8');

const lines = activity
  .map((it) => `- [**${it.repo}**](${it.url}) — *${it.message}* · [\`${it.date}\`](${it.commitUrl})`)
  .join('\n');

const changedEn = await updateBlock('README.md', lines);
const changedZh = await updateBlock('README.zh-CN.md', lines);

console.log(
  `Refreshed stats (${metrics.publicRepos} repos, ${metrics.stars} stars, ${rhythm.en}) & ${activity.length} activity items | README.md=${changedEn}, README.zh-CN.md=${changedZh}`
);
