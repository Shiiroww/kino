'use strict';
// Kino : catalogue Netflix, Prime Video et Disney+ (France) tiré de TMDB, lecture dans le vrai site du service.

const CFG = window.KINO_CONFIG || {};
const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const TODAY = new Date().toISOString().slice(0, 10);

const SERVICES = {
  netflix: {
    name: 'Netflix', ids: [8, 1796],
    search: t => 'https://www.netflix.com/search?q=' + encodeURIComponent(t),
    home: 'https://www.netflix.com/browse',
    login: 'https://www.netflix.com/login',
  },
  prime: {
    name: 'Prime Video', ids: [119, 2100],
    search: t => 'https://www.primevideo.com/-/fr/search/ref=atv_nb_sug?ie=UTF8&phrase=' + encodeURIComponent(t),
    home: 'https://www.primevideo.com/-/fr/',
    login: 'https://www.primevideo.com/-/fr/',
  },
  disney: {
    name: 'Disney+', ids: [337],
    // Pas d'adresse de recherche publique : on ouvre l'accueil, autoplay.js ouvre la loupe et tape le titre.
    search: () => 'https://www.disneyplus.com/fr-fr/home',
    home: 'https://www.disneyplus.com/fr-fr/home',
    login: 'https://www.disneyplus.com/fr-fr/login',
  },
};
const ALL_SVCS = ['netflix', 'prime', 'disney'];
const NO_ACCOUNTS = () => ({ netflix: false, prime: false, disney: false });
const allLinked = () => ALL_SVCS.every(s => state.accounts[s]);
const BADGE = { netflix: 'N', prime: 'prime', disney: 'Disney+' };
const LOGO = { netflix: 'NETFLIX', prime: 'prime <span>video</span>', disney: 'Disney<span>+</span>' };

// Genres : ids TMDB côté films et côté séries (null quand le genre n'existe pas pour les séries).
const GENRES = [
  { key: 'horreur', label: 'Horreur', row: "Films d'horreur", movie: 27, tv: null },
  { key: 'comedie', label: 'Comédie', row: 'Comédies', movie: 35, tv: 35 },
  { key: 'action', label: 'Action', row: 'Action et aventure', movie: 28, tv: 10759 },
  { key: 'thriller', label: 'Thriller', row: 'Thrillers et mystères', movie: 53, tv: 9648 },
  { key: 'sf', label: 'Science-fiction', row: 'Science-fiction et fantastique', movie: 878, tv: 10765 },
  { key: 'anime', label: 'Animés', row: 'Animés japonais', movie: 16, tv: 16, extra: { with_original_language: 'ja' } },
  { key: 'animation', label: 'Animation', row: 'Animation', movie: 16, tv: 16, extra: { without_original_language: 'ja' } },
  { key: 'drame', label: 'Drame', row: 'Drames', movie: 18, tv: 18 },
  { key: 'crime', label: 'Policier', row: 'Polars et crimes', movie: 80, tv: 80 },
  { key: 'romance', label: 'Romance', row: 'Romance', movie: 10749, tv: null },
  { key: 'docu', label: 'Documentaires', row: 'Documentaires', movie: 99, tv: 99 },
  { key: 'famille', label: 'En famille', row: 'À voir en famille', movie: 10751, tv: 10751 },
  { key: 'guerre', label: 'Guerre', row: 'Guerre et histoire', movie: 10752, tv: 10768 },
  { key: 'tele', label: 'Téléréalité', row: 'Téléréalité', movie: null, tv: 10764 },
];
const GENRE_NAMES = {};

const latin = s => !!s && /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{Zs}\p{M}]+$/u.test(s);
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const host = window.chrome && window.chrome.webview;
const send = (...parts) => { if (host) host.postMessage(parts.join('\t')); };
const log = t => send('log', t);
window.addEventListener('error', e => log('erreur JS : ' + e.message + ' @' + e.lineno));
window.addEventListener('unhandledrejection', e => log('promesse : ' + (e.reason && e.reason.message || e.reason)));

const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};

// Profils Kino : chacun a sa liste, son historique, son filtre et ses propres sessions Netflix, Prime et Disney+.
const state = {
  profiles: store.get('kino.profiles', []),
  profile: null,
  svc: 'all',
  accounts: NO_ACCOUNTS(),
  list: [],
  recent: [],
  route: null,
};
const pkey = k => `kino.p.${state.profile}.${k}`;
function loadProfileState() {
  state.svc = store.get(pkey('svc'), 'all');
  if (state.svc !== 'all' && !SERVICES[state.svc]) state.svc = 'all'; // service retiré ou valeur abîmée
  state.accounts = { ...NO_ACCOUNTS(), ...store.get(pkey('accounts'), {}) };
  state.list = store.get(pkey('list'), []);
  state.recent = store.get(pkey('recent'), []);
}

/* ================= Données TMDB ================= */
const cache = new Map();
function tmdb(path, params = {}) {
  const u = new URL(API + path);
  u.searchParams.set('api_key', CFG.tmdb);
  if (!('language' in params)) u.searchParams.set('language', 'fr-FR');
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  const key = u.toString();
  if (cache.has(key)) return cache.get(key);
  const p = fetchRetry(key);
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}
async function fetchRetry(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (r.status === 429 && i < tries) { await sleep(800 * (i + 1)); continue; }
      if (!r.ok) throw new Error('TMDB ' + r.status);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(600 * (i + 1));
    }
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function toItem(r, type) {
  type = r.media_type || type;
  return {
    id: r.id, type,
    title: r.title || r.name || '',
    original: r.original_title || r.original_name || '',
    backdrop: r.backdrop_path || null, poster: r.poster_path || null,
    overview: r.overview || '',
    year: (r.release_date || r.first_air_date || '').slice(0, 4),
    vote: r.vote_average || 0,
    genres: r.genre_ids || (r.genres || []).map(g => g.id),
    svcs: r.svcs || [],
  };
}
const keyOf = it => it.type + ':' + it.id;

