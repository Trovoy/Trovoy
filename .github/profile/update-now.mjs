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

function formatDay(iso) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function cleanMessage(raw, maxLen = 76) {
  const firstLine = String(raw || '').split(/\r?\n/)[0].trim().replace(/\s+/g, ' ');
  const safe = firstLine.replace(/([*_`\[\]<>|])/g, '\\$1');
  if (firstLine.length <= maxLen) return safe;
  const sliced = firstLine.slice(0, maxLen - 1).trimEnd().replace(/([*_`\[\]<>|])/g, '\\$1');
  return `${sliced}…`;
}

async function fetchLatestPublicCommit() {
  const repos = await api(`/users/${owner}/repos?type=owner&sort=pushed&per_page=30`);
  const active = repos
    .filter(
      (r) =>
        r.private === false &&
        !r.fork &&
        !r.archived &&
        r.owner?.login?.toLowerCase() === owner.toLowerCase() &&
        r.name.toLowerCase() !== owner.toLowerCase()
    )
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))[0];

  if (!active) {
    throw new Error('No active public repository found.');
  }

  const commits = await api(`/repos/${owner}/${active.name}/commits?per_page=1`);
  const last = commits[0];
  if (!last) {
    throw new Error(`No commits found in ${active.name}.`);
  }

  return {
    repo: active.name,
    url: active.html_url,
    commitUrl: last.html_url,
    date: formatDay(last.commit.author.date),
    message: cleanMessage(last.commit.message),
  };
}

async function updateBlock(fileName, line) {
  const filePath = path.join(root, fileName);
  const original = await fs.readFile(filePath, 'utf8');
  const pattern = /(<!-- NOW:START -->\r?\n)([\s\S]*?)(\r?\n<!-- NOW:END -->)/;
  if (!pattern.test(original)) {
    throw new Error(`Missing <!-- NOW:START --> / <!-- NOW:END --> markers in ${fileName}`);
  }
  const updated = original.replace(pattern, `$1${line}$3`);
  if (updated !== original) {
    await fs.writeFile(filePath, updated, 'utf8');
    return true;
  }
  return false;
}

const now = await fetchLatestPublicCommit();
const enLine = `Working on [${now.repo}](${now.url}) — *${now.message}* · [\`${now.date}\`](${now.commitUrl})`;
const zhLine = `正在折腾 [${now.repo}](${now.url}) — *${now.message}* · [\`${now.date}\`](${now.commitUrl})`;

const changedEn = await updateBlock('README.md', enLine);
const changedZh = await updateBlock('README.zh-CN.md', zhLine);

console.log(
  `Now: ${now.repo} (${now.date}) | updated README.md=${changedEn}, README.zh-CN.md=${changedZh}`
);
