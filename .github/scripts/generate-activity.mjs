import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'ImComy';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const OUTPUT_DIR = process.env.OUTPUT_DIR || 'assets';
const EXCLUDED_REPOS = new Set(
  (
    process.env.EXCLUDE_REPOS ||
    'LowEnd-PC-Bloodborne,BloodBorne-Port,FuckDeleteIt,UniversalScalers-Vulkan,dataStructures,we-re-balling,-school-project'
  )
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);

const THEME = {
  bgCard: '#0d1117',
  bgInner: '#161b22',
  bgPill: '#1c2128',
  border: '#30363d',
  divider: '#21262d',
  textPrimary: '#e6edf3',
  textSecondary: '#8b949e',
  textMuted: '#6e7681',
  heatLevels: ['#1b2129', '#0e4429', '#006d32', '#26a641', '#39d353'],
  impactColors: {
    stars: ['#523a02', '#8e6504', '#bb8009', '#d29922', '#e3b341'],
    forks: ['#0c2d6b', '#1158c7', '#1f6feb', '#388bfd', '#58a6ff'],
    prs: ['#3c1e70', '#5e35b1', '#8250df', '#8957e5', '#a371f7'],
    issues: ['#5a1e02', '#9e380e', '#da5b26', '#f0883e', '#ffa657'],
    contributed: ['#0e4429', '#006d32', '#238636', '#2ea043', '#3fb950'],
  },
};

const LINGUIST_COLORS = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572A5',
  'C++': '#f34b7d',
  'C#': '#178600',
  C: '#555555',
  HTML: '#e34c26',
  CSS: '#563d7c',
  SCSS: '#c6538c',
  Shell: '#89e051',
  Dart: '#00B4AB',
  Go: '#00ADD8',
  Rust: '#dea584',
  Java: '#b07219',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  PHP: '#4F5D95',
  Ruby: '#701516',
  Kotlin: '#A97BFF',
  Swift: '#F05138',
};

const FALLBACK_LANG_COLORS = ['#58a6ff', '#3fb950', '#d29922', '#a371f7', '#f78166'];

const SVG_STYLE = `
  <style>
    text {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
    }
    .sans {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    }
  </style>
`;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatCompact(n) {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}

function formatShortDate(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate + 'T00:00:00Z');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

