// Gera os cartões do README (terminal, linguagens e sequência) com dados reais da API do GitHub.
// Uso: GH_USER=login GH_TOKEN=... node cards.mjs <pasta-de-saida>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const THEMES = {
  dark: { bg: '#0d1117', border: '#30363d', text: '#e6edf3', dim: '#8b949e', accent: '#3fb950', link: '#58a6ff', hot: '#f0883e' },
  light: { bg: '#ffffff', border: '#d0d7de', text: '#1f2328', dim: '#656d76', accent: '#1a7f37', link: '#0969da', hot: '#bc4c00' },
};
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
const W = 400, H = 235;
const DAY = 86400000;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => n.toLocaleString('pt-BR');
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const fmtDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ de /g, ' ').replace('.', '');

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL ${res.status}: ${JSON.stringify(json.errors ?? json)}`);
  return json.data.user;
}

async function load(login) {
  const user = await gql(`query($login:String!){user(login:$login){
    login name location createdAt followers{totalCount}
    publicRepos:repositories(privacy:PUBLIC,ownerAffiliations:OWNER){totalCount}}}`, { login });

  const repos = [];
  for (let after = null, more = true; more; ) {
    const { repositories: r } = await gql(`query($login:String!,$after:String){user(login:$login){
      repositories(first:100,after:$after,ownerAffiliations:OWNER,isFork:false){
        pageInfo{hasNextPage endCursor} nodes{languages(first:20,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}}}}`, { login, after });
    repos.push(...r.nodes);
    more = r.pageInfo.hasNextPage;
    after = r.pageInfo.endCursor;
  }

  const now = new Date();
  const days = [];
  for (let y = new Date(user.createdAt).getUTCFullYear(); y <= now.getUTCFullYear(); y++) {
    const from = `${y}-01-01T00:00:00Z`;
    const to = y === now.getUTCFullYear() ? now.toISOString() : `${y}-12-31T23:59:59Z`;
    const u = await gql(`query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){
      contributionsCollection(from:$from,to:$to){contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}`, { login, from, to });
    for (const w of u.contributionsCollection.contributionCalendar.weeks)
      for (const d of w.contributionDays) days.push({ date: d.date, count: d.contributionCount });
  }
  return { user, repos, days };
}

export function languages(repos) {
  const sum = new Map();
  for (const r of repos) for (const { size, node } of r.languages.edges) {
    const cur = sum.get(node.name) ?? { name: node.name, color: node.color ?? '#8b949e', size: 0 };
    cur.size += size;
    sum.set(node.name, cur);
  }
  const all = [...sum.values()].sort((a, b) => b.size - a.size);
  const total = all.reduce((n, l) => n + l.size, 0);
  return all.map((l) => ({ ...l, pct: total ? (l.size / total) * 100 : 0 }));
}

export function streaks(input) {
  const days = [...new Map(input.map((d) => [d.date, d.count]))].sort(([a], [b]) => (a < b ? -1 : 1));
  const total = days.reduce((n, [, c]) => n + c, 0);
  const runs = [];
  let run = null;
  for (const [date, count] of days) {
    if (count > 0) {
      if (run && Date.parse(date) - Date.parse(run.end) === DAY) { run.end = date; run.len++; }
      else { run = { start: date, end: date, len: 1 }; runs.push(run); }
    }
  }
  const best = runs.reduce((a, b) => (b.len > a.len ? b : a), { len: 0 });
  // O dia de hoje ainda pode receber commits, então uma sequência que terminou ontem continua valendo.
  const today = days.at(-1)?.[0];
  const last = runs.at(-1);
  const current = last && Date.parse(today) - Date.parse(last.end) <= DAY ? last : { len: 0 };
  return { total, best, current, first: days.find(([, c]) => c > 0)?.[0] };
}

export function uptime(createdAt, now = new Date()) {
  const a = new Date(createdAt);
  let m = (now.getUTCFullYear() - a.getUTCFullYear()) * 12 + now.getUTCMonth() - a.getUTCMonth();
  if (now.getUTCDate() < a.getUTCDate()) m--;
  const y = Math.floor(m / 12), r = m % 12;
  return [y && `${y} ano${y > 1 ? 's' : ''}`, r && `${r} ${r > 1 ? 'meses' : 'mês'}`].filter(Boolean).join(' e ') || 'menos de 1 mês';
}

const card = (t, title, label, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
<style>
text{font-family:${MONO};font-size:12px;fill:${t.text}}
.dim{fill:${t.dim}}.accent{fill:${t.accent}}.link{fill:${t.link}}.b{font-weight:700}
.in{animation:in .45s ease-out both}.grow{transform-box:fill-box;transform-origin:left;animation:grow .9s cubic-bezier(.2,.8,.2,1) both}
.cur{animation:blink 1.1s steps(1) infinite}.ring{animation:ring 1.2s ease-out both}.fire{transform-box:fill-box;transform-origin:50% 100%;animation:fire 1.4s ease-in-out infinite}
@keyframes in{from{opacity:0;transform:translateX(-6px)}}@keyframes grow{from{transform:scaleX(0)}}@keyframes blink{50%{opacity:0}}
@keyframes ring{from{stroke-dashoffset:239}}@keyframes fire{50%{transform:scale(1.08,1.16)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="6" fill="${t.bg}" stroke="${t.border}"/>
<text x="20" y="29" class="dim" letter-spacing="1">[ ${esc(title)} ]</text>
${body}
</svg>
`;

function terminal(t, d) {
  const langs = d.langs.slice(0, 3).map((l) => l.name).join(', ') || '-';
  const rows = [
    ['Local', d.user.location || '-'], ['No GitHub há', d.uptime], ['Linguagens', langs],
    ['Repos públicos', num(d.user.publicRepos.totalCount)], ['Seguidores', num(d.user.followers.totalCount)], ['Contribuições', num(d.streak.total)],
  ];
  const cols = 50; // caracteres por linha; textLength mantém o alinhamento em qualquer fonte
  const lines = rows.map(([k, raw], i) => {
    const v = cut(raw, cols - k.length - 6);
    const dots = '.'.repeat(cols - k.length - v.length - 2);
    return `<g class="in" style="animation-delay:${(0.25 + i * 0.15).toFixed(2)}s"><text x="20" y="${82 + i * 22}" textLength="360" xml:space="preserve"><tspan class="link">${esc(k)}</tspan> <tspan class="dim" opacity=".5">${dots}</tspan> <tspan>${esc(v)}</tspan></text></g>`;
  });
  return card(t, 'TERMINAL', `Terminal com informações de ${d.user.login}: ${rows.map((r) => r.join(' ')).join('; ')}`,
    `<text x="20" y="56"><tspan class="accent b">${esc(d.user.login)}@github</tspan><tspan class="dim">:~$</tspan> whoami</text>
${lines.join('\n')}
<text x="20" y="217"><tspan class="accent b">${esc(d.user.login)}@github</tspan><tspan class="dim">:~$</tspan> <tspan class="cur">█</tspan></text>`);
}

function langCard(t, d) {
  const top = d.langs.slice(0, 5);
  const rest = 100 - top.reduce((n, l) => n + l.pct, 0);
  const rows = rest > 0.05 ? [...top, { name: 'Outras', color: t.dim, pct: rest }] : top;
  const pct = (p) => `${p.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const step = Math.min(33, 180 / Math.max(rows.length, 1));
  const max = Math.max(...rows.map((r) => r.pct), 1);
  return card(t, 'LINGUAGENS', `Linguagens: ${rows.map((l) => `${l.name} ${pct(l.pct)}`).join(', ')}`,
    rows.map((l, i) => {
      const y = 58 + i * step, delay = `style="animation-delay:${(0.1 + i * 0.12).toFixed(2)}s"`;
      return `<text x="20" y="${y + 4}">${esc(cut(l.name, 13))}</text>
<rect x="125" y="${y - 5}" width="190" height="10" rx="5" fill="${t.border}" opacity=".45"/>
<rect class="grow" ${delay} x="125" y="${y - 5}" width="${Math.max(6, (l.pct / max) * 190).toFixed(1)}" height="10" rx="5" fill="${esc(l.color)}"/>
<text x="380" y="${y + 4}" text-anchor="end" class="dim">${pct(l.pct)}</text>`;
    }).join('\n'));
}

function streakCard(t, d) {
  const s = d.streak;
  const range = (r) => (!r.len ? ['sem sequência', ''] : r.len === 1 ? [fmtDay(r.start), ''] : [fmtDay(r.start), `a ${fmtDay(r.end)}`]);
  const col = (x, value, label, sub, hot) => `<text x="${x}" y="${hot ? 118 : 116}" text-anchor="middle" class="b" style="font-size:28px">${num(value)}</text>
<text x="${x}" y="168" text-anchor="middle" class="b" style="font-size:11.5px${hot ? `;fill:${t.hot}` : ''}">${label}</text>
<text x="${x}" y="188" text-anchor="middle" class="dim" style="font-size:10px">${sub[0]}</text><text x="${x}" y="202" text-anchor="middle" class="dim" style="font-size:10px">${sub[1]}</text>`;
  return card(t, 'SEQUÊNCIA', `${s.total} contribuições no total, sequência atual de ${s.current.len} dias, maior sequência de ${s.best.len} dias`,
    `<path d="M134 74V204M266 74V204" stroke="${t.border}"/>
<circle class="ring" cx="200" cy="108" r="38" fill="none" stroke="${t.hot}" stroke-width="4" stroke-dasharray="239"/>
<circle cx="200" cy="69" r="13" fill="${t.bg}"/>
<path class="fire" d="M200 56c1 5 8 8 8 15a8 8 0 0 1-16 0c0-4 2-5 3-8 1 2 2 3 3 3 2-3 1-6 2-10z" fill="${t.hot}"/>
${col(68, s.total, 'Contribuições', s.first ? [`desde`, fmtDay(s.first)] : ['', ''])}
${col(200, s.current.len, 'Dias seguidos', range(s.current), true)}
${col(332, s.best.len, 'Maior sequência', range(s.best))}`);
}

export function render(raw, now) {
  const d = { user: raw.user, langs: languages(raw.repos), streak: streaks(raw.days), uptime: uptime(raw.user.createdAt, now) };
  const out = {};
  for (const [name, t] of Object.entries(THEMES)) {
    out[`terminal-${name}.svg`] = terminal(t, d);
    out[`linguagens-${name}.svg`] = langCard(t, d);
    out[`sequencia-${name}.svg`] = streakCard(t, d);
  }
  return { out, d };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2] ?? 'dist';
  const raw = process.env.FIXTURE ? JSON.parse(readFileSync(process.env.FIXTURE, 'utf8')) : await load(process.env.GH_USER);
  const { out, d } = render(raw);
  mkdirSync(dir, { recursive: true });
  for (const [f, svg] of Object.entries(out)) writeFileSync(`${dir}/${f}`, svg);
  console.log(JSON.stringify({ linguagens: d.langs.map((l) => `${l.name} ${l.pct.toFixed(1)}%`), sequencia: d.streak, uptime: d.uptime }, null, 1));
}