// Entrelace plusieurs listes (Netflix / Prime, films / séries) sans doublon ; un titre présent des deux côtés garde les deux badges.
function merge(lists) {
  const out = [], seen = new Map();
  const max = Math.max(0, ...lists.map(l => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) {
    const it = l[i];
    if (!it) continue;
    const k = keyOf(it);
    if (seen.has(k)) { const o = seen.get(k); it.svcs.forEach(s => o.svcs.includes(s) || o.svcs.push(s)); }
    else { seen.set(k, it); out.push(it); }
  }
  return out;
}

const svcList = svc => (svc || state.svc) === 'all' ? ALL_SVCS : [svc || state.svc];

async function discover(type, params = {}, svc, page = 1) {
  const lists = await Promise.all(svcList(svc).map(s =>
    tmdb('/discover/' + type, {
      watch_region: 'FR', with_watch_providers: SERVICES[s].ids.join('|'),
      sort_by: 'popularity.desc', include_adult: false, page, ...params,
    }).then(d => d.results.map(r => { const it = toItem(r, type); it.svcs = [s]; return it; }))
      .catch(e => { log('discover ' + type + ' : ' + e.message); return []; })
  ));
  // Titres sans traduction ni écriture latine (ex. films indiens en devanagari) : illisibles, on les écarte des rangées.
  return merge(lists).filter(it => (it.backdrop || it.poster) && (latin(it.title) || latin(it.original)))
    .map(it => latin(it.title) ? it : { ...it, title: it.original });
}

// Films et séries mélangés pour un genre (ou sans genre).
async function mixed(g, params = {}, svc, page = 1, types = ['movie', 'tv']) {
  const jobs = [];
  for (const type of types) {
    if (g && g[type] == null) continue;
    const p = { ...params, ...(g && g.extra || {}) };
    if (g) p.with_genres = g[type];
    if (type === 'movie') p['primary_release_date.lte'] = TODAY;
    if (type === 'tv' && !g) p.without_genres = '10767,10763'; // ni talk-shows ni infos
    jobs.push(discover(type, p, svc, page));
  }
  return merge(await Promise.all(jobs));
}

async function providersOf(it) {
  try {
    const d = await tmdb(`/${it.type}/${it.id}/watch/providers`, { language: null });
    return svcsFromProviders(d.results && d.results.FR);
  } catch { return []; }
}
function svcsFromProviders(fr) {
  const ids = new Set();
  if (fr) for (const k of ['flatrate', 'ads', 'free']) (fr[k] || []).forEach(p => ids.add(p.provider_id));
  return ALL_SVCS.filter(s => SERVICES[s].ids.some(id => ids.has(id)));
}

// « Pour toi » : recommandations TMDB des titres lancés récemment et de Ma liste. Un titre conseillé par
// plusieurs d'entre eux monte ; les plus récents pèsent plus ; on ne garde que ce qui est sur les services choisis.
async function forYou() {
  const seeds = [...state.recent, ...state.list].filter((x, i, a) => a.findIndex(y => keyOf(y) === keyOf(x)) === i).slice(0, 10);
  if (!seeds.length) return [];
  const mine = new Set(seeds.map(keyOf));
  const votes = new Map();
  await Promise.all(seeds.map(async (s, i) => {
    let d = null;
    try { d = await tmdb(`/${s.type}/${s.id}/recommendations`); } catch { return; }
    (d.results || []).slice(0, 16).forEach((r, j) => {
      const it = toItem(r, s.type);
      if (!it.backdrop || mine.has(keyOf(it)) || !(latin(it.title) || latin(it.original))) return;
      const o = votes.get(keyOf(it)) || { it, score: 0 };
      o.score += (1 - j / 24) * (1 - i / 14) + Math.min(it.vote, 9) / 40;
      votes.set(keyOf(it), o);
    });
  }));
  const pool = [...votes.values()].sort((a, b) => b.score - a.score).slice(0, 40).map(o => o.it);
  await Promise.all(pool.map(async x => { x.svcs = await providersOf(x); }));
  const want = svcList();
  return pool.filter(x => x.svcs.some(s => want.includes(s))).map(x => latin(x.title) ? x : { ...x, title: x.original }).slice(0, 20);
}

async function loadGenreNames() {
  try {
    const [m, t] = await Promise.all([tmdb('/genre/movie/list'), tmdb('/genre/tv/list')]);
    [...m.genres, ...t.genres].forEach(g => { GENRE_NAMES[g.id] = g.name; });
  } catch { }
}

const logoCache = new Map();
function logoOf(it) {
  const k = keyOf(it);
  if (!logoCache.has(k)) {
    logoCache.set(k, tmdb(`/${it.type}/${it.id}/images`, { include_image_language: 'fr,en,null', language: null })
      .then(d => pickLogo(d.logos)).catch(() => null));
  }
  return logoCache.get(k);
}
function pickLogo(logos) {
  if (!logos || !logos.length) return null;
  const by = l => logos.filter(x => x.iso_639_1 === l).sort((a, b) => b.vote_average - a.vote_average)[0];
  const l = by('fr') || by('en') || logos[0];
  return l ? l.file_path : null;
}

/* ================= Lecture et comptes ================= */
function play(it, s) {
  const svc = SERVICES[s];
  if (!svc) return;
  addRecent(it, s);
  playing = { kind: 'tv', it, s };
  const titles = [it.title, it.original].filter((t, i, a) => t && a.indexOf(t) === i).join('||');
  send('play', svc.search(it.title), titles);
}
// Meilleur service pour lancer un titre : le filtre choisi, puis un compte relié, puis le premier proposé.
function bestSvc(it) {
  const l = (it && it.svcs) || [];
  if (l.includes(state.svc)) return state.svc;
  return l.find(s => state.accounts[s]) || l[0];
}
function openService(s, login) { send('open', login ? SERVICES[s].login : SERVICES[s].home); }

function addRecent(it, s) {
  const slim = slimItem(it);
  slim.lastSvc = s;
  slim.at = Date.now();
  state.recent = [slim, ...state.recent.filter(x => keyOf(x) !== keyOf(it))].slice(0, 30);
  store.set(pkey('recent'), state.recent);
}
function slimItem(it) {
  const { id, type, title, original, backdrop, poster, overview, year, vote, genres, svcs } = it;
  return { id, type, title, original, backdrop, poster, overview, year, vote, genres, svcs: [...(svcs || [])] };
}
const inList = it => state.list.some(x => keyOf(x) === keyOf(it));
function toggleList(it) {
  if (inList(it)) {
    state.list = state.list.filter(x => keyOf(x) !== keyOf(it));
    toast(`« ${it.title} » retiré de Ma liste`);
  } else {
    state.list = [slimItem(it), ...state.list];
    toast(`« ${it.title} » ajouté à Ma liste`);
  }
  store.set(pkey('list'), state.list);
  document.querySelectorAll(`[data-list="${keyOf(it)}"]`).forEach(b => setListBtn(b, inList(it)));
}

/* ================= Suggestions du lecteur (mode télé) ================= */
// Le lecteur (tv.js) demande « sugg » quand on ouvre son tiroir ; on répond par des rangées de cartes,
// puis « pick\t<i> » lance la carte choisie.
let playing = null, suggItems = [];
const withTimeout = (p, ms = 9000) => Promise.race([p, new Promise(r => setTimeout(() => r([]), ms))]).catch(() => []);
function suggYt(v, list) {
  return list.filter(x => x && x.id !== v.id).slice(0, 14).map(x => ({ run: () => ytPlay(x), t: x.title, s: x.channel + (x.views ? ' · ' + ytViews(x.views) : ''),
    img: `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`, dur: x.sec ? ytDur(x.sec) : '' }));
}
function suggTv(cur, list) {
  const want = svcList('all');
  return list.filter(x => x && x.backdrop && (!cur || keyOf(x) !== keyOf(cur))).map(x => {
    const s = x.lastSvc && want.includes(x.lastSvc) ? x.lastSvc : (x.svcs || []).find(k => want.includes(k));
    return s ? { run: () => play(x, s), t: x.title, s: [SERVICES[s].name, x.type === 'tv' ? 'Série' : 'Film', x.year].filter(Boolean).join(' · '), img: IMG + 'w780' + x.backdrop } : null;
  }).filter(Boolean).slice(0, 14);
}
async function buildSugg() {
  const rows = [];
  const p = playing;
  if (p && p.kind === 'yt') {
    const v = p.v;
    const words = v.title.replace(/[|:–—\-!?«»"()\[\]]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !FR_WORDS.has(w.toLowerCase())).slice(0, 4).join(' ');
    const [chan, like, mine, best] = await Promise.all([
      withTimeout(ytSearch(v.channel).then(r => r.items.filter(x => x.channel === v.channel))),
      withTimeout(ytSearch(words || v.channel).then(r => ytRank(r.items.filter(x => x.channel !== v.channel)))),
      withTimeout(ytForYou()),
      withTimeout(ytPool().then(a => ytRank(a))),
    ]);
    rows.push({ title: 'À suivre', items: suggYt(v, like) });
    rows.push({ title: 'De la même chaîne', items: suggYt(v, chan) });
    rows.push({ title: 'Pour toi', items: suggYt(v, mine) });
    rows.push({ title: 'Le meilleur du moment', items: suggYt(v, best) });
    rows.push({ title: 'Reprendre', items: suggYt(v, ytRecent()) });
  } else {
    const cur = p && p.it;
    let like = [];
    if (cur) {
      like = await withTimeout((async () => {
        const d = await tmdb(`/${cur.type}/${cur.id}/recommendations`);
        const pool = (d.results || []).map(r => toItem(r, cur.type)).filter(x => x.backdrop).slice(0, 18);
        await Promise.all(pool.map(async x => { x.svcs = await providersOf(x); }));
        return pool;
      })());
    }
    const [mine, pop] = await Promise.all([withTimeout(forYou()), withTimeout(mixed(null, {}, p ? p.s : undefined))]);
    if (cur) rows.push({ title: 'Dans le même esprit', items: suggTv(cur, like) });
    rows.push({ title: 'Pour toi', items: suggTv(cur, mine) });
    rows.push({ title: 'Reprendre', items: suggTv(cur, state.recent) });
    rows.push({ title: p ? 'Populaire sur ' + SERVICES[p.s].name : 'Populaire', items: suggTv(cur, pop) });
    rows.push({ title: 'Ma liste', items: suggTv(cur, state.list) });
  }
  suggItems = [];
  const out = rows.filter(r => r.items.length).map(r => ({ title: r.title, items: r.items.map(x => { suggItems.push(x.run); return { i: suggItems.length - 1, t: x.t, s: x.s, img: x.img, dur: x.dur }; }) }));
  send('sugg', JSON.stringify({ rows: out }).replace(/\t/g, ' '));
}

if (host) host.addEventListener('message', e => {
  const [kind, data] = String(e.data).split('\t');
  if (kind === 'yt') { ytReply(String(e.data)); return; }
  if (kind === 'sugg') { buildSugg().catch(err => { log('suggestions : ' + err.message); send('sugg', '{"rows":[]}'); }); return; }
  if (kind === 'pick') { const run = suggItems[+data]; if (run) run(); return; }
  if (kind === 'accounts') {
    try { state.accounts = JSON.parse(data); } catch { }
    store.set(pkey('accounts'), state.accounts);
    paintAccounts();
  } else if (kind === 'home') {
    // Retour du lecteur : rafraîchir ce qui dépend de l'historique.
    if (state.route && (state.route.view === 'home' || state.route.view === 'mylist' || state.route.view === 'accounts' || state.route.view === 'youtube')) render(state.route, true);
  }
});
function paintAccounts() {
  $('#accountsBtn .dot.n').classList.toggle('on', !!state.accounts.netflix);
  $('#accountsBtn .dot.p').classList.toggle('on', !!state.accounts.prime);
  $('#accountsBtn .dot.d').classList.toggle('on', !!state.accounts.disney);
  document.querySelectorAll('[data-acc]').forEach(el => {
    const s = el.dataset.acc, on = !!state.accounts[s];
    $('.status', el).classList.toggle('on', on);
    $('.status span', el).textContent = on ? 'Connecté' : 'Non connecté';
    $('[data-act="login"]', el).hidden = on;
    $('[data-act="logout"]', el).hidden = !on;
  });
  const w = $('.welcome');
  if (w && allLinked()) w.remove();
}

/* ================= Icônes ================= */
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>',
  info: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2zm0-8h-2V7h2z"/></svg>',
  film: '<svg viewBox="0 0 24 24"><path d="M10 8.6v6.8l5.6-3.4zM12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16z"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};
const badgeHtml = (svcs, big) => `<span class="badges">${(svcs || []).map(s =>
  `<span class="badge ${s}${big ? ' big' : ''}">${BADGE[s]}</span>`).join('')}</span>`;
function setListBtn(b, on) {
  b.innerHTML = on ? ICON.check : ICON.plus;
  b.title = on ? 'Retirer de Ma liste' : 'Ajouter à Ma liste';
}

/* ================= Cartes ================= */
function imgTag(path, size, cls, alt = '') {
  if (!path) return '';
  return `<img class="${cls}" src="${IMG}${size}${path}" alt="${esc(alt)}" loading="lazy" decoding="async" onload="this.classList.add('ok')">`;
}

function card(it, opts = {}) {
  const el = document.createElement('button');
  el.className = 'card' + (opts.off ? ' off' : '');
  const poster = opts.poster ? !!it.poster || !it.backdrop : !it.backdrop && !!it.poster;
  const pic = poster ? imgTag(it.poster, 'w342', 'pic', it.title) : imgTag(it.backdrop, 'w780', 'pic', it.title);
  const year = it.year ? `<small>${it.type === 'tv' ? 'Série' : 'Film'} · ${it.year}</small>` : '';
  el.innerHTML = `<div class="art">${pic}<div class="shade"></div>
    ${opts.resume ? `<span class="play-glyph">${ICON.play}</span>` : ''}
    ${poster ? '' : `<div class="cap">${esc(it.title)}${opts.resume ? `<small>Sur ${SERVICES[it.lastSvc] ? SERVICES[it.lastSvc].name : ''}</small>` : year}</div>`}
    ${opts.off ? '<span class="off-note">Indisponible</span>' : badgeHtml(opts.resume ? [it.lastSvc] : it.svcs)}</div>`;
  el.addEventListener('click', () => opts.resume && it.lastSvc ? play(it, it.lastSvc) : openDetail(it));
  if (opts.resume) el.addEventListener('contextmenu', e => { e.preventDefault(); openDetail(it); });
  return el;
}
function topCard(it, n) {
  const el = document.createElement('button');
  el.className = 'card top-card';
  el.innerHTML = `<span class="num">${n}</span><div class="art">${imgTag(it.poster, 'w342', 'pic', it.title)}${badgeHtml(it.svcs)}</div>`;
  el.addEventListener('click', () => openDetail(it));
  return el;
}
function skeletons(n) { return Array.from({ length: n }, () => '<div class="skel"></div>').join(''); }

/* ================= Rangées ================= */
// Une rangée se charge quand elle approche de l'écran.
// Un saut de défilement (touche Fin, barre de défilement) passe par-dessus des rangées sans les croiser :
// l'observateur ne les voit jamais. Au défilement, on charge aussi celles restées au-dessus ou près de l'écran.
const lazyWaiting = new Set();
const lazyLoad = sec => { lazyWaiting.delete(sec); lazy.unobserve(sec); if (sec.isConnected) sec._load(); };
const lazy = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting || e.boundingClientRect.bottom < 0) lazyLoad(e.target);
}, { rootMargin: '600px 0px' });
let lazyTick = 0;
addEventListener('scroll', () => {
  if (lazyTick) return;
  lazyTick = requestAnimationFrame(() => {
    lazyTick = 0;
    for (const sec of [...lazyWaiting]) {
      if (!sec.isConnected) { lazyWaiting.delete(sec); lazy.unobserve(sec); continue; }
      if (sec.getBoundingClientRect().top < innerHeight + 600) lazyLoad(sec);
    }
  });
}, { passive: true });

function row(title, loader, opts = {}) {
  const sec = document.createElement('section');
  sec.className = 'row';
  const kind = opts.top ? 'top' : opts.poster ? 'posters' : '';
  sec.innerHTML = `<div class="row-head"><h2>${esc(title)}</h2>${opts.more ? '<button class="more">Tout voir ›</button>' : ''}</div>
    <div class="track-wrap"><button class="arrow l" aria-label="Précédent">${ICON.left}</button>
    <div class="track ${kind}">${skeletons(8)}</div>
    <button class="arrow r" aria-label="Suivant">${ICON.right}</button></div>`;
  if (opts.more) $('.more', sec).addEventListener('click', opts.more);
  const track = $('.track', sec), l = $('.arrow.l', sec), r = $('.arrow.r', sec);
  const arrows = () => {
    l.classList.toggle('show', track.scrollLeft > 4);
    r.classList.toggle('show', track.scrollLeft + track.clientWidth < track.scrollWidth - 4);
  };
  const page = dir => track.scrollBy({ left: dir * (track.clientWidth - 120), behavior: 'smooth' });
  l.addEventListener('click', () => page(-1));
  r.addEventListener('click', () => page(1));
  track.addEventListener('scroll', arrows, { passive: true });
  // Molette verticale sur une rangée : on laisse défiler la page (pas de détournement), Maj+molette défile la rangée.
  sec._load = async () => {
    let items = [];
    try { items = await loader(); } catch (e) { log('rangée ' + title + ' : ' + e.message); }
    if (!items.length) { sec.remove(); return; }
    track.innerHTML = '';
    if (opts.top) items.slice(0, 10).forEach((it, i) => track.append(topCard(it, i + 1)));
    else items.forEach(it => track.append(opts.yt ? ytCard(it, opts) : card(it, opts)));
    requestAnimationFrame(arrows);
  };
  lazyWaiting.add(sec);
  lazy.observe(sec);
  return sec;
}