function wrapSvg(width, height, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">
${SVG_STYLE}
${body}
</svg>
`;
}

async function fetchGraphQL(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'github-activity-svg-generator',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function getDataViaGraphQL() {
  const baseQuery = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          contributionYears
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                weekday
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes {
            name
            stargazerCount
            forkCount
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
        repositoriesContributedTo(first: 1, contributionTypes: [COMMIT, PULL_REQUEST, ISSUE, REPOSITORY]) {
          totalCount
        }
        pullRequests {
          totalCount
        }
        issues {
          totalCount
        }
      }
    }
  `;

  const data = await fetchGraphQL(baseQuery, { login: USERNAME });
  const user = data.user;
  const years = user.contributionsCollection.contributionYears || [];

  let lifetimeContributions = 0;
  const allDaysMap = new Map();

  if (years.length > 0) {
    const yearAliases = years
      .map(
        (yr) => `
      y${yr}: contributionsCollection(from: "${yr}-01-01T00:00:00Z", to: "${yr}-12-31T23:59:59Z") {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }`
      )
      .join('\n');

    const yearlyData = await fetchGraphQL(
      `query($login: String!) { user(login: $login) { ${yearAliases} } }`,
      { login: USERNAME }
    );

    for (const yr of years) {
      const cal = yearlyData.user[`y${yr}`]?.contributionCalendar;
      if (!cal) continue;
      lifetimeContributions += cal.totalContributions || 0;
      for (const w of cal.weeks) {
        for (const d of w.contributionDays) {
          allDaysMap.set(d.date, Math.max(allDaysMap.get(d.date) || 0, d.contributionCount));
        }
      }
    }
  } else {
    lifetimeContributions = user.contributionsCollection.contributionCalendar.totalContributions;
  }

  let stars = 0;
  let forks = 0;
  const langMap = new Map();
  for (const repo of user.repositories.nodes) {
    stars += repo.stargazerCount || 0;
    forks += repo.forkCount || 0;
    if (EXCLUDED_REPOS.has(repo.name.toLowerCase())) continue;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const existing = langMap.get(name) || { bytes: 0, color: edge.node.color };
      existing.bytes += edge.size;
      if (!existing.color && edge.node.color) existing.color = edge.node.color;
      langMap.set(name, existing);
    }
  }

  const weeks = user.contributionsCollection.contributionCalendar.weeks.map((w) =>
    w.contributionDays.map((d) => ({
      date: d.date,
      count: d.contributionCount,
      weekday: d.weekday,
    }))
  );

  const flatWeeks = weeks.flat();
  const maxDate = flatWeeks.length ? flatWeeks[flatWeeks.length - 1].date : '';
  const allDays = [...allDaysMap.entries()]
    .filter(([date]) => !maxDate || date <= maxDate)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  return {
    impact: {
      stars,
      forks,
      prs: user.pullRequests.totalCount,
      issues: user.issues.totalCount,
      contributed: user.repositoriesContributedTo.totalCount,
    },
    langMap,
    lifetimeContributions,
    allDays: allDays.length ? allDays : weeks.flat(),
    weeks,
  };
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'github-activity-svg-generator' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function parseContributionsHtml(html) {
  const totalMatch = html.match(/([\d,]+)\s+contributions?\s+(?:in the last year|in \d{4})/i);
  const total = totalMatch ? parseInt(totalMatch[1].replace(/,/g, ''), 10) : 0;

  const dayMap = new Map();
  const cellRegex = /<td[^>]*data-date="(\d{4}-\d{2}-\d{2})"[^>]*data-level="(\d)"[^>]*>/g;
  let m;
  while ((m = cellRegex.exec(html)) !== null) {
    dayMap.set(m[1], parseInt(m[2], 10));
  }
  const cellRegexAlt = /<td[^>]*data-level="(\d)"[^>]*data-date="(\d{4}-\d{2}-\d{2})"[^>]*>/g;
  while ((m = cellRegexAlt.exec(html)) !== null) {
    dayMap.set(m[2], parseInt(m[1], 10));
  }
  return { total, dayMap };
}

