#!/usr/bin/env node
// Generates assets/contributions-dark.svg and assets/contributions-light.svg:
// an isometric 3D contribution grid where a snake and Pac-Man take turns eating
// the bars, with count-up stats and animated language bars.
//
// Theme reacts to: dark/light (two files), streak status, season (month, WIB)
// and activity level (contributions in the last 7 days).
//
// Usage:
//   GITHUB_TOKEN=... USERNAME=Roxilius node scripts/contributions/generate.mjs
//   node scripts/contributions/generate.mjs --fixture data.json [--today 2026-12-12] [--out dir]

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const TZ = 'Asia/Jakarta';

// ---------- args ----------
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const OUT_DIR = resolve(arg('--out') ?? join(ROOT, 'assets'));

// ---------- data ----------
const QUERY = `query($login:String!){
  user(login:$login){
    login
    contributionsCollection{
      contributionCalendar{
        totalContributions
        weeks{ contributionDays{ date contributionCount weekday } }
      }
    }
    repositories(first:100, ownerAffiliations:OWNER, isFork:false, privacy:PUBLIC, orderBy:{field:PUSHED_AT,direction:DESC}){
      totalCount
      nodes{ languages(first:10, orderBy:{field:SIZE,direction:DESC}){ edges{ size node{ name color } } } }
    }
  }
}`;

async function loadData() {
  const fixture = arg('--fixture');
  if (fixture) return JSON.parse(await readFile(resolve(fixture), 'utf8'));
  const token = process.env.GITHUB_TOKEN;
  const login = process.env.USERNAME;
  if (!token || !login) throw new Error('Set GITHUB_TOKEN and USERNAME, or pass --fixture <file>.');
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'contributions-svg' },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

// ---------- helpers ----------
const r1 = (n) => Math.round(n * 10) / 10;
const pt = ([x, y]) => `${r1(x)},${r1(y)}`;
const poly = (pts, attrs) => `<polygon points="${pts.map(pt).join(' ')}" ${attrs}/>`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f4 = (n) => (Math.round(n * 10000) / 10000).toString();

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