/* ================= Hero ================= */
function hero(loader) {
  const el = document.createElement('section');
  el.className = 'hero';
  let timer = null, idx = 0, slides = [];
  const go = i => {
    if (!slides.length) return;
    idx = (i + slides.length) % slides.length;
    slides.forEach((s, j) => s.classList.toggle('on', j === idx));
    el.querySelectorAll('.hero-dots button').forEach((d, j) => d.classList.toggle('on', j === idx));
  };
  const auto = () => { clearInterval(timer); timer = setInterval(() => { if (!document.hidden && el.isConnected) go(idx + 1); else if (!el.isConnected) clearInterval(timer); }, 9000); };
  el.addEventListener('mouseenter', () => clearInterval(timer));
  el.addEventListener('mouseleave', auto);
  (async () => {
    let items = [];
    try { items = (await loader()).filter(it => it.backdrop && it.overview).slice(0, 6); } catch (e) { log('hero : ' + e.message); }
    if (!items.length) { el.remove(); return; }
    for (const it of items) {
      const s = document.createElement('div');
      s.className = 'hero-slide';
      const genres = it.genres.slice(0, 2).map(g => GENRE_NAMES[g]).filter(Boolean);
      s.innerHTML = `<img class="bg" src="${IMG}original${it.backdrop}" alt="">
        <div class="hero-info">
          <div class="logo-slot"><h1 class="hero-title display">${esc(it.title)}</h1></div>
          <div class="hero-meta">${badgeHtml(it.svcs, true)}<span>${it.type === 'tv' ? 'Série' : 'Film'}</span>
            ${it.year ? `<span class="sep">·</span><span>${it.year}</span>` : ''}
            ${genres.length ? `<span class="sep">·</span><span>${esc(genres.join(', '))}</span>` : ''}</div>
          <p class="hero-overview">${esc(it.overview)}</p>
          <div class="actions">
            <button class="btn btn-play" data-act="play">${ICON.play}Lecture</button>
            <button class="btn btn-glass" data-act="info">${ICON.info}Plus d'infos</button>
            <button class="btn btn-glass btn-round" data-list="${keyOf(it)}"></button>
          </div></div>`;
      setListBtn($('[data-list]', s), inList(it));
      $('[data-act="play"]', s).addEventListener('click', () => play(it, bestSvc(it)));
      $('[data-act="info"]', s).addEventListener('click', () => openDetail(it));
      $('[data-list]', s).addEventListener('click', () => toggleList(it));
      logoOf(it).then(p => {
        if (!p) return;
        const img = new Image();
        img.className = 'hero-logo';
        img.alt = it.title;
        img.onload = () => $('.logo-slot', s).replaceChildren(img);
        img.src = IMG + 'w500' + p;
      });
      el.append(s);
      slides.push(s);
    }
    if (slides.length > 1) {
      const dots = document.createElement('div');
      dots.className = 'hero-dots';
      slides.forEach((_, i) => { const d = document.createElement('button'); d.setAttribute('aria-label', 'Titre ' + (i + 1)); d.onclick = () => { go(i); auto(); }; dots.append(d); });
      el.append(dots);
    }
    go(0);
    auto();
  })();
  return el;
}

/* ================= Vues ================= */
const main = $('#main');

function viewEl(cls = '') {
  const v = document.createElement('div');
  v.className = 'view ' + cls;
  return v;
}
function pageHead(title, sub) {
  const h = document.createElement('div');
  h.className = 'page-head';
  h.innerHTML = `<h1 class="display">${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}`;
  return h;
}
const svcLabel = () => state.svc === 'all' ? 'Netflix, Prime Video et Disney+' : SERVICES[state.svc].name;

function viewHome() {
  const v = viewEl();
  v.append(hero(() => mixed(null, {}, undefined, 1)));
  const rows = document.createElement('div');
  rows.className = 'rows';
  if (!allLinked()) {
    const w = document.createElement('div');
    w.className = 'welcome';
    w.innerHTML = `<div><h3>Relie tes comptes</h3><p>Connecte Netflix, Prime Video et Disney+ une seule fois : Kino lance ensuite tout depuis ici.</p></div>
      <button class="btn btn-play">Connecter</button>`;
    $('button', w).onclick = () => navigate({ view: 'accounts' });
    rows.append(w);
  }
  const recent = state.recent.filter(it => state.svc === 'all' || it.lastSvc === state.svc);
  if (recent.length) rows.append(row('Reprendre', async () => recent, { resume: true }));
  if (state.list.length) rows.append(row('Ma liste', async () => state.list.filter(it => state.svc === 'all' || it.svcs.includes(state.svc)), { more: () => navigate({ view: 'mylist' }) }));
  if (state.recent.length || state.list.length) {
    const me = currentProfile();
    rows.append(row(me ? `Pour toi, ${me.name}` : 'Pour toi', forYou));
  }
  for (const s of svcList()) rows.append(row('Populaire sur ' + SERVICES[s].name, () => mixed(null, {}, s)));
  rows.append(row('Top 10 des films en France', () => discover('movie', { 'primary_release_date.lte': TODAY }), { top: true }));
  rows.append(row('Top 10 des séries en France', () => discover('tv', { without_genres: '10767,10763' }), { top: true }));
  rows.append(row('Nouveautés', () => mixed(null, { sort_by: 'primary_release_date.desc', 'vote_count.gte': 30 }, undefined, 1, ['movie'])
    .then(a => a.length ? a : []), {}));
  rows.append(row('Séries du moment', () => discover('tv', { sort_by: 'first_air_date.desc', 'first_air_date.lte': TODAY, 'vote_count.gte': 15, without_genres: '10767,10763' })));
  rows.append(row('Acclamés par la critique', () => mixed(null, { sort_by: 'vote_average.desc', 'vote_count.gte': 1500 })));
  for (const g of GENRES) rows.append(row(g.row, () => mixed(g), { more: () => navigate({ view: 'genre', genre: g.key }) }));
  v.append(rows);
  return v;
}

function viewType(type) {
  const v = viewEl();
  v.append(hero(() => discover(type, type === 'movie' ? { 'primary_release_date.lte': TODAY } : { without_genres: '10767,10763' })));
  const genres = GENRES.filter(g => g[type] != null);
  const chips = document.createElement('div');
  chips.className = 'chips';
  chips.innerHTML = genres.map(g => `<button class="chip" data-g="${g.key}">${esc(g.label)}</button>`).join('');
  chips.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) navigate({ view: 'genre', genre: b.dataset.g, type }); });
  const rows = document.createElement('div');
  rows.className = 'rows';
  rows.append(chips);
  const noun = type === 'movie' ? 'films' : 'séries';
  rows.append(row(`Top 10 des ${noun}`, () => discover(type, type === 'movie' ? { 'primary_release_date.lte': TODAY } : { without_genres: '10767,10763' }), { top: true }));
  for (const s of svcList()) rows.append(row(`${cap(noun)} ${SERVICES[s].name}`, () => discover(type, {}, s, 2)));
  for (const g of genres) rows.append(row(g.row, () => mixed(g, {}, undefined, 1, [type]), { more: () => navigate({ view: 'genre', genre: g.key, type }) }));
  v.append(rows);
  return v;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

// Grille qui se remplit en continu quand on descend.
function infiniteGrid(fetchPage, opts = {}) {
  const wrap = document.createElement('div');
  const grid = document.createElement('div');
  grid.className = 'grid' + (opts.poster ? ' posters' : '');
  grid.innerHTML = skeletons(12);
  const sentinel = document.createElement('div');
  sentinel.className = 'sentinel';
  wrap.append(grid, sentinel);
  let page = 1, busy = false, done = false, first = true;
  const seen = new Set();
  const more = async () => {
    if (busy || done) return;
    busy = true;
    let items = [];
    try { items = await fetchPage(page++); } catch (e) { log('grille : ' + e.message); }
    if (first) { grid.innerHTML = ''; first = false; }
    const fresh = items.filter(it => !it.skip && !seen.has(keyOf(it)) && seen.add(keyOf(it)));
    fresh.forEach(it => grid.append(opts.yt ? ytCard(it, opts) : card(it, opts)));
    if (!items.length || page > 25) done = true;
    if (!grid.children.length && done) wrap.innerHTML = `<div class="empty"><strong>Rien ici</strong>${esc(opts.empty || 'Aucun titre trouvé sur ' + svcLabel() + '.')}</div>`;
    busy = false;
    // Fin de liste ou page quittée : on lâche l'observateur.
    if (done || !wrap.isConnected) { io.disconnect(); return; }
    // Écran encore vide sous la grille : on enchaîne.
    if (sentinel.getBoundingClientRect().top < innerHeight + 600) more();
  };
  const io = new IntersectionObserver(es => { if (es[0].isIntersecting) more(); }, { rootMargin: '900px 0px' });
  io.observe(sentinel);
  return wrap;
}

function viewGenre(route) {
  const g = GENRES.find(x => x.key === route.genre) || GENRES[0];
  const types = route.type ? [route.type] : ['movie', 'tv'];
  const v = viewEl('no-hero');
  const real = types.filter(t => g[t] != null);
  const what = real.length === 2 ? 'Films et séries' : real[0] === 'movie' ? 'Films' : 'Séries';
  v.append(pageHead(g.label, `${what} · ${svcLabel()}`));
  const chips = document.createElement('div');
  chips.className = 'chips';
  chips.innerHTML = GENRES.filter(x => types.some(t => x[t] != null))
    .map(x => `<button class="chip${x.key === g.key ? ' on' : ''}" data-g="${x.key}">${esc(x.label)}</button>`).join('');
  chips.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) navigate({ view: 'genre', genre: b.dataset.g, type: route.type }, true); });
  v.append(chips);
  v.append(infiniteGrid(p => mixed(g, {}, undefined, p, types)));
  requestAnimationFrame(() => { const on = $('.chip.on', chips); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' }); });
  return v;
}

function viewMyList() {
  const v = viewEl('no-hero');
  v.append(pageHead('Ma liste', 'Tes titres de côté et ce que tu as lancé récemment.'));
  const list = state.list.filter(it => state.svc === 'all' || it.svcs.includes(state.svc));
  if (!list.length && !state.recent.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.innerHTML = '<strong>Ta liste est vide</strong>Ajoute un film ou une série avec le bouton +.';
    v.append(e);
    return v;
  }
  if (list.length) {
    const grid = document.createElement('div');
    grid.className = 'grid';
    list.forEach(it => grid.append(card(it)));
    v.append(grid);
  }
  if (state.recent.length) {
    const rows = document.createElement('div');
    rows.className = 'rows';
    rows.style.marginTop = '30px';
    rows.append(row('Lancés récemment', async () => state.recent, { resume: true }));
    v.append(rows);
  }
  return v;
}

function viewSearch(q) {
  const v = viewEl('no-hero');
  v.append(pageHead(`« ${q} »`, `Résultats sur ${svcLabel()}`));
  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.innerHTML = skeletons(8);
  v.append(grid);
  (async () => {
    let res = [];
    try {
      const [a, b] = await Promise.all([tmdb('/search/multi', { query: q, include_adult: false }), tmdb('/search/multi', { query: q, include_adult: false, page: 2 })]);
      res = [...a.results, ...b.results].filter(r => r.media_type === 'movie' || r.media_type === 'tv').map(r => toItem(r)).filter(it => it.backdrop || it.poster);
    } catch (e) { log('recherche : ' + e.message); }
    // Une seule recherche affichée : si l'utilisateur a retapé entre-temps, on abandonne.
    if (!v.isConnected) return;
    await Promise.all(res.map(async it => { it.svcs = await providersOf(it); }));
    if (!v.isConnected) return;
    const want = svcList();
    const on = res.filter(it => it.svcs.some(s => want.includes(s)));
    const off = res.filter(it => !it.svcs.some(s => want.includes(s))).slice(0, 8);
    grid.innerHTML = '';
    on.forEach(it => grid.append(card(it)));
    if (!on.length) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.innerHTML = `<strong>Pas sur ${esc(svcLabel())}</strong>Aucun titre correspondant n'est disponible en France sur ${esc(svcLabel())}.`;
      grid.before(e);
    }
    if (off.length) {
      const h = document.createElement('div');
      h.className = 'row-head';
      h.style.marginTop = '24px';
      h.innerHTML = '<h2>Ailleurs</h2>';
      const g2 = document.createElement('div');
      g2.className = 'grid';
      off.forEach(it => g2.append(card(it, { off: true })));
      v.append(h, g2);
    }
  })();
  return v;
}