async function getDataViaPublicFallback() {
  const [user, reposList, recentHtml] = await Promise.all([
    fetchJson(`https://api.github.com/users/${USERNAME}`),
    fetchJson(`https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated`),
    fetch(`https://github.com/users/${USERNAME}/contributions`, {
      headers: { 'User-Agent': 'github-activity-svg-generator' },
    }).then((r) => r.text()),
  ]);

  let stars = 0;
  let forks = 0;
  const langMap = new Map();
  for (const repo of reposList) {
    if (repo.fork) continue;
    stars += repo.stargazers_count || 0;
    forks += repo.forks_count || 0;
    if (EXCLUDED_REPOS.has(repo.name.toLowerCase())) continue;
    if (repo.language) {
      const existing = langMap.get(repo.language) || {
        bytes: 0,
        color: LINGUIST_COLORS[repo.language] || null,
      };
      existing.bytes += Math.max(repo.size || 1, 1);
      langMap.set(repo.language, existing);
    }
  }

  // Build 53-week rolling heatmap
  const recentParsed = parseContributionsHtml(recentHtml);
  const sortedRecentDates = [...recentParsed.dayMap.keys()].sort();
  const weeks = [];
  let currentWeek = [];
  for (const date of sortedRecentDates) {
    const d = new Date(date + 'T00:00:00Z');
    const weekday = d.getUTCDay();
    if (weekday === 0 && currentWeek.length > 0) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
    const level = recentParsed.dayMap.get(date) || 0;
    currentWeek.push({ date, count: level, level, weekday });
  }
  if (currentWeek.length > 0) weeks.push(currentWeek);

  // Fetch all calendar years since account creation up to GitHub's latest server date
  const maxDate = sortedRecentDates.length ? sortedRecentDates[sortedRecentDates.length - 1] : '';
  const startYear = user.created_at ? new Date(user.created_at).getUTCFullYear() : new Date().getUTCFullYear();
  const endYear = maxDate ? new Date(maxDate + 'T00:00:00Z').getUTCFullYear() : new Date().getUTCFullYear();
  const years = [];
  for (let yr = startYear; yr <= endYear; yr++) years.push(yr);

  const yearlyHtmls = await Promise.all(
    years.map((yr) =>
      fetch(`https://github.com/users/${USERNAME}/contributions?from=${yr}-01-01&to=${yr}-12-31`, {
        headers: { 'User-Agent': 'github-activity-svg-generator' },
      }).then((r) => r.text())
    )
  );

  let lifetimeContributions = 0;
  const allDaysMap = new Map();
  for (const html of yearlyHtmls) {
    const { total, dayMap } = parseContributionsHtml(html);
    lifetimeContributions += total;
    for (const [date, level] of dayMap.entries()) {
      if (maxDate && date > maxDate) continue;
      allDaysMap.set(date, Math.max(allDaysMap.get(date) || 0, level));
    }
  }

  const allDays = [...allDaysMap.entries()]
    .filter(([date]) => !maxDate || date <= maxDate)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  return {
    impact: { stars, forks, prs: 0, issues: 0, contributed: 0 },
    langMap,
    lifetimeContributions: lifetimeContributions || recentParsed.total,
    allDays: allDays.length ? allDays : weeks.flat().map((d) => ({ date: d.date, count: d.count })),
    weeks,
  };
}

function computeStreaks(days) {
  if (!days || days.length === 0) {
    return { current: 0, currentRange: '', longest: 0, longestRange: '' };
  }

  let current = 0;
  let endIdx = days.length - 1;
  if (days[endIdx].count === 0 && endIdx > 0 && days[endIdx - 1].count > 0) {
    endIdx--;
  }
  let startIdx = endIdx;
  while (startIdx >= 0 && days[startIdx].count > 0) {
    current++;
    startIdx--;
  }
  const currentRange =
    current > 0
      ? `${formatShortDate(days[startIdx + 1].date)} – ${formatShortDate(days[endIdx].date)}`
      : 'No active streak';

  let longest = 0;
  let longestStart = '';
  let longestEnd = '';
  let run = 0;
  let runStart = '';

  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = d.date;
      }
    } else {
      run = 0;
    }
  }
  const longestRange =
    longest > 0 ? `${formatShortDate(longestStart)} – ${formatShortDate(longestEnd)}` : '—';

  return { current, currentRange, longest, longestRange };
}

function assignHeatLevels(weeks) {
  const counts = weeks
    .flat()
    .map((d) => d.count)
    .filter((c) => c > 0);
  const max = counts.length ? Math.max(...counts) : 1;

  return weeks.map((week) =>
    week.map((day) => {
      if (day.level !== undefined) return day;
      if (day.count === 0) return { ...day, level: 0 };
      const ratio = day.count / max;
      let level = 1;
      if (ratio > 0.75) level = 4;
      else if (ratio > 0.5) level = 3;
      else if (ratio > 0.25) level = 2;
      return { ...day, level };
    })
  );
}

