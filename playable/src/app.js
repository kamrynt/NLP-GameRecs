// Ask Pinki: the SBERT game recommender, running entirely in the browser.
// Game vectors are precomputed (scripts/embed_games.mjs); only the query is embedded here.
import { pipeline, env } from '@huggingface/transformers';

const DIM = 384;
const MODEL = 'Xenova/all-MiniLM-L6-v2';
const VIBES = [
  'a spooky story where my choices matter',
  'open-world RPG with a strong narrative',
  'cozy life sim where I farm, fish and make friends',
  'post-apocalyptic shooter',
  'team up with friends and fight monsters',
  'a heist with stealth and gadgets',
  'fast, hard platformer that makes me rage',
];

// Self-hosted model and runtime: no third-party CDN needed at play time.
env.allowLocalModels = true;
env.allowRemoteModels = false;
// A relative path (not a full URL): transformers.js only probes local files for non-URL paths.
env.localModelPath = 'models/';
env.backends.onnx.wasm.wasmPaths = new URL('ort/', location.href).href;

const $ = (id) => document.getElementById(id);
const form = $('ask'), input = $('q'), go = $('go'), results = $('results'), more = $('more');
const loader = $('loader'), bar = $('bar'), loaderText = $('loader-text'), says = $('pinki-says');
const pinki = document.querySelector('.pinki');

let games, vecs, scales, embedder, ready;
let lastRanked = [], shown = 0;

// ---------- data + model ----------
async function loadData() {
  const [g, buf] = await Promise.all([
    fetch('data/games.json').then(r => r.json()),
    fetch('data/embeddings.bin').then(r => r.arrayBuffer()),
  ]);
  games = g;
  vecs = new Int8Array(buf, 0, games.length * DIM);
  scales = new Float32Array(buf.slice(games.length * DIM));
  $('stat-games').textContent = games.length.toLocaleString();
}

function warmUp() {
  if (ready) return ready;
  loader.hidden = false;
  const files = {};
  ready = Promise.all([
    loadData(),
    pipeline('feature-extraction', MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p) => {
        if (p.status === 'progress' && p.total) {
          files[p.file] = [p.loaded, p.total];
          const [l, t] = Object.values(files).reduce((a, [x, y]) => [a[0] + x, a[1] + y], [0, 0]);
          bar.style.width = Math.round((l / t) * 100) + '%';
          loaderText.textContent = `Waking Pinki up… loading the language model (${(l / 1048576).toFixed(1)} of ${(t / 1048576).toFixed(1)} MB, one time only)`;
        }
      },
    }).then(p => { embedder = p; }),
  ]).then(() => {
    bar.style.width = '100%';
    loaderText.textContent = 'Model ready. It runs on your device, nothing is sent anywhere.';
    setTimeout(() => { loader.hidden = true; }, 1400);
  }).catch((err) => {
    console.error(err);
    ready = null;
    loaderText.textContent = 'Pinki couldn’t load the model in this browser. Try a recent Chrome, Edge, Firefox or Safari.';
    throw err;
  });
  return ready;
}

// ---------- search ----------
async function recommend(query) {
  const t0 = performance.now();
  const out = await embedder(query, { pooling: 'mean', normalize: true });
  const q = out.data;
  const t1 = performance.now();
  const scored = new Array(games.length);
  for (let i = 0; i < games.length; i++) {
    let dot = 0;
    const off = i * DIM;
    for (let d = 0; d < DIM; d++) dot += q[d] * vecs[off + d];
    scored[i] = [dot * scales[i], i];
  }
  scored.sort((a, b) => b[0] - a[0]);
  const t2 = performance.now();
  return { q, ranked: scored.slice(0, 24), embedMs: t1 - t0, searchMs: t2 - t1 };
}