function viewAccounts() {
  const v = viewEl('no-hero');
  const me = currentProfile();
  v.append(pageHead('Comptes', `Comptes de ${me ? me.name : 'ce profil'}. Chaque profil Kino garde ses propres connexions : connecte-toi une fois, Kino s'en souvient.`));
  const box = document.createElement('div');
  box.className = 'accounts';
  box.innerHTML = ALL_SVCS.map(s => `<div class="acc ${s}" data-acc="${s}">
      <div class="logo">${LOGO[s]}</div>
      <div class="status"><i></i><span>…</span></div>
      <div class="actions">
        <button class="btn btn-play" data-act="login">Se connecter</button>
        <button class="btn btn-${s}" data-act="open">${ICON.play}Ouvrir ${SERVICES[s].name}</button>
        <button class="btn btn-glass" data-act="logout">Se déconnecter</button>
      </div></div>`).join('');
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const s = b.closest('[data-acc]').dataset.acc;
    if (b.dataset.act === 'login') openService(s, true);
    else if (b.dataset.act === 'open') openService(s, false);
    else if (b.dataset.act === 'logout') { send('logout', s); toast(`Déconnecté de ${SERVICES[s].name}`); }
  });
  v.append(box);
  const n = document.createElement('p');
  n.className = 'note';
  n.textContent = "Pendant la lecture, la flèche retour (ou Échap) ramène à Kino. Sur Prime Video, clique sur « S'identifier » en haut à droite de la page qui s'ouvre. Les mots de passe restent chez Netflix, Amazon et Disney : Kino ne voit que la session ouverte sur ce PC.";
  v.append(n);
  requestAnimationFrame(paintAccounts);
  send('accounts');
  return v;
}

/* ================= Fiche détaillée ================= */
const sheet = $('#sheet'), sheetBody = $('#sheetBody');
let sheetToken = 0;

function closeSheet() {
  if (sheet.hidden) return;
  sheet.classList.remove('open');
  document.body.classList.remove('locked');
  const t = ++sheetToken;
  setTimeout(() => { if (t === sheetToken) { sheet.hidden = true; sheetBody.innerHTML = ''; } }, 380);
}
sheet.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === sheet) closeSheet(); });

async function openDetail(it) {
  const token = ++sheetToken;
  sheet.hidden = false;
  document.body.classList.add('locked');
  sheet.scrollTop = 0;
  renderSheet(it, null);
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add('open')));
  let d = null;
  try {
    // Les noms des personnes sont plus fiables en anglais (en français, TMDB garde parfois l'écriture d'origine).
    const [main, credits] = await Promise.all([
      tmdb(`/${it.type}/${it.id}`, {
        append_to_response: 'videos,images,recommendations,similar,watch/providers,release_dates,content_ratings',
        include_image_language: 'fr,en,null', include_video_language: 'fr,en',
      }),
      tmdb(`/${it.type}/${it.id}/credits`, { language: 'en-US' }).catch(() => null),
    ]);
    d = { ...main, credits };
  } catch (e) { log('fiche : ' + e.message); }
  if (token !== sheetToken || !d) return;
  const full = toItem(d, it.type);
  full.svcs = svcsFromProviders(d['watch/providers'] && d['watch/providers'].results && d['watch/providers'].results.FR);
  renderSheet(full, d);
}

function certification(d, type) {
  try {
    if (type === 'movie') {
      const fr = d.release_dates.results.find(r => r.iso_3166_1 === 'FR');
      const c = fr && fr.release_dates.map(x => x.certification).find(Boolean);
      return c ? (/^\d+$/.test(c) ? '-' + c : c) : '';
    }
    const fr = d.content_ratings.results.find(r => r.iso_3166_1 === 'FR');
    return fr && fr.rating ? (/^\d+$/.test(fr.rating) ? '-' + fr.rating : fr.rating) : '';
  } catch { return ''; }
}

function renderSheet(it, d) {
  const logo = d ? pickLogo(d.images && d.images.logos) : null;
  const meta = [];
  if (d) {
    const c = certification(d, it.type);
    if (it.year) meta.push(`<span>${it.year}</span>`);
    if (it.type === 'movie' && d.runtime) meta.push(`<span>${Math.floor(d.runtime / 60)} h ${String(d.runtime % 60).padStart(2, '0')}</span>`);
    if (it.type === 'tv' && d.number_of_seasons) meta.push(`<span>${d.number_of_seasons} saison${d.number_of_seasons > 1 ? 's' : ''}</span>`);
    if (c) meta.push(`<span class="pill">${esc(c)}</span>`);
    if (it.vote) meta.push(`<span><span class="star">★</span> ${it.vote.toFixed(1)}</span>`);
  }
  const trailer = d && pickTrailer(d.videos && d.videos.results);
  const playBtns = (it.svcs || []).map(s =>
    `<button class="btn ${it.svcs.length > 1 ? 'btn-' + s : 'btn-play'}" data-play="${s}">${ICON.play}Lecture${it.svcs.length > 1 ? ' · ' + SERVICES[s].name : ` <span class="svc-tag">${SERVICES[s].name}</span>`}</button>`).join('');
  const genres = d ? (d.genres || []).map(g => g.name).join(', ') : '';
  const cast = d && d.credits ? d.credits.cast.slice(0, 12).map(c => ({ ...c, name: personName(c) })) : [];
  const crew = d && d.credits ? d.credits.crew : [];
  const directors = it.type === 'movie' ? crew.filter(c => c.job === 'Director').map(personName) : (d && d.created_by || []).map(personName);
  let avail = '';
  if (d && !it.svcs.length) {
    const fr = d['watch/providers'] && d['watch/providers'].results && d['watch/providers'].results.FR;
    const elsewhere = fr ? [...(fr.flatrate || []), ...(fr.ads || [])].map(p => p.provider_name) : [];
    avail = `<div class="avail"><b>Pas sur Netflix, Prime Video ni Disney+ en France.</b>${elsewhere.length ? ' Disponible sur : ' + esc([...new Set(elsewhere)].join(', ')) + '.' : ''}</div>`;
  }
  sheetBody.innerHTML = `
    <button class="sheet-close" data-close aria-label="Fermer">${ICON.close}</button>
    <div class="sheet-hero">
      ${it.backdrop ? `<img src="${IMG}w1280${it.backdrop}" alt="">` : ''}
      <div class="head">
        ${logo ? `<img class="hero-logo" src="${IMG}w500${logo}" alt="${esc(it.title)}">` : `<h1 class="hero-title display">${esc(it.title)}</h1>`}
        <div class="actions">
          ${playBtns}
          ${trailer ? `<button class="btn btn-glass" data-act="trailer">${ICON.film}Bande-annonce</button>` : ''}
          <button class="btn btn-glass btn-round" data-list="${keyOf(it)}"></button>
        </div>
      </div>
    </div>
    <div class="sheet-content">
      <div>
        <div class="meta-line">${badgeHtml(it.svcs, true)}${meta.join('')}</div>
        <p class="overview">${esc(it.overview || (d ? 'Pas de résumé en français.' : ''))}</p>
        ${avail}
      </div>
      <div class="side"><dl>
        ${genres ? `<dt>Genres</dt><dd>${esc(genres)}</dd>` : ''}
        ${directors.length ? `<dt>${it.type === 'movie' ? 'Réalisation' : 'Création'}</dt><dd>${esc(directors.join(', '))}</dd>` : ''}
        ${cast.length ? `<dt>Avec</dt><dd>${esc(cast.slice(0, 4).map(c => c.name).join(', '))}</dd>` : ''}
        ${it.original && it.original !== it.title ? `<dt>Titre original</dt><dd>${esc(it.original)}</dd>` : ''}
      </dl></div>
    </div>
    ${it.type === 'tv' && d && d.seasons ? '<div class="section" data-sec="episodes"></div>' : ''}
    ${cast.length ? `<div class="section"><h3>Distribution</h3><div class="cast">${cast.map(c => `<figure>
        ${c.profile_path ? `<img src="${IMG}w185${c.profile_path}" alt="" loading="lazy">` : '<div class="ph"></div>'}
        <figcaption><b>${esc(c.name)}</b><span>${esc(c.character || '')}</span></figcaption></figure>`).join('')}</div></div>` : ''}
    ${d ? '<div class="section" data-sec="similar"></div>' : ''}`;

  setListBtn($('[data-list]', sheetBody), inList(it));
  $('[data-list]', sheetBody).addEventListener('click', () => toggleList(it));
  sheetBody.querySelectorAll('[data-play]').forEach(b => b.addEventListener('click', () => play(it, b.dataset.play)));
  const tb = $('[data-act="trailer"]', sheetBody);
  if (tb) tb.addEventListener('click', () => {
    const h = $('.sheet-hero', sheetBody);
    h.classList.add('video');
    h.insertAdjacentHTML('afterbegin', `<iframe src="https://www.youtube-nocookie.com/embed/${trailer.key}?autoplay=1&rel=0&modestbranding=1&hl=fr" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`);
    sheet.scrollTo({ top: 0, behavior: 'smooth' });
  });
  if (d && it.type === 'tv' && d.seasons) episodes(it, d, $('[data-sec="episodes"]', sheetBody));
  if (d) similar(it, d, $('[data-sec="similar"]', sheetBody));
}

// TMDB renvoie parfois le nom d'une personne dans son écriture d'origine : on garde la version latine quand elle existe.
function personName(c) {
  if (latin(c.name)) return c.name;
  if (latin(c.original_name)) return c.original_name;
  return c.name;
}

function pickTrailer(videos) {
  if (!videos || !videos.length) return null;
  const yt = videos.filter(v => v.site === 'YouTube');
  const score = v => (v.type === 'Trailer' ? 4 : v.type === 'Teaser' ? 2 : 0) + (v.iso_639_1 === 'fr' ? 3 : 0) + (v.official ? 1 : 0);
  return yt.sort((a, b) => score(b) - score(a))[0] || null;
}