function todayISO() {
  const forced = arg('--today');
  if (forced) return forced;
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// ---------- analysis ----------
function analyse(data) {
  const cal = data.user.contributionsCollection.contributionCalendar;
  const weeks = cal.weeks.map((w) => w.contributionDays);
  const today = todayISO();
  const days = weeks.flat().filter((d) => d.date <= today).sort((a, b) => a.date.localeCompare(b.date));

  // streaks
  let longest = 0, run = 0;
  for (const d of days) {
    run = d.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let current = 0;
  let i = days.length - 1;
  if (i >= 0 && days[i].contributionCount === 0) i--; // today not done yet: streak still alive if yesterday counts
  for (; i >= 0 && days[i].contributionCount > 0; i--) current++;
  const lastActive = [...days].reverse().find((d) => d.contributionCount > 0)?.date ?? null;
  const daysSince = lastActive ? Math.round((Date.parse(today) - Date.parse(lastActive)) / 86400000) : null;

  const activeDays = days.filter((d) => d.contributionCount > 0).length;
  const last7 = days.slice(-7).reduce((s, d) => s + d.contributionCount, 0);
  const activity = last7 >= 15 ? 3 : last7 >= 5 ? 2 : last7 >= 1 ? 1 : 0;

  const month = Number(today.slice(5, 7));
  const season = month >= 11 || month <= 3 ? 'rainy' : month >= 6 && month <= 9 ? 'dry' : 'transition';

  // languages
  const sizes = new Map();
  for (const repo of data.user.repositories.nodes) {
    for (const e of repo.languages.edges) {
      const cur = sizes.get(e.node.name) ?? { size: 0, color: e.node.color };
      cur.size += e.size;
      sizes.set(e.node.name, cur);
    }
  }
  const totalSize = [...sizes.values()].reduce((s, v) => s + v.size, 0) || 1;
  const languages = [...sizes.entries()]
    .map(([name, v]) => ({ name, color: v.color || '#8b949e', pct: (v.size / totalSize) * 100 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 5);

  return {
    login: data.user.login,
    weeks,
    today,
    total: cal.totalContributions,
    repos: data.user.repositories.totalCount,
    current,
    longest,
    activeDays,
    last7,
    activity,
    season,
    daysSince,
    languages,
  };
}

// ---------- themes ----------
const SEASONS = {
  rainy: { label: 'rainy season', dark: ['#0c2d6b', '#1158c7', '#388bfd', '#79c0ff'], light: ['#79c0ff', '#388bfd', '#0969da', '#0a3069'] },
  transition: { label: 'transition season', dark: ['#0e4429', '#006d32', '#26a641', '#39d353'], light: ['#6fdd8b', '#2da44e', '#1a7f37', '#0f5323'] },
  dry: { label: 'dry season', dark: ['#5a1e02', '#9e3a0b', '#e16f24', '#ffa657'], light: ['#ffb77c', '#fb8f44', '#bc4c00', '#762c00'] },
};
const BASE = {
  dark: {
    bg: '#0d1117', bar1: '#1c2128', bar2: '#161b22', border: '#30363d', text: '#f0f6fc', muted: '#7d8590', soft: '#9da7b3',
    empty: '#161b22', slabTop: '#0d1117', slabL: '#1c2128', slabR: '#11161d', track: '#21262d', ps: '#58a6ff',
    ok: '#3fb950', warn: '#d29922', pillBg: '#161b22', snake: ['#7ee787', '#3fb950'], ghost: '#ff7b72', pac: '#f2cc60',
  },
  light: {
    bg: '#ffffff', bar1: '#f6f8fa', bar2: '#eef1f4', border: '#d0d7de', text: '#1f2328', muted: '#656d76', soft: '#424a53',
    empty: '#ebedf0', slabTop: '#ffffff', slabL: '#d8dee4', slabR: '#c4ccd4', track: '#eaeef2', ps: '#0969da',
    ok: '#1a7f37', warn: '#9a6700', pillBg: '#f6f8fa', snake: ['#2da44e', '#1a7f37'], ghost: '#cf222e', pac: '#d4a72c',
  },
};
const ACTIVITY = ['quiet', 'steady', 'busy', 'on fire'];

// ---------- geometry ----------
const W = 880, H = 470;
const U = [12.6, 4.4]; // one week step
const V = [-11, 6.2];  // one weekday step
const MAX_BAR = 62;
const SLAB = 6;

function makeGeo(nWeeks) {
  const O = [24 + 7 * -V[0], 150];
  const P = (w, d, z = 0) => [O[0] + w * U[0] + d * V[0], O[1] + w * U[1] + d * V[1] - z];
  return { P, nWeeks };
}

// ---------- route (snake / pac-man path) ----------
function buildRoute(cells, nWeeks) {
  const targets = cells.filter((c) => c.count > 0)
    .sort((a, b) => a.w - b.w || (a.w % 2 ? b.d - a.d : a.d - b.d));
  const seq = [[0, 3]];
  let [cw, cd] = [0, 3];
  const step = (tw, td) => {
    while (cw !== tw) { cw += Math.sign(tw - cw); seq.push([cw, cd]); }
    while (cd !== td) { cd += Math.sign(td - cd); seq.push([cw, cd]); }
  };
  for (const t of targets) step(t.w, t.d);
  step(nWeeks - 1, cd);
  return seq;
}

// ---------- svg ----------
function fontFace(fonts) {
  return Object.entries(fonts)
    .map(([w, b]) => `@font-face{font-family:'PlexMono';font-weight:${w};src:url(data:font/woff2;base64,${b}) format('woff2')}`)
    .join('');
}

function odometer(id, value, x, y, size, color) {
  // count-up: each digit column rolls from 0 to its digit
  const s = String(value);
  const cw = size * 0.6, lh = size * 1.15;
  let out = '', defs = '';
  [...s].forEach((ch, i) => {
    const d = Number(ch);
    const cx = x + i * cw;
    const cid = `${id}c${i}`;
    defs += `<clipPath id="${cid}"><rect x="${r1(cx - 1)}" y="${r1(y - size * 0.95)}" width="${r1(cw + 2)}" height="${r1(lh)}"/></clipPath>`;
    let strip = '';
    for (let k = 0; k <= d; k++) strip += `<text x="${r1(cx)}" y="${r1(y + k * lh)}">${k}</text>`;
    const delay = (0.25 + i * 0.12).toFixed(2);
    out += `<g clip-path="url(#${cid})"><g class="roll" style="--to:${r1(-d * lh)}px;animation-delay:${delay}s;animation-duration:${(0.9 + d * 0.09).toFixed(2)}s" fill="${color}" font-size="${size}" font-weight="600">${strip}</g></g>`;
  });
  return { out, defs, width: s.length * cw };
}

function render(a, mode, fonts) {
  const B = BASE[mode];
  const season = SEASONS[a.season];
  const levels = season[mode];
  const accent = levels[2];
  const nWeeks = a.weeks.length;
  const { P } = makeGeo(nWeeks);

  // cells
  const cells = [];
  a.weeks.forEach((wk, w) => wk.forEach((day) => {
    if (day.date > a.today) return;
    cells.push({ w, d: day.weekday, count: day.contributionCount, date: day.date });
  }));
  const max = Math.max(1, ...cells.map((c) => c.count));
  const level = (c) => (c === 0 ? 0 : Math.min(4, Math.ceil((c / max) * 4)));
  const recentFrom = new Date(Date.parse(a.today) - 6 * 86400000).toISOString().slice(0, 10);

  // route + timeline
  const route = buildRoute(cells, nWeeks);
  const steps = route.length - 1;
  const dt = 0.11;
  const move = steps * dt;
  const phase = Math.max(7, move + 1.6);
  const cycle = 2 * phase;
  render.lastCycle = cycle;
  const firstVisit = new Map();
  route.forEach(([w, d], i) => { const k = `${w},${d}`; if (!firstVisit.has(k)) firstVisit.set(k, i); });

  const inset = 0.09;
  const topFace = (c, z) => [P(c.w + inset, c.d + inset, z), P(c.w + 1 - inset, c.d + inset, z), P(c.w + 1 - inset, c.d + 1 - inset, z), P(c.w + inset, c.d + 1 - inset, z)];

  // slab under the grid
  const g0 = P(0, 0), g1 = P(nWeeks, 0), g2 = P(nWeeks, 7), g3 = P(0, 7);
  const down = (p) => [p[0], p[1] + SLAB];
  let grid = '';
  grid += poly([g0, g1, g2, g3], `fill="${B.slabTop}"`);
  grid += poly([g3, g2, down(g2), down(g3)], `fill="${B.slabL}"`);
  grid += poly([g2, g1, down(g1), down(g2)], `fill="${B.slabR}"`);

  // tiles + bars, back to front
  const order = [...cells].sort((p, q) => p.w + p.d - (q.w + q.d) || p.w - q.w);
  let bars = '';
  for (const c of order) {
    grid += poly(topFace(c, 0), `fill="${B.empty}"`);
    if (c.count === 0) continue;
    const lv = level(c.count);
    const col = levels[lv - 1];
    const h = 5 + (MAX_BAR - 5) * Math.sqrt(c.count / max);
    const t = topFace(c, h), b = topFace(c, 0);
    const front = [t[3], t[2], b[2], b[3]];
    const right = [t[1], t[2], b[2], b[1]];
    const idx = firstVisit.get(`${c.w},${c.d}`) ?? 0;
    const e1 = (idx * dt) / cycle;
    const e2 = (phase + idx * dt) / cycle;
    const f = 0.006;
    const recent = c.date >= recentFrom;
    const cls = recent ? ` class="recent a${a.activity}"` : '';
    bars += `<g${cls}>` +
      poly(front, `fill="${shade(col, mode === 'dark' ? 0.62 : 0.8)}"`) +
      poly(right, `fill="${shade(col, mode === 'dark' ? 0.45 : 0.68)}"`) +
      poly(t, `fill="${col}"`) +
      `<animate attributeName="opacity" values="1;1;0;0;1;1;0;0;1" keyTimes="0;${f4(e1)};${f4(e1 + f)};${f4(0.5 - f)};0.5;${f4(e2)};${f4(e2 + f)};${f4(1 - f)};1" dur="${cycle.toFixed(2)}s" repeatCount="indefinite"/>` +
      `<title>${c.count} contribution${c.count > 1 ? 's' : ''} on ${c.date}</title></g>`;
    // re-draw tiles in front later so tall bars are occluded correctly
  }

  // characters
  const lift = 7;
  const routePts = route.map(([w, d]) => P(w + 0.5, d + 0.5, lift));
  const pathD = 'M' + routePts.map(pt).join(' L');
  const cum = [0];
  for (let i = 1; i < routePts.length; i++) {
    const [x0, y0] = routePts[i - 1], [x1, y1] = routePts[i];
    cum.push(cum[i - 1] + Math.hypot(x1 - x0, y1 - y0));
  }
  const L = cum[cum.length - 1] || 1;
  const motion = (startSec, lagSteps, turn = true) => {
    const kt = [0], kp = [0];
    const t0 = startSec + lagSteps * dt;
    if (t0 > 0) { kt.push(t0 / cycle); kp.push(0); }
    for (let i = 1; i < routePts.length; i++) { kt.push((t0 + i * dt) / cycle); kp.push(cum[i] / L); }
    kt.push(1); kp.push(1);
    return `<animateMotion dur="${cycle.toFixed(2)}s" repeatCount="indefinite" calcMode="linear"${turn ? ' rotate="auto"' : ''} path="${pathD}" keyTimes="${kt.map(f4).join(';')}" keyPoints="${kp.map(f4).join(';')}"/>`;
  };
  const show = (from, to) => `<animate attributeName="opacity" calcMode="discrete" dur="${cycle.toFixed(2)}s" repeatCount="indefinite" values="${from === 0 ? '1;0' : '0;1'}" keyTimes="0;0.5"/>`;

  let snake = '';
  const segs = 5;
  for (let k = segs; k >= 1; k--) {
    const r = 5.4 - k * 0.42;
    snake += `<g>${motion(0, k * 0.8)}<circle r="${r1(r)}" fill="${k % 2 ? B.snake[1] : B.snake[0]}"/></g>`;
  }
  snake += `<g>${motion(0, 0)}<ellipse rx="7.2" ry="6" fill="${B.snake[0]}"/><circle cx="2.8" cy="-2.6" r="1.7" fill="${B.bg}"/><circle cx="2.8" cy="2.6" r="1.7" fill="${B.bg}"/></g>`;
  snake = `<g class="char">${show(0)}${snake}</g>`;

  const pacOpen = 'M0,0 L8.6,-5.3 A10,10 0 1 0 8.6,5.3 Z';
  const pacShut = 'M0,0 L10,-0.6 A10,10 0 1 0 10,0.6 Z';
  const ghostD = 'M-5.5,5 L-5.5,-1 A5.5,5.5 0 0 1 5.5,-1 L5.5,5 L3.6,3.4 L1.8,5 L0,3.4 L-1.8,5 L-3.6,3.4 Z';
  let pac = '';
  pac += `<g>${motion(phase, 3.2, false)}<g transform="translate(0,-3) scale(1.45)"><path d="${ghostD}" fill="${B.ghost}"/><circle cx="-2" cy="-1.2" r="1.5" fill="#fff"/><circle cx="2" cy="-1.2" r="1.5" fill="#fff"/><circle cx="-1.6" cy="-0.7" r="0.7" fill="#0d1117"/><circle cx="2.4" cy="-0.7" r="0.7" fill="#0d1117"/></g></g>`;
  pac += `<g>${motion(phase, 0)}<path d="${pacOpen}" fill="${B.pac}"><animate attributeName="d" values="${pacOpen};${pacShut};${pacOpen}" dur="0.32s" repeatCount="indefinite"/></path></g>`;
  pac = `<g class="char" opacity="0">${show(1)}${pac}</g>`;

  // month labels along the front edge
  let months = '';
  let lastMonth = '';
  a.weeks.forEach((wk, w) => {
    const first = wk[0];
    if (!first) return;
    const m = first.date.slice(5, 7);
    if (m !== lastMonth && Number(first.date.slice(8, 10)) <= 7 && w < nWeeks - 3) {
      const [x, y] = P(w + 0.5, 7);
      const name = new Date(first.date + 'T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' });
      months += `<text class="mo" x="${r1(x - 6)}" y="${r1(y + SLAB + 13)}">${name}</text>`;
    }
    lastMonth = m;
  });

  // header pills
  const streakOn = a.current > 0;
  const pills = [];
  pills.push({ dot: streakOn ? B.ok : B.warn, text: streakOn ? `streak active · ${a.current}d` : a.daysSince == null ? 'no streak yet' : `streak paused · ${a.daysSince}d ago`, pulse: streakOn });
  pills.push({ dot: accent, text: `activity: ${ACTIVITY[a.activity]}`, pulse: a.activity >= 2 });
  pills.push({ dot: levels[1], text: season.label, pulse: false });
  let px = W - 24;
  let pillSvg = '';
  for (const p of pills) {
    const w = p.text.length * 6.6 + 30;
    px -= w;
    pillSvg += `<g transform="translate(${r1(px)},58)"><rect width="${r1(w)}" height="22" rx="11" fill="${B.pillBg}" stroke="${B.border}"/>` +
      `<circle cx="13" cy="11" r="3.6" fill="${p.dot}"${p.pulse ? ' class="pulse"' : ''}/><text class="pill" x="23" y="15">${esc(p.text)}</text></g>`;
    px -= 8;
  }

  // stats (upper right)
  const stats = [
    { v: a.total, label: 'CONTRIBUTIONS', unit: 'last year' },
    { v: a.current, label: 'CURRENT STREAK', unit: a.current === 1 ? 'day' : 'days' },
    { v: a.longest, label: 'LONGEST STREAK', unit: a.longest === 1 ? 'day' : 'days' },
    { v: a.activeDays, label: 'ACTIVE DAYS', unit: `of ${cells.length}` },
  ];
  let statsSvg = '', statsDefs = '';
  stats.forEach((s, i) => {
    const x = 590 + (i % 2) * 140, y = 132 + Math.floor(i / 2) * 70;
    const o = odometer(`s${i}`, s.v, x, y, 28, B.text);
    statsDefs += o.defs;
    statsSvg += o.out + `<text class="unit" x="${r1(x + o.width + 6)}" y="${y}">${esc(s.unit)}</text>` +
      `<text class="lbl" x="${x}" y="${y + 20}">${s.label}</text>`;
  });

  // languages (lower left)
  let langSvg = '';
  const lx = 24, ly = 342;
  if (a.languages.length) {
    langSvg += `<text class="lbl" x="${lx}" y="${ly}">TOP LANGUAGES</text>`;
    a.languages.forEach((l, i) => {
      const y = ly + 22 + i * 20;
      const bw = Math.max(3, (l.pct / a.languages[0].pct) * 128);
      langSvg += `<circle cx="${lx + 4}" cy="${y - 4}" r="4" fill="${l.color}"/>` +
        `<text class="lang" x="${lx + 14}" y="${y}">${esc(l.name.length > 11 ? l.name.slice(0, 10) + '…' : l.name)}</text>` +
        `<rect x="${lx + 112}" y="${y - 8}" width="128" height="6" rx="3" fill="${B.track}"/>` +
        `<rect class="grow" style="animation-delay:${(0.4 + i * 0.12).toFixed(2)}s" x="${lx + 112}" y="${y - 8}" width="${r1(bw)}" height="6" rx="3" fill="${l.color}"/>` +
        `<text class="pct" x="${lx + 248}" y="${y}">${l.pct.toFixed(1)}%</text>`;
    });
  }

  // legend (bottom right)
  let legend = `<text class="mo" x="${W - 158}" y="${H - 18}">less</text>`;
  [B.empty, ...levels].forEach((c, i) => {
    legend += `<rect x="${W - 128 + i * 15}" y="${H - 28}" width="11" height="11" rx="2" fill="${c}"/>`;
  });
  legend += `<text class="mo" x="${W - 50}" y="${H - 18}">more</text>`;

  const glow = [0, 1.2, 2.2, 3.4][a.activity];
  const css = `${fontFace(fonts)}
text{font-family:'PlexMono',ui-monospace,monospace;white-space:pre}
.title{font-size:12px;fill:${B.muted}}
.ps{fill:${B.ps};font-weight:600}.cmd{fill:${B.text};font-weight:600}
.cmdl{font-size:14px}
.pill{font-size:11px;fill:${B.soft}}
.lbl{font-size:10.5px;fill:${B.muted};letter-spacing:.06em}
.unit{font-size:11px;fill:${B.muted}}
.lang{font-size:12px;fill:${B.soft}}
.pct{font-size:11px;fill:${B.muted}}
.mo{font-size:10px;fill:${B.muted}}
.win{animation:win .9s cubic-bezier(.2,.8,.2,1) both}
@keyframes win{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.roll{animation-name:roll;animation-timing-function:cubic-bezier(.16,1,.3,1);animation-fill-mode:both}
@keyframes roll{from{transform:translateY(0)}to{transform:translateY(var(--to))}}
.grow{transform-box:fill-box;transform-origin:left center;animation:grow 1.2s cubic-bezier(.16,1,.3,1) both}
@keyframes grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.pulse{transform-box:fill-box;transform-origin:center;animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(1.35)}}
.bars>g{cursor:pointer}.bars>g:hover{filter:brightness(1.5) drop-shadow(0 0 4px ${levels[3]})}
.recent{filter:url(#glow)}
.recent.a2,.recent.a3{animation:breathe 2.4s ease-in-out infinite}
@keyframes breathe{0%,100%{filter:url(#glow) brightness(1)}50%{filter:url(#glow) brightness(1.35)}}
${a.activity === 0 ? '.bars{filter:saturate(.55)}' : ''}
@media (prefers-reduced-motion:reduce){.roll,.grow,.pulse,.recent,.win{animation:none!important}.roll{transform:translateY(var(--to))}.char{display:none}}`;

  const title = `${a.login.toLowerCase()}@github: ~/contributions`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${a.login}: ${a.total} contributions in the last year, current streak ${a.current} day${a.current === 1 ? '' : 's'}, longest streak ${a.longest} day${a.longest === 1 ? '' : 's'}`)}">
<title>${esc(`${a.total} contributions in the last year`)}</title>
<style>${css}</style>
<defs>
<clipPath id="w"><rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12"/></clipPath>
<linearGradient id="bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${B.bar1}"/><stop offset="1" stop-color="${B.bar2}"/></linearGradient>
<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="0" stdDeviation="${glow}" flood-color="${levels[3]}" flood-opacity="${glow ? 0.9 : 0}"/></filter>
${statsDefs}
</defs>
<g class="win"><g clip-path="url(#w)">
<rect width="${W}" height="${H}" fill="${B.bg}"/>
<rect width="${W}" height="40" fill="url(#bar)"/>
<line x1="0" y1="40.5" x2="${W}" y2="40.5" stroke="${B.border}"/>
<circle cx="24" cy="20" r="6" fill="#ff5f57"/><circle cx="44" cy="20" r="6" fill="#febc2e"/><circle cx="64" cy="20" r="6" fill="#28c840"/>
<text class="title" x="${W / 2}" y="24" text-anchor="middle">${esc(title)}</text>
<text class="cmdl" x="24" y="74"><tspan class="ps">$</tspan> <tspan class="cmd">contributions --last-year</tspan></text>
${pillSvg}
<g>${grid}</g>
<g class="bars">${bars}</g>
${snake}${pac}
${months}
${statsSvg}
${langSvg}
${legend}
</g>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="12" fill="none" stroke="${B.border}"/>
</g>
</svg>
`;
}

// ---------- main ----------
const fonts = JSON.parse(await readFile(join(HERE, 'plex-mono.json'), 'utf8'));
const data = await loadData();
const a = analyse(data);
await mkdir(OUT_DIR, { recursive: true });
for (const mode of ['dark', 'light']) {
  const file = join(OUT_DIR, `contributions-${mode}.svg`);
  await writeFile(file, render(a, mode, fonts));
  console.log(`wrote ${file}`);
}
console.log(JSON.stringify({ cycle: render.lastCycle, total: a.total, current: a.current, longest: a.longest, activeDays: a.activeDays, last7: a.last7, activity: ACTIVITY[a.activity], season: a.season, languages: a.languages.map((l) => `${l.name} ${l.pct.toFixed(1)}%`) }));