// ---------- UI ----------
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function card(score, idx, rank) {
  const g = games[idx];
  const c = el('article', 'card');
  c.style.animationDelay = ((rank % 3) * 0.12) + 's';
  const inn = el('div', 'in');
  inn.append(el('span', 'rank', `MATCH ${String(rank + 1).padStart(2, '0')}`));
  inn.append(el('h3', null, g.t));
  const meta = [g.y, g.s && g.s[0]].filter(Boolean).join(' · ');
  if (meta) inn.append(el('div', 'meta', meta));

  const m = el('div', 'match');
  const track = el('div', 'track'), fill = el('div', 'fill');
  fill.style.width = Math.max(4, Math.min(100, score * 100)).toFixed(0) + '%';
  track.append(fill);
  m.append(track, el('b', null, `cos ${score.toFixed(2)}`));
  m.title = 'Cosine similarity between your words and this game’s summary';
  inn.append(m);

  inn.append(el('p', 'sum', g.d));
  if (g.g.length) {
    const gs = el('div', 'genres');
    g.g.slice(0, 4).forEach(x => gs.append(el('span', null, x)));
    inn.append(gs);
  }
  const facts = el('div', 'facts');
  const fact = (k, v) => { const s = el('span'); s.append(el('strong', null, k + ' '), v); facts.append(s); };
  if (g.r) fact('★', `${g.r.toFixed(1)} / 5`);
  if (g.m) fact('Metacritic', String(g.m));
  if (g.p) fact('Price', g.p);
  if (g.v) fact('Steam', g.v);
  if (facts.childNodes.length) inn.append(facts);

  const link = el('a', 'go', g.u ? 'View on Steam ↗' : 'Find it on Steam ↗');
  link.href = g.u || 'https://store.steampowered.com/search/?term=' + encodeURIComponent(g.t);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  inn.append(link);
  c.append(inn);
  return c;
}

function showMore(n) {
  const next = lastRanked.slice(shown, shown + n);
  next.forEach(([s, i], k) => results.append(card(s, i, shown + k)));
  shown += next.length;
  more.hidden = shown >= 12 || shown >= lastRanked.length;
}

function drawVector(q) {
  const v = $('vec');
  v.textContent = '';
  const n = 48;
  let max = 0;
  for (let d = 0; d < n; d++) max = Math.max(max, Math.abs(q[d]));
  for (let d = 0; d < n; d++) {
    const i = el('i');
    i.style.height = Math.max(2, (Math.abs(q[d]) / max) * 46) + 'px';
    if (q[d] < 0) i.classList.add('neg');
    v.append(i);
  }
  $('vec-note').textContent = `first ${n} of ${DIM} dims · [${Array.from(q.slice(0, 3), x => x.toFixed(3)).join(', ')}, …]`;
}

function pinkiLine(top) {
  if (top >= 0.55) return 'Purr! That one’s a strong match. Here’s what I found.';
  if (top >= 0.4) return 'Ooh, I’ve got a few ideas for that vibe.';
  if (top >= 0.25) return 'Hmm, this is my best guess. Try describing the feel, the setting or the story.';
  return 'I’m not really sure what you’re waffling about. Talk to me about a game you’d want to play.';
}

async function ask(query) {
  query = query.trim();
  if (!query) { input.focus(); return; }
  go.disabled = true;
  pinki.classList.add('thinking');
  says.textContent = embedder ? 'Thinking…' : 'Give me a sec, I’m loading my brain (first time only)…';
  try {
    await warmUp();
    const { q, ranked, embedMs, searchMs } = await recommend(query);
    lastRanked = ranked; shown = 0;
    results.textContent = '';
    showMore(3);
    says.textContent = pinkiLine(ranked[0][0]);
    drawVector(q);
    $('timing').textContent = `embedded in ${embedMs.toFixed(0)} ms · searched ${games.length.toLocaleString()} games in ${searchMs.toFixed(1)} ms`;
    const u = new URL(location.href); u.searchParams.set('q', query); history.replaceState(null, '', u);
  } catch (err) {
    console.error(err);
    says.textContent = 'Oops, something went wrong on my end. Refresh and try again?';
  } finally {
    go.disabled = false;
    pinki.classList.remove('thinking');
  }
}

VIBES.forEach(v => {
  const b = el('button', null, v);
  b.type = 'button';
  b.addEventListener('click', () => { input.value = v; ask(v); });
  $('chips').append(b);
});
form.addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); });
more.addEventListener('click', () => showMore(3));
// Start downloading the model as soon as someone shows interest.
['focus', 'pointerenter'].forEach(ev => input.addEventListener(ev, () => warmUp().catch(() => {}), { once: true }));
$('chips').addEventListener('pointerenter', () => warmUp().catch(() => {}), { once: true });

const initial = new URL(location.href).searchParams.get('q');
if (initial) { input.value = initial; ask(initial); }