function episodes(it, d, box) {
  const seasons = d.seasons.filter(s => s.season_number > 0 && s.episode_count > 0);
  if (!seasons.length) { box.remove(); return; }
  box.innerHTML = `<h3>Épisodes</h3><div class="seasons">${seasons.map((s, i) =>
    `<button class="chip${i === 0 ? ' on' : ''}" data-s="${s.season_number}">${esc(s.name || 'Saison ' + s.season_number)}</button>`).join('')}</div><div class="episodes"></div>`;
  const list = $('.episodes', box);
  const load = async n => {
    list.innerHTML = '<div class="spinner"></div>';
    let s = null;
    try { s = await tmdb(`/tv/${it.id}/season/${n}`); } catch { }
    if (!s) { list.innerHTML = ''; return; }
    list.innerHTML = '';
    for (const ep of s.episodes) {
      const b = document.createElement('button');
      b.className = 'ep';
      b.innerHTML = `<span class="n">${ep.episode_number}</span><div class="still">${ep.still_path ? `<img src="${IMG}w300${ep.still_path}" alt="" loading="lazy">` : ''}</div>
        <div><b>${esc(ep.name || 'Épisode ' + ep.episode_number)}${ep.runtime ? ` <span style="color:var(--text-3);font-weight:500">· ${ep.runtime} min</span>` : ''}</b><p>${esc(ep.overview || '')}</p></div>`;
      b.addEventListener('click', () => { if (it.svcs.length) play(it, bestSvc(it)); else toast("Cette série n'est pas sur Netflix, Prime Video ni Disney+."); });
      list.append(b);
    }
  };
  box.querySelector('.seasons').addEventListener('click', e => {
    const c = e.target.closest('[data-s]');
    if (!c) return;
    box.querySelectorAll('.seasons .chip').forEach(x => x.classList.toggle('on', x === c));
    load(c.dataset.s);
  });
  load(seasons[0].season_number);
}

async function similar(it, d, box) {
  const pool = merge([
    (d.recommendations && d.recommendations.results || []).map(r => toItem(r, it.type)),
    (d.similar && d.similar.results || []).map(r => toItem(r, it.type)),
  ]).filter(x => x.backdrop).slice(0, 24);
  await Promise.all(pool.map(async x => { x.svcs = await providersOf(x); }));
  const want = svcList();
  const ok = pool.filter(x => x.svcs.some(s => want.includes(s))).slice(0, 9);
  if (!box.isConnected) return;
  if (!ok.length) { box.remove(); return; }
  box.innerHTML = '<h3>Dans le même esprit</h3><div class="grid"></div>';
  ok.forEach(x => $('.grid', box).append(card(x)));
}

/* ================= YouTube ================= */
// Vidéos françaises de plus de 30 minutes. L'hôte relaie l'API interne de YouTube (pas de clé, pas de CORS côté page).
// Seul le vrai WebView2 sait relayer : le faux hôte du mobile n'a pas postMessageWithAdditionalObjects.
const YT_OK = !!(host && host.postMessageWithAdditionalObjects);
const YT_MIN = 30 * 60;
const YT_LONG = 'EgIYAg%3D%3D';          // filtre « plus de 20 min »
const YT_LONG_MONTH = 'EgQIBBgC';        // plus de 20 min, mis en ligne ce mois-ci
const YT_THEMES = [
  { key: 'humour', label: 'Humour et spectacles', q: ['spectacle humour en entier', 'stand up français'] },
  { key: 'divert', label: 'Émissions et défis', q: ['émission divertissement', 'défi 24h'] },
  { key: 'podcast', label: 'Podcasts et discussions', q: ['podcast humour', 'podcast youtubeur'] },
  { key: 'jeux', label: 'Jeux vidéo', q: ['jeux vidéo documentaire', "let's play français"] },
  { key: 'cine', label: 'Cinéma et séries', q: ['analyse film', 'anecdotes cinéma'] },
  { key: 'mystere', label: 'Mystères et légendes', q: ['mystère inexpliqué', 'légendes urbaines'] },
  { key: 'science', label: 'Sciences et espace', q: ['vulgarisation scientifique', 'univers espace documentaire'] },
  { key: 'nature', label: 'Animaux et nature', q: ['documentaire animaux', 'documentaire nature'] },
  { key: 'voyage', label: 'Voyages', q: ['voyage vlog', 'road trip'] },
  { key: 'cuisine', label: 'Cuisine', q: ['recette cuisine', 'gastronomie'] },
  { key: 'sport', label: 'Sport', q: ['football documentaire', 'sport documentaire'] },
  { key: 'musique', label: 'Musique et concerts', q: ['concert live entier', 'documentaire musique'] },
  { key: 'tech', label: 'Tech et gadgets', q: ['test gadget', 'setup pc gamer'] },
  { key: 'docu', label: 'Documentaires insolites', q: ['documentaire insolite', 'documentaire complet'] },
];

// Pur divertissement : pas de politique, d'actualité, de guerre ni de faits divers.
const YT_BAN = ('politique|politicien|politiciens|election|elections|electoral|presidentielle|legislatives|municipales|europeennes|macron|le pen|bardella|melenchon|zemmour|attal|barnier|bayrou|retailleau|darmanin|sarkozy|trump|poutine|putin|biden|zelensky|netanyahou|erdogan|'
  + 'gouvernement|ministre|ministres|depute|deputes|senat|senateur|assemblee nationale|parlement|lfi|insoumis|insoumise|rassemblement national|reconquete|extreme droite|extreme gauche|fascisme|fasciste|fascistes|nazi|nazis|nazisme|communisme|dictateur|dictateurs|dictature|'
  + 'guerre|guerres|gaza|israel|palestine|palestinien|hamas|ukraine|russie|iran|terrorisme|terroriste|attentat|attentats|immigration|migrants|migratoire|islamisme|manifestation|manifestations|greve|reforme|retraites|geopolitique|propagande|militant|polemique|complot|'
  + 'meurtre|meurtres|meurtrier|tueur|tueuse|tueurs|assassin|assassinat|criminel|criminelle|viol|pedocriminel|faits divers|proces|'
  + 'actualite|debat|covid|vaccin|rechauffement climatique').split('|');
const YT_BAN_CHANNELS = /bfm|cnews|\blci\b|france ?info|france ?24|france inter|le monde|le figaro|lib[ée]ration|mediapart|blast|thinkerview|sud radio|europe ?1|\brmc\b|public s[ée]nat|\blcp\b|hugo ?d[ée]crypte|\bbrut\b|le m[ée]dia|quotidien|c ce soir|c dans l|euronews|l.express|le point|valeurs actuelles|fronti[èe]res|livre noir|omerta|elucid|cash investigation|compl[ée]ment d.enqu[êe]te|envoy[ée] sp[ée]cial|zone interdite|enqu[êe]te exclusive|sept [àa] huit|pi[èe]ces? [àa] conviction|grandes gueules|tocsin|le crayon|t[ée]l[ée]matin|tf1 info|\bjt\b|news/i;
const ytFold = t => (t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ');
function ytEntertaining(v) {
  if (YT_BAN_CHANNELS.test(v.channel)) return false;
  const t = ' ' + ytFold(v.title + ' ' + v.desc) + ' ';
  return !YT_BAN.some(w => t.includes(' ' + w + ' '));
}

let ytSeq = 0;
const ytWait = new Map(), ytCache = new Map();
function ytCall(endpoint, body) {
  const full = { context: { client: { clientName: 'WEB', clientVersion: '2.20251201.01.00', hl: 'fr', gl: 'FR' } }, ...body };
  const key = endpoint + JSON.stringify(body);
  if (ytCache.has(key)) return ytCache.get(key);
  const p = new Promise((resolve, reject) => {
    if (!YT_OK) return reject(new Error('YouTube indisponible ici'));
    const id = 'y' + (++ytSeq);
    const t = setTimeout(() => { ytWait.delete(id); reject(new Error('YouTube ne répond pas')); }, 20000);
    ytWait.set(id, d => { clearTimeout(t); d.kinoError ? reject(new Error(d.kinoError)) : resolve(d); });
    send('yt', id, endpoint, JSON.stringify(full));
  });
  ytCache.set(key, p);
  p.catch(() => ytCache.delete(key));
  return p;
}
function ytReply(raw) {
  const a = raw.indexOf('\t'), b = raw.indexOf('\t', a + 1);
  const id = raw.slice(a + 1, b), f = ytWait.get(id);
  if (!f) return;
  ytWait.delete(id);
  let d;
  try { d = JSON.parse(raw.slice(b + 1)); } catch (e) { d = { kinoError: 'réponse illisible' }; }
  f(d);
}

const ytText = t => !t ? '' : t.simpleText || (t.runs || []).map(r => r.text).join('');
const ytNum = s => +String(s || '').replace(/\D/g, '') || 0;
function ytSeconds(s) { return String(s || '').split(':').reduce((a, x) => a * 60 + (+x || 0), 0); }
function ytAgeDays(s) {
  const m = String(s || '').match(/(\d+)\s*(seconde|minute|heure|jour|semaine|mois|an)/i);
  if (!m) return 365;
  const n = +m[1], u = m[2].toLowerCase();
  return Math.max(0.5, n * ({ seconde: 1 / 86400, minute: 1 / 1440, heure: 1 / 24, jour: 1, semaine: 7, mois: 30, an: 365 })[u]);
}
function ytDur(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
}
const ytViews = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.', ',') + ' M de vues' : n >= 1e3 ? Math.round(n / 1e3) + ' k vues' : n + ' vues';

// Français : titre en écriture latine, et pas nettement plus de mots anglais que de mots français.
const FR_WORDS = new Set('le la les de des du un une et est pour qui que dans sur au aux en à ce cette il elle on pas plus avec son sa ses mon ma mes ont fait été tout comme quand pourquoi comment ils elles nous vous leur être avoir je tu chez sans entre vie'.split(' '));
const EN_WORDS = new Set('the of and you how why with what is in to my your this that from for are was we they it be his her best ever full world vs'.split(' '));
function looksFrench(t) {
  if (!latin(t)) return false;
  const w = t.toLowerCase().replace(/[’']/g, ' ').split(/[^a-zàâäçéèêëîïôöùûüÿœ]+/).filter(Boolean);
  let fr = 0, en = 0;
  for (const x of w) { if (FR_WORDS.has(x)) fr++; if (EN_WORDS.has(x)) en++; }
  if (/[àâçéèêëîïôûùœ]/i.test(t)) fr++;
  return !(en >= 2 && en > fr);
}

function ytVideos(d) {
  const out = [];
  let next = null;
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o.videoRenderer) {
      const v = o.videoRenderer;
      const sec = ytSeconds(ytText(v.lengthText));
      const thumbs = (v.thumbnail && v.thumbnail.thumbnails) || [];
      const ch = (v.ownerText && v.ownerText.runs || [])[0] || {};
      const chId = ch.navigationEndpoint && ch.navigationEndpoint.browseEndpoint && ch.navigationEndpoint.browseEndpoint.browseId;
      const snip = (v.detailedMetadataSnippets || [])[0];
      out.push({
        type: 'yt', id: v.videoId, title: ytText(v.title), channel: ch.text || '', channelId: chId || '',
        sec, views: ytNum(ytText(v.viewCountText)), age: ytAgeDays(ytText(v.publishedTimeText)),
        published: ytText(v.publishedTimeText), thumb: thumbs.length ? thumbs[thumbs.length - 1].url : '',
        desc: snip ? ytText(snip.snippetText) : '', live: !v.lengthText,
      });
      return;
    }
    if (o.continuationItemRenderer) {
      const c = o.continuationItemRenderer.continuationEndpoint;
      if (c && c.continuationCommand) next = c.continuationCommand.token;
      return;
    }
    for (const k in o) walk(o[k]);
  })(d);
  return { items: out.filter(v => v.id && !v.live && v.sec >= YT_MIN && looksFrench(v.title) && ytEntertaining(v)), next };
}