function renderImpactSvg(impact) {
  const width = 272;
  const height = 190;
  const items = [
    { key: 'stars', label: 'Stars', value: impact.stars },
    { key: 'forks', label: 'Forks', value: impact.forks },
    { key: 'prs', label: 'PRs', value: impact.prs },
    { key: 'issues', label: 'Issues', value: impact.issues },
    { key: 'contributed', label: 'Contrib', value: impact.contributed },
  ];

  const maxLog = Math.max(...items.map((it) => Math.log10(it.value + 1)), 1);
  const maxSegments = 10;
  const colWidth = 34;
  const padX = 22;
  const gap = (width - padX * 2 - items.length * colWidth) / (items.length - 1);
  const baseBottom = height - 34;
  const segH = 7;
  const segGap = 3;

  let barsSvg = '';
  items.forEach((item, idx) => {
    const cx = padX + idx * (colWidth + gap);
    const ratio = item.value === 0 ? 0 : Math.log10(item.value + 1) / maxLog;
    const segCount = item.value === 0 ? 1 : Math.max(2, Math.round(ratio * maxSegments));
    const shades = THEME.impactColors[item.key];

    for (let s = 0; s < segCount; s++) {
      const sy = baseBottom - (s + 1) * (segH + segGap);
      const shadeIdx = Math.min(shades.length - 1, Math.floor((s / maxSegments) * shades.length));
      const fill = item.value === 0 ? THEME.heatLevels[0] : shades[shadeIdx];
      barsSvg += `<rect x="${cx}" y="${sy}" width="${colWidth}" height="${segH}" rx="2" fill="${fill}" />`;
    }

    const topY = baseBottom - segCount * (segH + segGap) - 7;
    barsSvg += `<text x="${cx + colWidth / 2}" y="${topY}" text-anchor="middle" fill="${THEME.textPrimary}" font-size="12" font-weight="700">${formatCompact(item.value)}</text>`;
    barsSvg += `<text x="${cx + colWidth / 2}" y="${height - 14}" text-anchor="middle" class="sans" fill="${THEME.textSecondary}" font-size="10.5">${escapeXml(item.label)}</text>`;
  });

  return wrapSvg(
    width,
    height,
    `
    <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="${THEME.bgCard}" stroke="${THEME.border}" stroke-width="1" />
    <circle cx="20" cy="23" r="4" fill="#d29922" />
    <text x="31" y="27" class="sans" fill="${THEME.textPrimary}" font-size="13.5" font-weight="600">Impact</text>
    ${barsSvg}
    `
  );
}

function renderStreaksSvg(lifetimeContributions, streaks, yearStreaks) {
  const width = 380;
  const height = 190;
  const cx = width / 2;
  const col1 = width * 0.18;
  const col2 = width * 0.5;
  const col3 = width * 0.82;
  const div1 = width * 0.34;
  const div2 = width * 0.66;

  return wrapSvg(
    width,
    height,
    `
    <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="${THEME.bgCard}" stroke="${THEME.border}" stroke-width="1" />
    <circle cx="20" cy="23" r="4" fill="#3fb950" />
    <text x="31" y="27" class="sans" fill="${THEME.textPrimary}" font-size="13.5" font-weight="600">Streaks &amp; Lifetime</text>

    <text x="${cx}" y="68" text-anchor="middle" fill="#39d353" font-size="26" font-weight="700">${formatCompact(lifetimeContributions)}</text>
    <text x="${cx}" y="86" text-anchor="middle" class="sans" fill="${THEME.textSecondary}" font-size="11.5">total lifetime contributions</text>

    <line x1="20" y1="100" x2="${width - 20}" y2="100" stroke="${THEME.divider}" stroke-width="1" />

    <text x="${col1}" y="131" text-anchor="middle" fill="${THEME.textPrimary}" font-size="19" font-weight="700">${streaks.current}d</text>
    <text x="${col1}" y="148" text-anchor="middle" class="sans" fill="${THEME.textSecondary}" font-size="10">current</text>
    <text x="${col1}" y="164" text-anchor="middle" class="sans" fill="${THEME.textMuted}" font-size="9">${escapeXml(streaks.currentRange)}</text>

    <line x1="${div1}" y1="112" x2="${div1}" y2="${height - 16}" stroke="${THEME.divider}" stroke-width="1" />

    <text x="${col2}" y="131" text-anchor="middle" fill="${THEME.textPrimary}" font-size="19" font-weight="700">${yearStreaks.longest}d</text>
    <text x="${col2}" y="148" text-anchor="middle" class="sans" fill="${THEME.textSecondary}" font-size="10">longest (year)</text>
    <text x="${col2}" y="164" text-anchor="middle" class="sans" fill="${THEME.textMuted}" font-size="9">${escapeXml(yearStreaks.longestRange)}</text>

    <line x1="${div2}" y1="112" x2="${div2}" y2="${height - 16}" stroke="${THEME.divider}" stroke-width="1" />

    <text x="${col3}" y="131" text-anchor="middle" fill="${THEME.textPrimary}" font-size="19" font-weight="700">${streaks.longest}d</text>
    <text x="${col3}" y="148" text-anchor="middle" class="sans" fill="${THEME.textSecondary}" font-size="10">longest (all-time)</text>
    <text x="${col3}" y="164" text-anchor="middle" class="sans" fill="${THEME.textMuted}" font-size="9">${escapeXml(streaks.longestRange)}</text>
    `
  );
}