async function ytSearch(q, params = YT_LONG, token) {
  const d = await ytCall('search', token ? { continuation: token } : { query: q, params });
  return ytVideos(d);
}

// Profil YouTube du profil Kino : ce qu'il a regardé (chaînes, thèmes) nourrit l'algorithme.
const ytRecent = () => store.get(pkey('yt.recent'), []);
const ytList = () => store.get(pkey('yt.list'), []);
function ytSlim(v) {
  const { type, id, title, channel, channelId, sec, views, age, published, thumb, desc, theme } = v;
  return { type, id, title, channel, channelId, sec, views, age, published, thumb, desc, theme };
}
function ytTaste() {
  const ch = new Map(), th = new Map(), seen = new Set();
  ytRecent().forEach((v, i) => {
    const w = 1 / (1 + i / 6);
    seen.add(v.id);
    if (v.channel) ch.set(v.channel, (ch.get(v.channel) || 0) + w);
    if (v.theme) th.set(v.theme, (th.get(v.theme) || 0) + w);
  });
  ytList().forEach(v => { if (v.channel) ch.set(v.channel, (ch.get(v.channel) || 0) + 0.7); if (v.theme) th.set(v.theme, (th.get(v.theme) || 0) + 0.5); });
  return { ch, th, seen };
}
// Note d'une vidéo : audience (vues), vitesse (vues par jour depuis la sortie), goûts du profil, déjà vue = reléguée.
function ytScore(v, taste) {
  const reach = Math.log10(v.views + 10);
  const speed = Math.log10(v.views / v.age + 1);
  let s = 0.5 * reach + 0.6 * speed;
  if (v.age > 1500) s -= 0.4;
  if (taste) {
    s += Math.min(1.2, 0.5 * (taste.ch.get(v.channel) || 0));
    s += Math.min(0.6, 0.3 * (taste.th.get(v.theme) || 0));
    if (taste.seen.has(v.id)) s -= 3;
  }
  return s;
}
// Classe et diversifie : pas plus de 2 vidéos d'une même chaîne dans une rangée.
function ytRank(list, taste = ytTaste(), perChannel = 2) {
  const uniq = new Map();
  list.forEach(v => { if (!uniq.has(v.id)) uniq.set(v.id, v); });
  const sorted = [...uniq.values()].map(v => ({ v, s: ytScore(v, taste) })).sort((a, b) => b.s - a.s).map(x => x.v);
  const per = new Map(), out = [];
  for (const v of sorted) { const n = per.get(v.channel) || 0; if (n < perChannel) { per.set(v.channel, n + 1); out.push(v); } }
  return out;
}
async function ytTheme(t, params) {
  const res = await Promise.all(t.q.map(q => ytSearch(q, params).catch(e => { log('youtube ' + q + ' : ' + e.message); return { items: [] }; })));
  return res.flatMap(r => r.items).map(v => ({ ...v, theme: t.key }));
}
// Réserve commune pour la une et les rangées générales.
let ytPoolP = null;
function ytPool() {
  if (!ytPoolP) ytPoolP = Promise.all(YT_THEMES.slice(0, 5).map(t => ytTheme(t))).then(a => a.flat());
  ytPoolP.catch(() => { ytPoolP = null; });
  return ytPoolP;
}
async function ytForYou() {
  const taste = ytTaste();
  if (!taste.seen.size && !ytList().length) return [];
  const topCh = [...taste.ch.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
  const topTh = [...taste.th.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => YT_THEMES.find(t => t.key === x[0])).filter(Boolean);
  const jobs = [
    ...topCh.map(c => ytSearch(c).then(r => r.items).catch(() => [])),
    ...topTh.map(t => ytTheme(t, YT_LONG_MONTH)),
  ];
  const all = (await Promise.all(jobs)).flat().filter(v => !taste.seen.has(v.id));
  return ytRank(all, taste, 3);
}

function ytThumb(v, big) {
  return big ? `https://i.ytimg.com/vi/${v.id}/maxresdefault.jpg` : (v.thumb || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`);
}
function ytCard(v, opts = {}) {
  const el = document.createElement('button');
  el.className = 'card yt-card';
  el.innerHTML = `<div class="art"><img class="pic" src="${esc(ytThumb(v))}" alt="" loading="lazy" decoding="async" onload="this.classList.add('ok')">
    ${opts.resume ? `<span class="play-glyph">${ICON.play}</span>` : ''}
    <span class="yt-dur">${ytDur(v.sec)}</span></div>
    <div class="yt-cap"><b>${esc(v.title)}</b><small>${esc(v.channel)} · ${esc(ytViews(v.views))}${v.published ? ' · ' + esc(v.published) : ''}</small></div>`;
  el.title = v.title;
  el.addEventListener('click', () => opts.resume ? ytPlay(v) : openYt(v));
  if (opts.resume) el.addEventListener('contextmenu', e => { e.preventDefault(); openYt(v); });
  return el;
}

function ytPlay(v) {
  const r = [{ ...ytSlim(v), at: Date.now() }, ...ytRecent().filter(x => x.id !== v.id)].slice(0, 40);
  store.set(pkey('yt.recent'), r);
  playing = { kind: 'yt', v };
  send('watch', 'https://www.youtube.com/watch?v=' + encodeURIComponent(v.id), v.title);
}
const ytInList = v => ytList().some(x => x.id === v.id);
function ytToggleList(v, b) {
  const on = ytInList(v);
  store.set(pkey('yt.list'), on ? ytList().filter(x => x.id !== v.id) : [ytSlim(v), ...ytList()]);
  toast(on ? `« ${v.title} » retiré de Ma liste` : `« ${v.title} » ajouté à Ma liste`);
  setListBtn(b, !on);
}

function ytHero(loader) {
  const el = document.createElement('section');
  el.className = 'hero yt-hero';
  let timer = null, idx = 0;
  const slides = [];
  const go = i => {
    if (!slides.length) return;
    idx = (i + slides.length) % slides.length;
    slides.forEach((s, j) => s.classList.toggle('on', j === idx));
    el.querySelectorAll('.hero-dots button').forEach((d, j) => d.classList.toggle('on', j === idx));
  };
  const auto = () => { clearInterval(timer); timer = setInterval(() => { if (!el.isConnected) clearInterval(timer); else if (!document.hidden) go(idx + 1); }, 9000); };
  el.addEventListener('mouseenter', () => clearInterval(timer));
  el.addEventListener('mouseleave', auto);
  (async () => {
    let items = [];
    try { items = (await loader()).slice(0, 6); } catch (e) { log('une youtube : ' + e.message); }
    if (!items.length) { el.remove(); return; }
    for (const v of items) {
      const s = document.createElement('div');
      s.className = 'hero-slide';
      s.innerHTML = `<img class="bg" src="${esc(ytThumb(v, true))}" alt="" onerror="this.onerror=null;this.src='${esc(ytThumb(v))}'">
        <div class="hero-info">
          <h1 class="hero-title display yt-title">${esc(v.title)}</h1>
          <div class="hero-meta"><span class="badge yt big">YouTube</span><span>${esc(v.channel)}</span>
            <span class="sep">·</span><span>${ytDur(v.sec)}</span><span class="sep">·</span><span>${esc(ytViews(v.views))}</span>
            ${v.published ? `<span class="sep">·</span><span>${esc(v.published)}</span>` : ''}</div>
          ${v.desc ? `<p class="hero-overview">${esc(v.desc)}</p>` : '<div style="height:18px"></div>'}
          <div class="actions">
            <button class="btn btn-play" data-act="play">${ICON.play}Lecture</button>
            <button class="btn btn-glass" data-act="info">${ICON.info}Plus d'infos</button>
            <button class="btn btn-glass btn-round" data-act="list"></button>
          </div></div>`;
      const lb = $('[data-act="list"]', s);
      setListBtn(lb, ytInList(v));
      $('[data-act="play"]', s).addEventListener('click', () => ytPlay(v));
      $('[data-act="info"]', s).addEventListener('click', () => openYt(v));
      lb.addEventListener('click', () => ytToggleList(v, lb));
      el.append(s);
      slides.push(s);
    }
    if (slides.length > 1) {
      const dots = document.createElement('div');
      dots.className = 'hero-dots';
      slides.forEach((_, i) => { const d = document.createElement('button'); d.setAttribute('aria-label', 'Vidéo ' + (i + 1)); d.onclick = () => { go(i); auto(); }; dots.append(d); });
      el.append(dots);
    }
    go(0);
    auto();
  })();
  return el;
}

function viewYouTube() {
  const v = viewEl('yt-view');
  if (!YT_OK) { v.classList.add('no-hero'); v.innerHTML = '<div class="empty" style="padding-top:140px"><strong>YouTube</strong>Disponible dans l\'appli Kino du PC.</div>'; return v; }
  v.append(ytHero(async () => {
    // La une : grosses audiences récentes (moins de 2 mois), une vidéo par chaîne.
    // Gardée 6 h par profil : elle s'affiche tout de suite, et se recalcule en fond pour la prochaine fois.
    const key = pkey('yt.hero');
    const fresh = () => ytPool().then(pool => {
      const list = ytRank(pool.filter(x => x.age <= 60 && x.sec <= 3 * 3600), ytTaste(), 1).slice(0, 6).map(ytSlim);
      if (list.length) store.set(key, { t: Date.now(), items: list });
      return list;
    });
    const c = store.get(key, null);
    if (c && c.items && c.items.length && Date.now() - c.t < 6 * 3600e3) { fresh().catch(() => { }); return c.items; }
    return fresh();
  }));
  const rows = document.createElement('div');
  rows.className = 'rows';
  const recent = ytRecent();
  if (recent.length) rows.append(row('Reprendre', async () => recent, { yt: true, resume: true }));
  const name = (currentProfile() || {}).name;
  rows.append(row(name ? `Pour toi, ${name}` : 'Pour toi', ytForYou, { yt: true }));
  if (ytList().length) rows.append(row('Ma liste', async () => ytList(), { yt: true }));
  rows.append(row('Le meilleur du moment', async () => {
    const month = await Promise.all(YT_THEMES.slice(0, 4).map(t => ytTheme(t, YT_LONG_MONTH)));
    return ytRank(month.flat());
  }, { yt: true }));
  rows.append(row('Les plus regardées', async () => (await ytPool()).slice().sort((a, b) => b.views - a.views).filter((x, i, a) => a.findIndex(y => y.id === x.id) === i), { yt: true }));
  for (const t of YT_THEMES) rows.append(row(t.label, async () => ytRank(await ytTheme(t)), { yt: true, more: () => navigate({ view: 'ytgrid', theme: t.key }) }));
  v.append(rows);
  return v;
}

// Grille continue : un thème (deux recherches) ou une recherche libre, page après page.
function ytGrid(queries, extra = {}) {
  const tokens = queries.map(() => null);
  let started = false;
  const seen = new Set();
  return infiniteGrid(async () => {
    const jobs = queries.map((q, i) => (started && !tokens[i]) ? Promise.resolve({ items: [] })
      : ytSearch(q, YT_LONG, tokens[i]).then(r => { tokens[i] = r.next; return r; }).catch(() => { tokens[i] = null; return { items: [] }; }));
    const res = await Promise.all(jobs);
    started = true;
    const items = res.flatMap(r => r.items).filter(v => !seen.has(v.id) && seen.add(v.id)).map(v => ({ ...v, theme: extra.theme }));
    if (!items.length && tokens.some(Boolean)) return [{ type: 'yt', id: '__vide', skip: true }];
    return extra.rank === false ? items : ytRank(items, ytTaste(), 99);
  }, { yt: true, empty: 'Aucune vidéo française de plus de 30 minutes trouvée.' });
}
function viewYtGrid(route) {
  const t = YT_THEMES.find(x => x.key === route.theme) || YT_THEMES[0];
  const v = viewEl('no-hero yt-view');
  v.append(pageHead(t.label, 'YouTube · vidéos françaises de plus de 30 minutes'));
  const chips = document.createElement('div');
  chips.className = 'chips';
  chips.innerHTML = YT_THEMES.map(x => `<button class="chip${x.key === t.key ? ' on' : ''}" data-t="${x.key}">${esc(x.label)}</button>`).join('');
  chips.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) navigate({ view: 'ytgrid', theme: b.dataset.t }, true); });
  v.append(chips, ytGrid(t.q, { theme: t.key }));
  requestAnimationFrame(() => { const on = $('.chip.on', chips); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' }); });
  return v;
}
function viewYtSearch(q) {
  const v = viewEl('no-hero yt-view');
  v.append(pageHead(`« ${q} »`, 'YouTube · vidéos françaises de plus de 30 minutes'));
  v.append(ytGrid([q], { rank: false }));
  return v;
}

function openYt(v) {
  ++sheetToken;
  sheet.hidden = false;
  document.body.classList.add('locked');
  sheet.scrollTop = 0;
  sheetBody.innerHTML = `
    <button class="sheet-close" data-close aria-label="Fermer">${ICON.close}</button>
    <div class="sheet-hero">
      <img src="${esc(ytThumb(v, true))}" alt="" onerror="this.onerror=null;this.src='${esc(ytThumb(v))}'">
      <div class="head">
        <h1 class="hero-title display yt-title">${esc(v.title)}</h1>
        <div class="actions">
          <button class="btn btn-play" data-act="play">${ICON.play}Lecture <span class="svc-tag">YouTube</span></button>
          <button class="btn btn-glass btn-round" data-act="list"></button>
        </div>
      </div>
    </div>
    <div class="sheet-content">
      <div>
        <div class="meta-line"><span class="badge yt big">YouTube</span><span>${ytDur(v.sec)}</span><span>${esc(ytViews(v.views))}</span>${v.published ? `<span>${esc(v.published)}</span>` : ''}</div>
        <p class="overview">${esc(v.desc || 'Pas de description.')}</p>
      </div>
      <div class="side"><dl><dt>Chaîne</dt><dd>${esc(v.channel)}</dd><dt>Durée</dt><dd>${ytDur(v.sec)}</dd></dl></div>
    </div>
    <div class="section" data-sec="chan"></div>
    <div class="section" data-sec="like"></div>`;
  const lb = $('[data-act="list"]', sheetBody);
  setListBtn(lb, ytInList(v));
  lb.addEventListener('click', () => ytToggleList(v, lb));
  $('[data-act="play"]', sheetBody).addEventListener('click', () => ytPlay(v));
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add('open')));
  const fill = async (box, title, loader) => {
    let items = [];
    try { items = (await loader()).filter(x => x.id !== v.id).slice(0, 9); } catch { }
    if (!box.isConnected) return;
    if (!items.length) { box.remove(); return; }
    box.innerHTML = `<h3>${esc(title)}</h3><div class="grid"></div>`;
    items.forEach(x => $('.grid', box).append(ytCard({ ...x, theme: x.theme || v.theme })));
  };
  fill($('[data-sec="chan"]', sheetBody), 'De la même chaîne', async () => {
    const r = await ytSearch(v.channel);
    const same = r.items.filter(x => x.channel === v.channel);
    return same.length ? same : [];
  });
  const words = v.title.replace(/[|:–—\-!?«»"()\[\]]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !FR_WORDS.has(w.toLowerCase())).slice(0, 4).join(' ');
  fill($('[data-sec="like"]', sheetBody), 'Dans le même esprit', async () => ytRank((await ytSearch(words || v.channel)).items.filter(x => x.channel !== v.channel)));
}

const isYtRoute = r => !!r && /^yt|^youtube$/.test(r.view);

/* ================= Navigation ================= */
function routeKey(r) { return JSON.stringify(r); }

function render(route, keepScroll) {
  const y = scrollY;
  state.route = route;
  main.replaceChildren(
    route.view === 'movie' || route.view === 'tv' ? viewType(route.view)
      : route.view === 'genre' ? viewGenre(route)
        : route.view === 'mylist' ? viewMyList()
          : route.view === 'search' ? viewSearch(route.q)
            : route.view === 'accounts' ? viewAccounts()
              : route.view === 'youtube' ? viewYouTube()
                : route.view === 'ytgrid' ? viewYtGrid(route)
                  : route.view === 'ytsearch' ? viewYtSearch(route.q)
                    : viewHome());
  document.querySelectorAll('#tabs [data-go]').forEach(b => b.classList.toggle('on',
    b.dataset.go === route.view || (route.view === 'genre' && b.dataset.go === (route.type || 'home'))));
  const yt = isYtRoute(route);
  document.body.classList.toggle('yt-mode', yt);
  $('#ytBtn').classList.toggle('on', yt);
  $('#q').placeholder = yt ? 'Vidéos YouTube…' : 'Films, séries…';
  window.scrollTo(0, keepScroll ? y : 0);
  onScroll();
}

function navigate(route, replace) {
  closeSheet();
  if (state.route && routeKey(state.route) === routeKey(route)) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (route.view !== 'search' && route.view !== 'ytsearch') $('#q').value = '';
  history[replace ? 'replaceState' : 'pushState'](route, '');
  render(route);
}
window.addEventListener('popstate', e => {
  if (!sheet.hidden) { closeSheet(); history.pushState(state.route, ''); return; }
  const r = e.state || { view: 'home' };
  if (r.view !== 'search' && r.view !== 'ytsearch') $('#q').value = '';
  render(r);
});

document.addEventListener('click', e => {
  const b = e.target.closest('[data-go]');
  if (b) navigate({ view: b.dataset.go });
});

// Recherche : on attend une courte pause de frappe pour ne pas lancer une requête par lettre.
let searchTimer = null;
$('#q').addEventListener('input', e => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  searchTimer = setTimeout(() => {
    const view = isYtRoute(state.route) ? 'ytsearch' : 'search';
    if (q.length >= 2) navigate({ view, q }, state.route && state.route.view === view);
    else if (!q && state.route && state.route.view === view) history.back();
  }, 280);
});
$('#q').addEventListener('keydown', e => {
  const view = isYtRoute(state.route) ? 'ytsearch' : 'search';
  if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); if (state.route.view === view) history.back(); }
  if (e.key === 'Enter') { clearTimeout(searchTimer); const q = e.target.value.trim(); if (q) navigate({ view, q }, state.route.view === view); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !sheet.hidden) { closeSheet(); return; }
  if ((e.key === '/' || (e.ctrlKey && e.key.toLowerCase() === 'f')) && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); }
});

// Sélecteur Tout / Netflix / Prime / Disney+.
function paintSeg(animate) {
  const seg = $('#seg'), thumb = $('#segThumb');
  const b = seg.querySelector(`[data-svc="${state.svc}"]`) || seg.querySelector('[data-svc="all"]');
  seg.querySelectorAll('[data-svc]').forEach(x => x.classList.toggle('on', x === b));
  if (!animate) thumb.style.transition = 'none';
  thumb.style.width = b.offsetWidth + 'px';
  thumb.style.transform = `translateX(${b.offsetLeft}px)`;
  thumb.style.background = state.svc === 'all' ? '#f5f5f7' : '#fff';
  if (!animate) { thumb.offsetWidth; thumb.style.transition = ''; }
}
$('#seg').addEventListener('click', e => {
  const b = e.target.closest('[data-svc]');
  if (!b) return;
  // Hors catalogue (YouTube, Comptes), le sélecteur ramène à l'accueil du service choisi.
  const away = isYtRoute(state.route) || (state.route && state.route.view === 'accounts');
  if (b.dataset.svc === state.svc) { if (away) navigate({ view: 'home' }); return; }
  state.svc = b.dataset.svc;
  store.set(pkey('svc'), state.svc);
  paintSeg(true);
  if (away) navigate({ view: 'home' }); else render(state.route);
});

// Barre du haut : transparente sur le hero, matière floutée dès qu'on descend.
function onScroll() {
  $('#nav').classList.toggle('solid', scrollY > 40 || !$('.hero', main));
  document.querySelectorAll('.chips').forEach(c => c.classList.toggle('stuck', c.getBoundingClientRect().top <= 64.5 && scrollY > 100));
}
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', () => paintSeg(false));

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}

/* ================= Profils ================= */
const PCOLORS = [
  ['#ff375f', '#ff9f0a'], ['#0a84ff', '#5e5ce6'], ['#30d158', '#0fb5ae'], ['#bf5af2', '#ff375f'],
  ['#ffd60a', '#ff9f0a'], ['#64d2ff', '#0a84ff'], ['#ff6482', '#bf5af2'], ['#8e8e93', '#3a3a3c'],
];
const PICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  pencil: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/></svg>',
};
const currentProfile = () => state.profiles.find(p => p.id === state.profile) || null;
function avatarHtml(p, ring = true) {
  const c = PCOLORS[(p && p.color) || 0] || PCOLORS[0];
  // Portrait plein cadre : la couleur du profil devient un anneau dégradé autour de l'image (pas dans la galerie).
  if (p && p.avatar && /^[fs]-/.test(p.avatar)) return `<span class="avatar pic full${ring ? ' ring' : ''}" style="--a:${c[0]};--b:${c[1]}"><img src="avatars/${esc(p.avatar)}.webp" alt="" draggable="false"></span>`;
  // Ancien avatar emoji (retiré de la galerie) : on retombe sur l'initiale.
  const letter = p && p.name ? [...p.name.trim()][0].toUpperCase() : '?';
  return `<span class="avatar" style="--a:${c[0]};--b:${c[1]}">${esc(letter)}</span>`;
}
const AVATARS = window.KINO_AVATARS || [];
const allAvatars = () => AVATARS.flatMap(c => c.items);
const avatarColor = a => Math.max(0, allAvatars().indexOf(a)) % (PCOLORS.length - 1);   // le gris reste au choix
function randomAvatar(except) {
  // Personnages et portraits 3D d'abord, les croquis seulement si tout est pris.
  const free = cats => AVATARS.filter(cats).flatMap(c => c.items).filter(a => a !== except && !state.profiles.some(p => p.avatar === a));
  let pool = free(c => c.cat !== 'Croquis');
  if (!pool.length) pool = free(() => true);
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}
function saveProfiles() { store.set('kino.profiles', state.profiles); }

function enterProfile(id) {
  const first = state.profile === null;
  state.profile = id;
  store.set('kino.current', id);
  loadProfileState();
  send('profile', id);
  closeMenu();
  paintMe();
  paintSeg(false);
  paintAccounts();
  hideWho();
  const r = { view: 'home' };
  if (first) history.replaceState(r, ''); else history.pushState(r, '');
  closeSheet();
  $('#q').value = '';
  render(r);
  window.scrollTo(0, 0);
}

function paintMe() {
  const p = currentProfile();
  $('#meBtn').innerHTML = p ? avatarHtml(p) : '';
  $('#meBtn').title = p ? p.name : '';
}

// Écran « Qui regarde ? » : mode pick (choisir), manage (modifier) ou edit (formulaire).
const who = $('#who'), whoInner = $('#whoInner');
function showWho(mode, profile) {
  closeMenu();
  who.classList.remove('out');
  who.hidden = false;
  document.body.classList.add('locked');
  if (mode === 'edit') return whoEdit(profile);
  const manage = mode === 'manage';
  whoInner.innerHTML = `<h1>${manage ? 'Gérer les profils' : 'Qui regarde ?'}</h1>
    <div class="who-grid">${state.profiles.map(p => `<button class="who-tile" data-pid="${esc(p.id)}">${avatarHtml(p)}
      ${manage ? `<span class="pencil">${PICON.pencil}</span>` : ''}<span class="name">${esc(p.name)}</span></button>`).join('')}
      ${state.profiles.length < 8 ? `<button class="who-tile" data-add><span class="add">${PICON.plus}</span><span class="name">Ajouter</span></button>` : ''}
    </div>
    <div class="who-actions">${manage
      ? '<button class="btn btn-play" data-done>Terminé</button>'
      : '<button class="btn btn-glass" data-manage>Gérer les profils</button>'}</div>`;
  whoInner.onclick = e => {
    const t = e.target.closest('[data-pid],[data-add],[data-manage],[data-done]');
    if (!t) return;
    if (t.dataset.pid) {
      const p = state.profiles.find(x => x.id === t.dataset.pid);
      manage ? whoEdit(p, 'manage') : enterProfile(p.id);
    } else if (t.hasAttribute('data-add')) whoEdit(null, mode);
    else if (t.hasAttribute('data-manage')) showWho('manage');
    else if (t.hasAttribute('data-done')) state.profile ? hideWho() : showWho('pick');
  };
  const firstTile = $('.who-tile', whoInner);
  firstTile && firstTile.focus({ preventScroll: true });
}

function whoEdit(p, back, keep) {
  const isNew = !p;
  const draft = keep || { name: p ? p.name : '', color: p ? p.color : state.profiles.length % PCOLORS.length,
    avatar: p ? (p.avatar || null) : randomAvatar() };
  if (isNew && !keep && draft.avatar) draft.color = avatarColor(draft.avatar);
  const canDelete = !isNew && state.profiles.length > 1;
  const first = !state.profiles.length;
  whoInner.innerHTML = `<h1>${first ? 'Bienvenue dans Kino' : isNew ? 'Nouveau profil' : 'Modifier le profil'}</h1>
    ${first ? '<p class="sub">Crée ton profil. Tu pourras en ajouter pour ta famille ensuite.</p>' : ''}
    <div class="who-edit">
      <button class="prev" data-pick title="Changer d'avatar">${avatarHtml(draft)}<span class="pencil">${PICON.pencil}</span></button>
      <div>
        <label for="pname">Nom</label>
        <input id="pname" maxlength="20" autocomplete="off" spellcheck="false" placeholder="Prénom" value="${esc(draft.name)}">
        <div class="swatches">${PCOLORS.map((c, i) => `<button data-c="${i}" class="${i === draft.color ? 'on' : ''}" style="--a:${c[0]};--b:${c[1]}" aria-label="Couleur ${i + 1}"></button>`).join('')}</div>
      </div>
    </div>
    <div class="who-actions">
      <button class="btn btn-play" data-save>${isNew ? 'Créer' : 'Enregistrer'}</button>
      ${first ? '' : '<button class="btn btn-glass" data-cancel>Annuler</button>'}
      ${canDelete ? '<button class="btn btn-danger" data-del>Supprimer le profil</button>' : ''}
    </div>`;
  const input = $('#pname', whoInner);
  const repaint = () => { $('.prev', whoInner).innerHTML = avatarHtml(draft) + `<span class="pencil">${PICON.pencil}</span>`; };
  input.addEventListener('input', () => { draft.name = input.value; repaint(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
  if (!keep || isNew) setTimeout(() => input.focus(), 60);
  function save() {
    const name = input.value.trim().replace(/\s+/g, ' ');
    if (!name) { input.focus(); input.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }], { duration: 260, easing: 'ease-out' }); return; }
    if (state.profiles.some(x => x !== p && x.name.toLowerCase() === name.toLowerCase())) { toast('Ce nom est déjà pris.'); return; }
    if (isNew) {
      const np = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, color: draft.color, avatar: draft.avatar };
      state.profiles.push(np);
      saveProfiles();
      if (first) {
        // Reprend la liste et l'historique d'avant les profils.
        ['list', 'recent'].forEach(k => { const v = localStorage.getItem('kino.' + k); if (v) { localStorage.setItem(`kino.p.${np.id}.${k}`, v); localStorage.removeItem('kino.' + k); } });
        return enterProfile(np.id);
      }
    } else {
      p.name = name; p.color = draft.color; p.avatar = draft.avatar;
      saveProfiles();
      if (p.id === state.profile) paintMe();
    }
    showWho(back === 'manage' || !isNew ? 'manage' : 'pick');
  }
  whoInner.onclick = e => {
    const c = e.target.closest('[data-c]');
    if (c) {
      draft.color = +c.dataset.c;
      whoInner.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b === c));
      repaint();
      return;
    }
    if (e.target.closest('[data-pick]')) { draft.name = input.value; whoPick(draft, d => whoEdit(p, back, d)); }
    else if (e.target.closest('[data-save]')) save();
    else if (e.target.closest('[data-cancel]')) showWho(back || 'pick');
    else if (e.target.closest('[data-del]')) {
      const b = e.target.closest('[data-del]');
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Confirmer : tout effacer'; return; }
      deleteProfile(p);
    }
  };
}

// Choix de l'avatar : galerie par thème, plus l'initiale et un tirage au hasard.
function whoPick(draft, done) {
  const cur = draft.avatar;
  // Dans la galerie, chaque avatar a sa couleur ; la choisir la donne aussi au profil (modifiable ensuite).
  const tile = a => `<button class="pick${a === cur ? ' on' : ''}" data-a="${a || ''}" title="${a ? esc(a.replace(/^[fs]-/, '').replace(/-/g, ' ')) : 'Initiale'}">${avatarHtml({ ...draft, avatar: a, color: a ? avatarColor(a) : draft.color }, false)}</button>`;
  whoInner.innerHTML = `<div class="pick-head"><div class="row">
      <button class="btn btn-glass" data-back>Retour</button>
      <h1>Choisis ton avatar</h1>
      <button class="btn btn-glass" data-rand title="Au hasard"><img class="dice" src="avatars/game-die.webp" alt="">Au hasard</button>
    </div>
    <nav class="pick-cats">${AVATARS.map((c, i) => `<button data-cat="${i}">${esc(c.cat)}</button>`).join('')}</nav></div>
    <div class="pick-body">
      <section><h2>Classique</h2><div class="pick-grid">${tile(null)}</div></section>
      ${AVATARS.map((c, i) => `<section id="pcat${i}"><h2>${esc(c.cat)}</h2><div class="pick-grid">${c.items.map(tile).join('')}</div></section>`).join('')}
    </div>`;
  who.scrollTop = 0;
  const choose = a => { draft.avatar = a; if (a) draft.color = avatarColor(a); done(draft); };
  whoInner.onclick = e => {
    const t = e.target.closest('[data-a],[data-back],[data-rand],[data-cat]');
    if (!t) return;
    if (t.hasAttribute('data-back')) done(draft);
    else if (t.hasAttribute('data-rand')) choose(randomAvatar(cur) || cur);
    else if (t.dataset.cat) {
      const sec = $('#pcat' + t.dataset.cat, whoInner);
      who.scrollTo({ top: sec.offsetTop - $('.pick-head', whoInner).offsetHeight - 8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } else choose(t.dataset.a || null);
  };
  const on = $('.pick.on', whoInner);
  if (on && cur) setTimeout(() => on.scrollIntoView({ block: 'center' }), 30);
}

function deleteProfile(p) {
  state.profiles = state.profiles.filter(x => x.id !== p.id);
  saveProfiles();
  ['svc', 'accounts', 'list', 'recent', 'yt.recent', 'yt.list', 'yt.hero'].forEach(k => localStorage.removeItem(`kino.p.${p.id}.${k}`));
  const wasCurrent = p.id === state.profile;
  if (wasCurrent) {
    // On bascule d'abord sur un autre profil : l'hôte ne peut pas effacer le profil ouvert.
    state.profile = null;
    store.set('kino.current', null);
    send('profile', state.profiles[0].id);
  }
  send('profile-delete', p.id);
  toast(`Profil « ${p.name} » supprimé`);
  showWho(wasCurrent ? 'pick' : 'manage');
}

function hideWho() {
  if (who.hidden) return;
  document.body.classList.remove('locked');
  who.classList.add('out');
  setTimeout(() => { if (who.classList.contains('out')) { who.hidden = true; who.classList.remove('out'); } }, 380);
}

// Menu du profil (avatar en haut à droite).
const meMenu = $('#meMenu');
function openMenu() {
  const me = currentProfile();
  const others = state.profiles.filter(p => p.id !== state.profile);
  meMenu.innerHTML = `<div class="who-head">${avatarHtml(me)}<div>${esc(me ? me.name : '')}<small>Profil actuel</small></div></div>
    ${others.map(p => `<button data-pid="${esc(p.id)}">${avatarHtml(p)}${esc(p.name)}</button>`).join('')}
    <hr>
    <button data-m="add">Ajouter un profil</button>
    <button data-m="manage">Gérer les profils</button>
    <button data-m="accounts">Comptes de streaming</button>
    <hr>
    <button data-m="who">Changer de profil</button>`;
  meMenu.classList.remove('power');
  meMenu.hidden = false;
}
// Bouton marche/arrêt à droite de l'avatar : réduire ou quitter.
function openPower() {
  meMenu.innerHTML = `<button data-m="min"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>Réduire Kino</button>
    <button data-m="quit" class="danger"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/></svg>Quitter Kino</button>`;
  meMenu.classList.add('power');
  meMenu.hidden = false;
}
$('#powerBtn').addEventListener('click', e => { e.stopPropagation(); meMenu.hidden || !meMenu.classList.contains('power') ? openPower() : closeMenu(); });
function closeMenu() { if (meMenu) meMenu.hidden = true; }
$('#meBtn').addEventListener('click', e => { e.stopPropagation(); meMenu.hidden || meMenu.classList.contains('power') ? openMenu() : closeMenu(); });
meMenu.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  e.stopPropagation();
  closeMenu();
  if (b.dataset.pid) enterProfile(b.dataset.pid);
  else if (b.dataset.m === 'add') showWho('edit', null);
  else if (b.dataset.m === 'manage') showWho('manage');
  else if (b.dataset.m === 'accounts') navigate({ view: 'accounts' });
  else if (b.dataset.m === 'who') showWho('pick');
  else if (b.dataset.m === 'min') send('minimize');
  else if (b.dataset.m === 'quit') send('quit');
});
document.addEventListener('click', e => { if (!meMenu.hidden && !e.target.closest('#meMenu')) closeMenu(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!meMenu.hidden) closeMenu();
  else if (!who.hidden && state.profile && !$('#pname')) hideWho();
});

/* ================= Démarrage ================= */
(async function start() {
  $('#ytBtn').hidden = !YT_OK;
  if (!CFG.tmdb) { main.innerHTML = '<div class="empty" style="padding-top:140px"><strong>Clé TMDB manquante</strong>Ajoute-la dans local\\config.json.</div>'; return; }
  await loadGenreNames().catch(() => {});
  document.fonts && document.fonts.ready.then(() => paintSeg(false));
  if (!state.profiles.length) showWho('edit', null);
  else if (state.profiles.length === 1) enterProfile(state.profiles[0].id);
  else showWho('pick');
})();