function renderLanguagesSvg(langMap) {
  const width = 380;
  const height = 190;
  const sorted = [...langMap.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
  const total = sorted.reduce((acc, [, v]) => acc + v.bytes, 0) || 1;
  const top = sorted.slice(0, 5).map(([name, info], i) => ({
    name,
    pct: (info.bytes / total) * 100,
    color: info.color || LINGUIST_COLORS[name] || FALLBACK_LANG_COLORS[i % FALLBACK_LANG_COLORS.length],
  }));

  const cells = [];
  top.forEach((lang) => {
    const count = Math.round(lang.pct);
    for (let i = 0; i < count && cells.length < 100; i++) {
      cells.push(lang.color);
    }
  });
  while (cells.length < 100) {
    cells.push(top.length ? top[top.length - 1].color : THEME.heatLevels[0]);
  }

  const gridX = 22;
  const gridY = 47;
  const cellSize = 10;
  const cellGap = 2.5;
  let waffleSvg = '';
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 10; col++) {
      const color = cells[row * 10 + col];
      const cx = gridX + col * (cellSize + cellGap);
      const cy = gridY + row * (cellSize + cellGap);
      waffleSvg += `<rect x="${cx}" y="${cy}" width="${cellSize}" height="${cellSize}" rx="2" fill="${color}" />`;
    }
  }

  const legendX = gridX + 10 * (cellSize + cellGap) + 22;
  const pctX = width - 22;
  let legendSvg = '';
  top.forEach((lang, idx) => {
    const ly = gridY + 13 + idx * 26;
    legendSvg += `
      <circle cx="${legendX + 5}" cy="${ly - 4}" r="4.5" fill="${lang.color}" />
      <text x="${legendX + 17}" y="${ly}" class="sans" fill="${THEME.textPrimary}" font-size="12" font-weight="500">${escapeXml(lang.name)}</text>
      <text x="${pctX}" y="${ly}" text-anchor="end" fill="${THEME.textSecondary}" font-size="12">${lang.pct.toFixed(1)}%</text>
    `;
  });

  return wrapSvg(
    width,
    height,
    `
    <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="${THEME.bgCard}" stroke="${THEME.border}" stroke-width="1" />
    <circle cx="20" cy="23" r="4" fill="#3178c6" />
    <text x="31" y="27" class="sans" fill="${THEME.textPrimary}" font-size="13.5" font-weight="600">Top Languages</text>
    ${waffleSvg}
    ${legendSvg}
    `
  );
}

function renderHeatmapSvg(weeks) {
  const width = 836;
  const height = 182;
  const leveledWeeks = assignHeatLevels(weeks);
  const displayWeeks = leveledWeeks.slice(-53);
  const cellSize = 11;
  const cellGap = 3;
  const step = cellSize + cellGap;
  const gridX = 46;
  const gridY = 58;

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let monthLabelsSvg = '';
  let lastMonth = -1;
  displayWeeks.forEach((week, wIdx) => {
    const firstDay = week[0];
    if (!firstDay) return;
    const month = new Date(firstDay.date + 'T00:00:00Z').getUTCMonth();
    if (month !== lastMonth && wIdx > 0) {
      const mx = gridX + wIdx * step;
      monthLabelsSvg += `<text x="${mx}" y="${gridY - 10}" class="sans" fill="${THEME.textMuted}" font-size="10.5">${monthNames[month]}</text>`;
      lastMonth = month;
    } else if (wIdx === 0) {
      lastMonth = month;
    }
  });

  const dayLabels = [
    { row: 1, label: 'Mon' },
    { row: 3, label: 'Wed' },
    { row: 5, label: 'Fri' },
  ];
  let dayLabelsSvg = '';
  dayLabels.forEach((d) => {
    dayLabelsSvg += `<text x="${gridX - 10}" y="${gridY + d.row * step + 9}" text-anchor="end" class="sans" fill="${THEME.textMuted}" font-size="10.5">${d.label}</text>`;
  });

  let cellsSvg = '';
  displayWeeks.forEach((week, wIdx) => {
    week.forEach((day) => {
      const cx = gridX + wIdx * step;
      const cy = gridY + day.weekday * step;
      const fill = THEME.heatLevels[day.level] || THEME.heatLevels[0];
      cellsSvg += `<rect x="${cx}" y="${cy}" width="${cellSize}" height="${cellSize}" rx="2.5" fill="${fill}" />`;
    });
  });

  const highlightWeeks = Math.min(4, displayWeeks.length);
  const hx = gridX + (displayWeeks.length - highlightWeeks) * step - 3;
  const hw = highlightWeeks * step - cellGap + 6;
  const hh = 7 * step - cellGap + 6;
  const highlightSvg = `<rect x="${hx}" y="${gridY - 3}" width="${hw}" height="${hh}" rx="5" fill="none" stroke="${THEME.textMuted}" stroke-width="1.2" />`;

  const legendStartX = width - 118;
  let heatLegendSvg = `<text x="${legendStartX - 8}" y="27" text-anchor="end" class="sans" fill="${THEME.textMuted}" font-size="10">Less</text>`;
  THEME.heatLevels.forEach((c, idx) => {
    heatLegendSvg += `<rect x="${legendStartX + idx * 14}" y="18" width="10" height="10" rx="2" fill="${c}" />`;
  });
  heatLegendSvg += `<text x="${legendStartX + 74}" y="27" class="sans" fill="${THEME.textMuted}" font-size="10">More</text>`;

  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

  return wrapSvg(
    width,
    height,
    `
    <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="${THEME.bgCard}" stroke="${THEME.border}" stroke-width="1" />
    <circle cx="20" cy="23" r="4" fill="#26a641" />
    <text x="31" y="27" class="sans" fill="${THEME.textPrimary}" font-size="13.5" font-weight="600">Contributions</text>
    ${heatLegendSvg}
    ${monthLabelsSvg}
    ${dayLabelsSvg}
    ${cellsSvg}
    ${highlightSvg}
    <text x="${width - 18}" y="${height - 10}" text-anchor="end" fill="${THEME.textMuted}" font-size="9.5">Updated every 12h · ${timestamp}</text>
    `
  );
}

async function main() {
  let data;
  if (TOKEN) {
    console.log(`Fetching GraphQL lifetime activity for ${USERNAME}...`);
    data = await getDataViaGraphQL();
  } else {
    console.log(`No GITHUB_TOKEN found; using public fallback for ${USERNAME}...`);
    data = await getDataViaPublicFallback();
  }

  const streaks = computeStreaks(data.allDays);
  const yearStreaks = computeStreaks(data.weeks.flat());
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const files = [
    ['activity-streaks.svg', renderStreaksSvg(data.lifetimeContributions, streaks, yearStreaks)],
    ['activity-languages.svg', renderLanguagesSvg(data.langMap)],
    ['activity-heatmap.svg', renderHeatmapSvg(data.weeks)],
  ];

  for (const [name, content] of files) {
    const out = path.join(OUTPUT_DIR, name);
    fs.writeFileSync(out, content, 'utf8');
    console.log(`Wrote ${out} (${content.length} bytes)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
