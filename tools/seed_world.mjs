// Builds the demo world (world/manifest.json, world/plots/*.json, world/users/*.json)
// by driving the real app in a headless browser and using its own layout + auto-hang code.
//
//   npm i playwright && npx playwright install chromium
//   node tools/seed_world.mjs            (THREE_DIR=/path/to/node_modules/three to work offline)
//
// Re-running overwrites the demo plots only (plots owned by demo-* users).
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/demo_assets_meta.json'), 'utf8'));

const ARTISTS = {
  'demo-nova': { name: 'Nova Lumen', bio: 'Paints with noise. Domain-warped fields poured like ink, frozen at the moment they look alive.' },
  'demo-kai': { name: 'Kai Mori', bio: 'Synthwave sunsets, corrupted signals and fractal dreams from the edge of the CRT era.' },
  'demo-iris': { name: 'Iris Vale', bio: 'Generative landscapes and watercolour weather. Quiet pictures for loud times.' },
  'demo-ozzy': { name: 'Ozzy Quartz', bio: 'Rule-based geometry: Bauhaus grammars, Voronoi glass and concentric suns.' },
  'demo-sol': { name: 'Sol Ferreira', bio: 'Grows images instead of drawing them — reaction-diffusion, flow fields and topography.' },
  'demo-curators': { name: 'The Curators', bio: 'The team behind Latent Halls. We hang the open-call group shows.' },
};
const PROMPTS = {
  'nova-01': ['liquid dusk, domain-warped fbm noise poured like ink, violet to amber, glossy', 'A sunset that refuses to settle: three layers of warped noise feeding into each other.'],
  'nova-02': ['tidal memory, slow ocean currents of turquoise and navy, marbled, wide format', 'Made by warping the warp twice; the tide lines are just the noise remembering itself.'],
  'nova-03': ['ember bloom, molten orange petals in a dark field, fluid simulation look', ''],
  'nova-04': ['violet static, electric purple marbling, high contrast, portrait', ''],
  'nova-05': ['mint currents, pale green and teal flow, calm, horizontal', ''],
  'nova-06': ['gilded fluid, liquid gold leaf on black lacquer, ornamental swirls', 'The only piece in the show that asked to be framed in gold.'],
  'nova-07': ['candy cascade, pink and cyan waterfall of noise, tall vertical banner', ''],
  'nova-08': ['long horizon, panoramic dusk gradient, warped stratus bands', ''],
  'kai-01': ['neon arrival, retro synthwave sun over a wireframe grid, magenta horizon, 1986', 'The first frame of a music video that never existed.'],
  'kai-02': ['signal decay, datamoshed violet portrait, scanline tearing, chromatic aberration', ''],
  'kai-03': ['infinite maze, truchet tiles in candy colours, endless loop pattern', 'Every tile is a coin flip. The maze has no exit, by design.'],
  'kai-04': ['julia, dreaming — julia set fractal, deep violet glow, c = -0.8 + 0.156i', ''],
  'kai-05': ['corrupted sea, glitched seascape, pixel sorting, cyan and black', ''],
  'kai-06': ['interference, moiré pattern of concentric rings, pink op-art', 'Two perfect circle grids, slightly out of tune.'],
  'kai-07': ['vertical sunset, synthwave sun for a phone screen, tall format', ''],
  'kai-08': ['fire set, julia fractal in ember tones, burning filigree', ''],
  'iris-01': ['seven ridges, misty mountain layers at dawn, atmospheric perspective, ink wash', 'Seven noise octaves, seven ridges, one morning.'],
  'iris-02': ['petal weather, watercolour blooms bleeding on wet paper, dusk palette', ''],
  'iris-03': ['the last light, sun setting into a calm sea, long reflection, warm gradient', 'Painted for my grandmother, who always stayed for the last minute of every sunset.'],
  'iris-04': ['spring ghosts, pale green watercolour stains, soft edges, square', ''],
  'iris-05': ['ash valley, ember-coloured mountains in smoke, portrait', ''],
  'iris-06': ['cradle nebula, violet gas cloud with newborn stars, deep space', ''],
  'iris-07': ['scroll of mist, tall hanging scroll, violet mountains dissolving in fog', 'Meant to be read top to bottom, like a slow breath.'],
  'iris-08': ['red giant, swollen ember star, nebula filaments', ''],
  'ozzy-01': ['composition no. 1, bauhaus grammar, primary colours, circles and bars, poster', 'Generated from a 12-rule shape grammar. Rule 7 is "never two reds touching".'],
  'ozzy-02': ['composition no. 2, bauhaus, quarter circles, cream paper', ''],
  'ozzy-03': ['composition no. 3, wide bauhaus frieze, rhythm of semicircles', ''],
  'ozzy-04': ['cathedral cells, voronoi stained glass, gold and ruby, lead lines', 'A cathedral window with no saints — just nearest neighbours.'],
  'ozzy-05': ['blue mosaic, seventy voronoi cells in ocean blues, leaded glass', ''],
  'ozzy-06': ['target practice, concentric rings in candy colours, op-art, wide', ''],
  'ozzy-07': ['survey lines, topographic contour map, mint and teal, cartography', ''],
  'ozzy-08': ['sun disk, concentric golden rings, radiant, square', ''],
  'sol-01': ['coral logic, gray-scott reaction-diffusion, coral growth, ocean palette', 'Two virtual chemicals, one rule, 7,000 steps. The coral grew itself.'],
  'sol-02': ['mitosis, reaction-diffusion spots dividing, ember palette, portrait', ''],
  'sol-03': ['wind study, ten thousand particles following a flow field, dusk', ''],
  'sol-04': ['night currents, flow field on near-black, ocean blue threads', ''],
  'sol-05': ['lichen, reaction-diffusion labyrinth, mint and moss', ''],
  'sol-06': ['elevation, golden topographic map, contour lines, wide', 'A landscape that only exists as a map.'],
  'sol-07': ['silk road, flow field threads on cream silk, candy colours', ''],
  'sol-08': ['turing garden, reaction-diffusion stripes and spots, violet', 'Named after the paper that started it all (1952).'],
};
const TOOLS = { 'demo-nova': 'domain-warp shader', 'demo-kai': 'Python + NumPy, glitch pipeline', 'demo-iris': 'layered noise + watercolour sim', 'demo-ozzy': 'shape grammar + Voronoi', 'demo-sol': 'Gray-Scott simulation' };
const VIDEOS = {
  'demo-nova': { path: 'assets/demo-nova/nova-loop-flow.mp4', poster: 'assets/demo-nova/nova-loop-flow.poster.webp', w: 640, h: 360, name: 'Flow (loop)', dur: 7 },
  'demo-kai': { path: 'assets/demo-kai/kai-loop-grid.mp4', poster: 'assets/demo-kai/kai-loop-grid.poster.webp', w: 640, h: 360, name: 'Grid Runner (loop)', dur: 6 },
  'demo-iris': { path: 'assets/demo-iris/iris-loop-tide.mp4', poster: 'assets/demo-iris/iris-loop-tide.poster.webp', w: 640, h: 480, name: 'Tide (loop)', dur: 7 },
  'demo-sol': { path: 'assets/demo-sol/sol-loop-rise.mp4', poster: 'assets/demo-sol/sol-loop-rise.poster.webp', w: 360, h: 640, name: 'Rise (vertical loop)', dur: 6 },
};
const MODELS = { 'demo-ozzy': { path: 'assets/demo-ozzy/gold-knot.glb', name: 'Gold Knot' }, 'demo-sol': { path: 'assets/demo-sol/latent-bloom.glb', name: 'Latent Bloom' } };
const MUSIC = { 'demo-iris': { path: 'assets/demo-iris/latent-drift.mp3', name: 'Latent Drift', dur: 96 }, 'demo-kai': { path: 'assets/demo-kai/neon-arcade.mp3', name: 'Neon Arcade', dur: 64 } };

function serve(port) {
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary' };
  const s = http.createServer((req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const fp = path.join(ROOT, p);
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); fs.createReadStream(fp).pipe(res); });
  return new Promise(r => s.listen(port, () => r(s)));
}

const server = await serve(8799);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
if (process.env.THREE_DIR) await ctx.route(/cdn\.jsdelivr\.net\/npm\/three@[^/]+\/(.*)$/, r => { const rel = /three@[^/]+\/(.*)$/.exec(r.request().url())[1].split('?')[0]; const fp = path.join(process.env.THREE_DIR, rel); return fs.existsSync(fp) ? r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(fp) }) : r.fulfill({ status: 404 }); });
await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
const page = await ctx.newPage(); page.on('pageerror', e => console.error('pageerror', e.message));
await page.goto('http://localhost:8799/index.html?local=1');
await page.waitForFunction(() => window.LH?.ready, null, { timeout: 90000 });

const files = await page.evaluate(({ META, ARTISTS, PROMPTS, TOOLS, VIDEOS, MODELS, MUSIC }) => {
  const { Layout, TEMPLATES, autoHang, wallRuns, footprint, plotSummary, emptyLayout, DISPLAYS } = LH;
  const NOW = '2026-12-05T12:00:00.000Z';
  const GRID = 28, CELL = 2, INNER = 28;
  const clone = o => JSON.parse(JSON.stringify(o));
  const log = [];
  let n = 0; const id = () => 'seed' + (n++).toString(36).padStart(3, '0');
  const img = (stem) => { const p = Object.keys(META).find(k => k.endsWith('/' + stem + '.webp')); if (!p) throw new Error('no image ' + stem); const m = META[p]; const [pr, ds] = PROMPTS[stem] || ['', '']; return { path: p, ar: +(m.w / m.h).toFixed(4), title: m.title, prompt: pr, desc: ds, owner: m.artist }; };
  const meta = (a) => { const o = { title: a.title, tool: TOOLS[a.owner], year: '2026' }; if (a.prompt) o.prompt = a.prompt; if (a.desc) o.desc = a.desc; return o; };
  const art = (a) => ({ a: a.path, ar: a.ar, ...meta(a) });
  const face = (x, z, tx, tz) => +Math.atan2(tx - x, tz - z).toFixed(4);
  const R2 = v => +v.toFixed(2);

  /* ── layout helpers ── */
  // stamps: [templateId, oi, oj, rotate, { 'Template room name': overrides }]
  function layoutOf(stamps, { side, room: entranceRoom, garden = false }) {
    const L = new Layout(emptyLayout());
    for (const [tid, oi, oj, rot, over] of stamps) {
      const t = TEMPLATES.find(x => x.id === tid); const before = new Set(L.roomIds());
      if (!L.stamp(t, oi, oj, { rotate: rot || 0 })) throw new Error('stamp failed ' + tid);
      for (const r of L.roomIds().filter(r => !before.has(r))) { const o = over?.[L.d.rooms[r].name]; if (o) Object.assign(L.d.rooms[r], o); }
    }
    L.commit();
    L.d.doors = L.d.doors.filter(([dir, i, j]) => !L.edgeSides(dir, i, j).includes('.')); // drop template entrances
    const want = entranceRoom ? Object.keys(L.d.rooms).find(k => L.d.rooms[k].name === entranceRoom) : null;
    const cand = [];
    for (let k = 0; k < GRID; k++) {
      const line = [...Array(GRID).keys()].map(t => (side === 'w' || side === 'e') ? L.get(t, k) : L.get(k, t));
      const first = line.findIndex(c => c !== '.'); if (first < 0) continue; const last = GRID - 1 - [...line].reverse().findIndex(c => c !== '.');
      const idx = (side === 'w' || side === 'n') ? first : last; const room = line[idx];
      const edge = side === 'w' ? ['e', idx - 1, k] : side === 'e' ? ['e', idx, k] : side === 'n' ? ['s', k, idx - 1] : ['s', k, idx];
      cand.push({ k, idx, edge, room });
    }
    const pool = want && cand.some(c => c.room === want) ? cand.filter(c => c.room === want) : cand;
    const mid = (pool[0].k + pool[pool.length - 1].k) / 2; pool.sort((a, b) => Math.abs(a.k - mid) - Math.abs(b.k - mid));
    const c0 = pool[0]; L.d.doors.push(c0.edge);
    const nb = pool.find(c => Math.abs(c.k - c0.k) === 1 && c.room === c0.room && c.idx === c0.idx); if (nb) L.d.doors.push(nb.edge);
    if (garden) gardenDoors(L);
    L.autoDoors(); L.commit(); return L.d;
  }
  // doors from every room into an enclosed courtyard ('.' cells not connected to the plot edge)
  function gardenDoors(L) {
    const outside = new Set(); const st = [];
    for (let k = 0; k < GRID; k++) for (const [i, j] of [[k, 0], [k, GRID - 1], [0, k], [GRID - 1, k]]) if (L.get(i, j) === '.' && !outside.has(i + ',' + j)) { outside.add(i + ',' + j); st.push([i, j]); }
    while (st.length) { const [i, j] = st.pop(); for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj, key = a + ',' + b; if (a < 0 || b < 0 || a >= GRID || b >= GRID || outside.has(key) || L.get(a, b) !== '.') continue; outside.add(key); st.push([a, b]); } }
    const inner = (i, j) => L.get(i, j) === '.' && i >= 0 && j >= 0 && i < GRID && j < GRID && !outside.has(i + ',' + j);
    const byRoom = {};
    for (const [dir, i, j, a, b] of L.edges()) { const [ai, aj, bi, bj] = dir === 'e' ? [i, j, i + 1, j] : [i, j, i, j + 1]; let room = null; if (a === '.' && b !== '.' && inner(ai, aj)) room = b; if (b === '.' && a !== '.' && inner(bi, bj)) room = a; if (room) (byRoom[room] ||= []).push([dir, i, j]); }
    for (const list of Object.values(byRoom)) { list.sort((p, q) => p[0] === q[0] ? (p[0] === 'e' ? p[2] - q[2] : p[1] - q[1]) : p[0] < q[0] ? -1 : 1); const runs = {}; for (const e of list) (runs[e[0] + (e[0] === 'e' ? e[1] : e[2])] ||= []).push(e); const longest = Object.values(runs).sort((a, b) => b.length - a.length)[0]; L.d.doors.push(longest[Math.floor(longest.length / 2)]); }
  }
  const roomByName = (lay, name) => { const r = Object.keys(lay.rooms).find(k => lay.rooms[k].name === name); if (!r) throw new Error('no room ' + name); return r; };
  const center = (lay, rid) => new Layout(clone(lay)).center(rid);
  // entry door of every room (BFS from outside through doors) → face floor art toward visitors
  function entryDoors(lay) {
    const L = new Layout(clone(lay)); const adj = {};
    for (const d of lay.doors) { const [a, b] = L.edgeSides(...d); const [dir, i, j] = d; const p = dir === 'e' ? [-INNER + (i + 1) * CELL, -INNER + j * CELL + 1] : [-INNER + i * CELL + 1, -INNER + (j + 1) * CELL]; (adj[a] ||= []).push([b, p]); (adj[b] ||= []).push([a, p]); }
    const out = {}; const seen = new Set(['.']); const q = ['.'];
    while (q.length) { const c = q.shift(); for (const [nb, p] of adj[c] || []) if (!seen.has(nb)) { seen.add(nb); out[nb] = p; q.push(nb); } }
    return out;
  }
  // points on a 1 m lattice inside the room, at least minWall from any wall
  function roomPoints(lay, rid, minWall = 1) {
    const L = new Layout(clone(lay)); const bb = L.bbox(rid); const pts = []; const R = Math.ceil(minWall / CELL) + 1;
    for (let x = -INNER + bb.i0 * CELL + 1; x <= -INNER + (bb.i1 + 1) * CELL - 1 + 1e-6; x += 1) for (let z = -INNER + bb.j0 * CELL + 1; z <= -INNER + (bb.j1 + 1) * CELL - 1 + 1e-6; z += 1) {
      const ci = Math.floor((x + INNER) / CELL), cj = Math.floor((z + INNER) / CELL); if (L.get(ci, cj) !== rid) continue; let dmin = 1e9;
      for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) { if (L.get(ci + di, cj + dj) === rid) continue; const x0 = -INNER + (ci + di) * CELL, z0 = -INNER + (cj + dj) * CELL; const dx = Math.max(x0 - x, 0, x - x0 - CELL), dz = Math.max(z0 - z, 0, z - z0 - CELL); dmin = Math.min(dmin, Math.hypot(dx, dz)); }
      if (dmin >= minWall - 1e-6) pts.push([x, z]);
    }
    return pts;
  }
  // k points in a row along the room's long axis (falls back to spread-out points)
  function rowSpots(lay, rid, k, { minWall = 1.5, gap = 3.2, axis = null, offset = 0 } = {}) {
    const pts = roomPoints(lay, rid, minWall); if (!pts.length) throw new Error('room too small ' + lay.rooms[rid].name);
    const L = new Layout(clone(lay)); const bb = L.bbox(rid); const ax = axis || ((bb.i1 - bb.i0) >= (bb.j1 - bb.j0) ? 'x' : 'z');
    const [cx, cz] = center(lay, rid); const out = [];
    for (let t = 0; t < k; t++) { const s = (t - (k - 1) / 2) * gap; const want = ax === 'x' ? [cx + s, cz + offset] : [cx + offset, cz + s]; let best = null, bd = 1e9; for (const p of pts) { if (out.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.2)) continue; const d = Math.hypot(p[0] - want[0], p[1] - want[1]); if (d < bd) { bd = d; best = p; } } if (best) out.push(best); }
    return out;
  }
  // spots along a wall (floor devices facing into the room)
  function wallFloorSpots(lay, rid, k, { run = 0, off = 0.75 } = {}) {
    const runs = wallRuns(lay, rid).sort((a, b) => b.len - a.len); const r = runs[Math.min(run, runs.length - 1)]; const out = [];
    for (let t = 0; t < k; t++) { const s = r.s0 + r.len * (t + 1) / (k + 1); const nx = Math.sin(r.rot), nz = Math.cos(r.rot); const [x, z] = r.dir === 'e' ? [r.fixed + nx * off, s] : [s, r.fixed + nz * off]; out.push({ x: R2(x), z: R2(z), r: +r.rot.toFixed(4) }); }
    return out;
  }
  const isOnRun = (it, r) => r.dir === 'e' ? Math.abs(it.x - r.fixed) < 0.25 && it.z > r.s0 - 0.01 && it.z < r.s1 + 0.01 : Math.abs(it.z - r.fixed) < 0.25 && it.x > r.s0 - 0.01 && it.x < r.s1 + 0.01;
  // one wall piece centred on the longest free wall run (runIndex picks among free runs, longest first)
  function wallItem(d, rid, t, asset, { runIndex = 0, runOf = null, w, y = DISPLAYS[t].y, o = {}, extra = {}, along = 0.5 } = {}) {
    const runs = wallRuns(d.layout, rid).sort((a, b) => b.len - a.len);
    const free = runs.filter(r => !d.items.some(it => DISPLAYS[it.t]?.mount === 'wall' && isOnRun(it, r)));
    const run = runOf ? runs.find(r => isOnRun(runOf, r)) : (free[Math.min(runIndex, free.length - 1)] || runs[0]);
    const ww = Math.min(w ?? DISPLAYS[t].w[0], (runOf ? run.len / 2 : run.len) - 1); const c = run.s0 + run.len * along;
    const it = { id: id(), t, x: R2(run.dir === 'e' ? run.fixed : c), y, z: R2(run.dir === 'e' ? c : run.fixed), r: +run.rot.toFixed(4), w: R2(ww), o, ...(asset ? art(asset) : {}), ...extra };
    if (!asset) it.ar = extra.ar || 1.6;
    d.items.push(it); log.push(`  ${d.key} ${d.layout.rooms[rid].name}: ${t} on ${run.len}m wall (w ${it.w})`); return it;
  }
  function cluster(d, rid, t, assets, { w = 0.34, spacing = 0.52, ys = [1.5, 1.72, 1.46, 1.68, 1.52, 1.7], runIndex = 0, o = {} } = {}) {
    const first = wallItem(d, rid, t, assets[0], { runIndex, w, y: ys[0], o, along: 0.5 }); const run = wallRuns(d.layout, rid).find(r => isOnRun(first, r));
    const n = assets.length; const c0 = run.s0 + run.len / 2; const out = [first];
    assets.forEach((a, k) => { const s = c0 + (k - (n - 1) / 2) * spacing; const it = k === 0 ? first : { ...first, id: id(), ...art(a), y: ys[k % ys.length] }; if (run.dir === 'e') it.z = R2(s); else it.x = R2(s); if (k) { d.items.push(it); out.push(it); } });
    return out;
  }
  function floorItem(d, rid, t, at, extra = {}) {
    const [x, z] = at; const door = d._entry[rid]; const [cx, cz] = center(d.layout, rid);
    const r = extra.r ?? (door ? face(x, z, door[0], door[1]) : face(x, z, cx, cz));
    const it = { id: id(), t, x: R2(x), z: R2(z), r, w: extra.w ?? DISPLAYS[t].w[0], ...extra };
    if (DISPLAYS[t].mount === 'ceiling' && it.y == null) it.y = DISPLAYS[t].y;
    d.items.push(it); return it;
  }
  function hang(d, rid, display, assets, opts = {}) {
    const placed = autoHang(d, assets.map(a => ({ ...a, name: a.title })), { display, rooms: [rid], ...opts });
    for (const it of placed) { const a = assets.find(x => x.path === it.a); if (a) Object.assign(it, meta(a)); }
    log.push(`  ${d.key} ${d.layout.rooms[rid].name}: autoHang ${display} ×${placed.length}/${assets.length}`);
    return placed;
  }
  const vid = (u, t, extra = {}) => { const v = VIDEOS[u]; return { t, a: v.path, poster: v.poster, ar: +(v.w / v.h).toFixed(4), title: v.name.replace(/ \((vertical )?loop\)/, ''), tool: TOOLS[u], year: '2026', ...extra }; };
  const plots = {};
  const mk = (key, owner, title, desc, layout, music) => { const d = { v: 1, key, owner, title, desc, layout, items: [], music: music || { mode: 'off', tracks: [], loop: 'all', volume: 0.8 }, created: NOW, updated: NOW }; Object.defineProperty(d, '_entry', { value: entryDoors(layout), enumerable: false }); plots[key] = d; return d; };

  /* ── Nova Lumen · Liquid Light · east of the lobby ── */
  {
    const lay = layoutOf([['grand', 3, 8, 0, { 'Grand Salon': { name: 'The Red Salon', wall: 'red', floor: 'marble', ceil: 8, light: 'warm', ceiling: 'panels' } }],
      ['studio', 15, 11, 0, { Studio: { name: 'Flow Room', wall: 'black', floor: 'black', ceil: 4.5, light: 'dark', ceiling: 'track' } }]], { side: 'w', room: 'The Red Salon' });
    const d = mk('1,0', 'demo-nova', 'Liquid Light', 'Eight paintings made of noise — domain-warped fields poured like ink and frozen at the moment they look alive. Hung salon-style in gold, the way the old masters would have wanted.', lay);
    const salon = roomByName(lay, 'The Red Salon'), flow = roomByName(lay, 'Flow Room');
    hang(d, salon, 'gilded', ['nova-01', 'nova-02', 'nova-03', 'nova-04'].map(img), { maxW: 2.4, maxH: 2.8, opts: { finish: 'gold' } });
    hang(d, salon, 'gilded', ['nova-05', 'nova-06', 'nova-07'].map(img), { maxW: 2.4, maxH: 2.8, opts: { finish: 'gold' } });
    wallItem(d, salon, 'walltext', null, { runIndex: 0, w: 3.4, y: 2.0, o: { ink: 'gold', size: 1 }, extra: { title: 'Liquid Light', desc: 'Nova Lumen paints with noise. Each canvas starts as random numbers, warped through itself again and again until it flows. Nothing here was painted by hand — and nothing could have been painted by a machine alone.' } });
    const [cx, cz] = center(lay, salon);
    floorItem(d, salon, 'rug', [cx, cz], { w: 7, r: 0, o: { pattern: 'persian', color: '#5c1a22' } });
    floorItem(d, salon, 'bench', [cx, cz - 2.2], { w: 2.4, r: 0, o: { finish: 'velvet' } }); floorItem(d, salon, 'bench', [cx, cz + 2.2], { w: 2.4, r: Math.PI, o: { finish: 'velvet' } });
    for (const [dx, dz] of [[-8, -8], [8, -8], [-8, 8], [8, 8]]) floorItem(d, salon, 'plant', [cx + dx, cz + dz], { w: 0.9, o: { pot: 'pot' } });
    const runs = wallRuns(lay, flow).sort((a, b) => b.len - a.len); const r0 = runs.find(r => r.dir === 'e' && r.side < 0) || runs[0]; const c0 = (r0.s0 + r0.s1) / 2;
    const cine = { id: id(), ...vid('demo-nova', 'cinema'), x: R2(r0.dir === 'e' ? r0.fixed : c0), z: R2(r0.dir === 'e' ? c0 : r0.fixed), r: +r0.rot.toFixed(4), y: 2.25, w: Math.min(6, r0.len - 3), desc: 'The same fluid, set in motion. Seven seconds, looping forever.' }; d.items.push(cine);
    wallItem(d, flow, 'lightbox', img('nova-08'), { w: 4.4, y: 1.8 });
    const [fcx, fcz] = center(lay, flow); floorItem(d, flow, 'bench', [fcx - 1, fcz], { w: 2.2, r: +(cine.r + Math.PI).toFixed(4) });
    d.cover = 'assets/demo-nova/nova-06.webp';
  }
  /* ── Kai Mori · Signal / Noise · west of the lobby ── */
  {
    const lay = layoutOf([['maze', 9, 8, 1]], { side: 'e', room: 'Black Box I' });
    const d = mk('-1,0', 'demo-kai', 'Signal / Noise', 'A dark arcade of synthwave sunsets, corrupted signals and fractals. Follow the neon — the Screen Room has a working arcade machine.', lay);
    const R = nm => roomByName(lay, nm);
    const loopTrack = { mode: 'tracks', tracks: [{ a: MUSIC['demo-kai'].path, n: MUSIC['demo-kai'].name }], loop: 'one', volume: 0.7 };
    lay.rooms[R('Screen Room')].music = clone(loopTrack); lay.rooms[R('Neon Cell')].music = clone(loopTrack);
    wallItem(d, R('Black Box I'), 'lightbox', img('kai-01'), { w: 2.6, y: 1.75 });
    wallItem(d, R('Black Box I'), 'walltext', null, { runIndex: 0, w: 2.6, o: { ink: 'light', size: 1 }, extra: { title: 'Signal / Noise', desc: 'Every image in this show began as a clean signal — a sunset, a fractal, a grid — and was pushed until it broke. Kai Mori collects the beautiful wreckage.' } });
    wallItem(d, R('Neon Cell'), 'neon', img('kai-04'), { w: 1.5, o: { color: '#ff4fd8' } }); wallItem(d, R('Neon Cell'), 'neon', img('kai-08'), { w: 1.6, o: { color: '#3fe3ff' } });
    wallItem(d, R('Black Box II'), 'acrylic', img('kai-02'), { w: 1.6, y: 1.75 });
    wallItem(d, R('Passage'), 'mosaic', img('kai-03'), { w: 2.2 }); wallItem(d, R('Passage'), 'hexagon', img('kai-06'), { w: 1.4, o: { glow: true, color: '#ff4fd8' } });
    wallItem(d, R('Projection Room'), 'projection', img('kai-05'), { w: 4.2, y: 2.1 });
    const sr = R('Screen Room'); const ws = wallFloorSpots(lay, sr, 3, { off: 0.6 });
    d.items.push({ id: id(), ...vid('demo-kai', 'arcade', { title: 'Grid Runner' }), x: ws[0].x, z: ws[0].z, r: ws[0].r, w: 0.5, o: { color: '#ff4fd8' } });
    d.items.push({ id: id(), ...vid('demo-kai', 'crt', { title: 'Grid Runner (CRT cut)' }), x: ws[1].x, z: ws[1].z, r: ws[1].r, w: 0.55, o: { antenna: true } });
    d.items.push({ id: id(), ...vid('demo-kai', 'retropc', { title: 'Grid Runner (1989 build)' }), x: ws[2].x, z: ws[2].z, r: ws[2].r, w: 0.42 });
    wallItem(d, sr, 'neonscreen', null, { runIndex: 1, w: 1.6, y: 1.9, o: { color: '#3fe3ff' }, extra: vid('demo-kai', 'neonscreen', { title: 'Grid Runner (neon cut)' }) });
    wallItem(d, R('Red Room'), 'lightbox', img('kai-07'), { w: 1.3, y: 2.0 });
    const ex = R('Exit Corridor'); const er = wallRuns(lay, ex).sort((a, b) => b.len - a.len)[0]; const ec = (er.s0 + er.s1) / 2;
    d.items.push({ id: id(), ...vid('demo-kai', 'videowall'), x: R2(er.dir === 'e' ? er.fixed : ec), z: R2(er.dir === 'e' ? ec : er.fixed), r: +er.rot.toFixed(4), y: 2.0, w: 4 });
    d.cover = 'assets/demo-kai/kai-01.webp';
  }
  /* ── Iris Vale · Weather of Memory · north of the lobby (courtyard garden) ── */
  {
    const lay = layoutOf([['courtyard', 7, 6, 0, {
      'South Hall': { name: 'Morning Hall', wall: 'warm', floor: 'oak', light: 'warm' }, 'West Hall': { name: 'Mist Gallery', wall: 'sage', floor: 'herringbone', ceil: 6 },
      'North-West Hall': { name: 'Sea Room', wall: 'navy', floor: 'stone', light: 'cool' }, 'North Hall': { name: 'Night Wing', wall: 'charcoal', floor: 'carpet', light: 'dramatic' } }]], { side: 's', room: 'Morning Hall', garden: true });
    const d = mk('0,-1', 'demo-iris', 'Weather of Memory', 'Mountains that never existed, seas at their last light, watercolour weather. A slow walk around a quiet garden — with music.', lay,
      { mode: 'tracks', tracks: [{ a: MUSIC['demo-iris'].path, n: MUSIC['demo-iris'].name }], loop: 'all', volume: 0.75 });
    const R = nm => roomByName(lay, nm); const mH = R('Morning Hall'), mG = R('Mist Gallery'), sR = R('Sea Room'), nW = R('Night Wing');
    wallItem(d, mH, 'walltext', null, { w: 3, o: { ink: 'dark', size: 1 }, extra: { title: 'Weather of Memory', desc: 'Iris Vale grows landscapes from layered noise and lets digital watercolour bleed across them. Walk clockwise around the garden: morning, mist, sea, night.' } });
    hang(d, mH, 'oak', [img('iris-02'), img('iris-04')], { maxW: 1.4, opts: { mat: 'cream' } });
    wallItem(d, mG, 'scroll', img('iris-07'), { w: 1.1, y: 2.7 }); hang(d, mG, 'floatframe', [img('iris-01'), img('iris-05')], { maxW: 2.4, maxH: 2.2, opts: { finish: 'oak' } });
    wallItem(d, sR, 'canvas', img('iris-03'), { w: 3.2, y: 1.75 });
    const tv = wallFloorSpots(lay, sR, 1, { run: 1, off: 0.7 })[0]; d.items.push({ id: id(), ...vid('demo-iris', 'consoletv', { title: 'Tide' }), x: tv.x, z: tv.z, r: tv.r, w: 0.62 });
    wallItem(d, nW, 'tondo', img('iris-06'), { w: 1.7 }); wallItem(d, nW, 'tondo', img('iris-08'), { w: 1.7 });
    // the garden in the middle of the ring
    const gx = -INNER + 14 * CELL, gz = -INNER + 13 * CELL;
    d.items.push({ id: id(), t: 'tree', x: gx - 3, z: gz - 3, r: 0, w: 2.8 }, { id: id(), t: 'tree', x: gx + 3.5, z: gz + 2.5, r: 1, w: 2.3, o: { leaves: '#b77fc4' } });
    d.items.push({ id: id(), t: 'bench', x: gx + 0.5, z: gz - 0.2, r: 0.5, w: 1.8, o: { finish: 'walnut' } });
    d.items.push({ id: id(), t: 'easel', x: gx - 2.5, z: gz + 2.5, r: 0.8, w: 0.9, ...art(img('iris-03')), title: 'The Last Light (study)' });
    d.cover = 'assets/demo-iris/iris-01.webp';
  }
  /* ── Ozzy Quartz · Geometry Club · south of the lobby (rotunda) ── */
  {
    const lay = layoutOf([['cross', 7, 5, 0, { Rotunda: { floor: 'checker', ceil: 8, ceiling: 'skylight', wall: 'white' }, 'North Wing': { wall: 'mustard' }, 'East Wing': { wall: 'navy', light: 'dramatic' }, 'South Wing': { wall: 'white', floor: 'terrazzo' }, 'West Wing': { wall: 'red', light: 'warm' } }]], { side: 'n', room: 'North Wing' });
    const d = mk('0,1', 'demo-ozzy', 'Geometry Club', 'Rule-based pictures: Bauhaus grammars, Voronoi stained glass and concentric suns, around a rotunda with a levitating golden knot.', lay);
    const R = nm => roomByName(lay, nm); const rot = R('Rotunda'); const [cx, cz] = center(lay, rot);
    floorItem(d, rot, 'levitate', [cx, cz], { w: 1.3, r: 0, a: MODELS['demo-ozzy'].path, title: 'Gold Knot', desc: 'A (3,5) torus knot, extruded and gilded.', tool: 'parametric mesh', year: '2026', o: { color: '#ffd23f' } });
    const forms = [['ring', 'marble'], ['cairn', 'black'], ['twist', 'iris'], ['blob', 'chrome']];
    [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]].forEach(([dx, dz], k) => floorItem(d, rot, 'sculpture', [cx + dx, cz + dz], { w: 0.85, r: face(cx + dx, cz + dz, cx, cz), o: { form: forms[k][0], finish: forms[k][1], spin: k % 2 === 0 } }));
    wallItem(d, R('North Wing'), 'walltext', null, { w: 3, o: { ink: 'dark' }, extra: { title: 'Geometry Club', desc: 'Every picture here is the output of a small rulebook — a grammar for shapes. Ozzy writes the rules; the rules make the art.' } });
    const o1 = wallItem(d, R('North Wing'), 'modern', img('ozzy-01'), { w: 1.4, along: 0.3, o: { mat: 'white' } }); wallItem(d, R('North Wing'), 'modern', img('ozzy-02'), { runOf: o1, along: 0.72, w: 1.4, o: { mat: 'white' } });
    wallItem(d, R('East Wing'), 'stainedglass', img('ozzy-04'), { w: 1.6, y: 2.1 }); wallItem(d, R('East Wing'), 'stainedglass', img('ozzy-05'), { w: 1.7, y: 2.1 });
    wallItem(d, R('South Wing'), 'triptych', img('ozzy-03'), { w: 3.4 }); wallItem(d, R('South Wing'), 'hexagon', img('ozzy-07'), { w: 1.5 });
    wallItem(d, R('West Wing'), 'tondo', img('ozzy-08'), { w: 1.7, o: { finish: 'gold' } }); wallItem(d, R('West Wing'), 'canvas', img('ozzy-06'), { w: 2.8 });
    d.cover = 'assets/demo-ozzy/ozzy-01.webp';
  }
  /* ── Sol Ferreira · Living Systems · north-east ── */
  {
    const lay = layoutOf([['enfilade', 2, 11, 0, { 'Room I': { name: 'I · Cells', wall: 'white', floor: 'concrete' }, 'Room II': { name: 'II · Currents', wall: 'navy' }, 'Room III': { name: 'III · Ground', wall: 'terracotta', floor: 'stone' }, 'Room IV': { name: 'IV · Garden', wall: 'charcoal', light: 'dramatic' } }]], { side: 'w', room: 'I · Cells' });
    const d = mk('1,-1', 'demo-sol', 'Living Systems', 'Images that grew: reaction-diffusion corals, particle winds, maps of imaginary mountains. Four rooms in a row, from cell to landscape.', lay);
    const R = nm => roomByName(lay, nm); const r1 = R('I · Cells'), r2 = R('II · Currents'), r3 = R('III · Ground'), r4 = R('IV · Garden');
    wallItem(d, r1, 'walltext', null, { w: 2.6, o: { ink: 'dark' }, extra: { title: 'Living Systems', desc: 'Sol Ferreira does not draw. Sol sets up a tiny universe — two chemicals, ten thousand particles, one height map — and waits.' } });
    wallItem(d, r1, 'canvas', img('sol-01'), { w: 2.2 }); wallItem(d, r1, 'acrylic', img('sol-02'), { w: 1.4 });
    wallItem(d, r2, 'lightbox', img('sol-04'), { w: 1.5 }); wallItem(d, r2, 'floatframe', img('sol-03'), { w: 2.6 });
    floorItem(d, r3, 'floorinlay', center(lay, r3), { w: 4.5, r: 0, ...art(img('sol-06')) }); wallItem(d, r3, 'whiteframe', img('sol-05'), { w: 1.7 });
    wallItem(d, r4, 'pinned', img('sol-07'), { w: 1.3 }); wallItem(d, r4, 'shadowbox', img('sol-08'), { w: 1.2 });
    const p4 = rowSpots(lay, r4, 2, { gap: 4.5 });
    floorItem(d, r4, 'phone', p4[0], { w: 0.8, ...vid('demo-sol', 'phone', { title: 'Rise' }) });
    floorItem(d, r4, 'plinth', p4[1], { w: 0.7, a: MODELS['demo-sol'].path, title: 'Latent Bloom', desc: 'A flower grown from a sphere by displacing it with its own curvature.', tool: 'parametric mesh', year: '2026', o: { finish: 'concrete', spin: true } });
    d.cover = 'assets/demo-sol/sol-01.webp';
  }
  /* ── The Curators · Open Call: Group Show · south-west (museum wing, every display style) ── */
  {
    const lay = layoutOf([['museum', 5, 7, 2]], { side: 'n', room: 'Lobby' });
    const d = mk('-1,1', 'demo-curators', 'Open Call: Group Show', 'Work from every artist in Latent Halls, hung in every way we could think of: clotheslines, wires, banners, cubes, holograms, easels — and a billboard outside.', lay);
    const R = nm => roomByName(lay, nm); const pick = (...stems) => stems.map(img);
    const lob = R('Lobby'), cor = R('Corridor');
    wallItem(d, lob, 'walltext', null, { w: 3.2, o: { ink: 'dark', size: 1.1 }, extra: { title: 'Open Call', desc: 'Twice a year we invite every artist in the halls to send one work. This wing is the result: a crowded, joyful show of everyone — and every way we know to hang a picture.' } });
    wallItem(d, lob, 'mural', img('nova-08'), { w: 6.5, y: 3.2 });
    rowSpots(lay, lob, 2, { gap: 7 }).forEach(p => floorItem(d, lob, 'plant', p, { w: 0.9 }));
    const banners = pick('nova-07', 'iris-07', 'kai-07', 'nova-07'); const cdoor = d._entry[cor]; rowSpots(lay, cor, 4, { minWall: 1, gap: 8 }).forEach((p, k) => floorItem(d, cor, 'banner', p, { w: 1.1, y: 3.6, r: cdoor && cdoor[1] < p[1] ? Math.PI : 0, ...art(banners[k % 3]) }));
    const g1 = R('Gallery 1'); floorItem(d, g1, 'clothesline', center(lay, g1), { w: 6.5, as: pick('nova-03', 'kai-03', 'iris-04', 'ozzy-02', 'sol-05', 'nova-06', 'kai-06', 'ozzy-08').map(a => a.path), ars: Array(8).fill(1), title: 'Washing Day', desc: 'Eight square works from five artists, pegged up to dry.', o: { rope: 'lights' } });
    const g2 = R('Gallery 2'); const wp = pick('ozzy-01', 'sol-02', 'kai-02'); rowSpots(lay, g2, 3, { gap: 3.2 }).forEach((p, k) => floorItem(d, g2, 'wireposter', p, { w: 1.1, ...art(wp[k]) }));
    const g3 = R('Gallery 3'); const [c1, c2] = rowSpots(lay, g3, 2, { gap: 5 }); floorItem(d, g3, 'hangcube', c1, { w: 1.0, as: pick('iris-06', 'iris-08', 'kai-08', 'sol-01').map(a => a.path), ars: [1.6, 1, 1, 1], title: 'Night Cube', desc: 'Four works, one slowly turning cube.' }); floorItem(d, g3, 'glasspanel', c2, { w: 1.5, ...art(img('sol-03')) });
    const g4 = R('Gallery 4'); const es = pick('nova-01', 'iris-02', 'ozzy-04'); rowSpots(lay, g4, 3, { gap: 3.4 }).forEach((p, k) => floorItem(d, g4, k === 1 ? 'studioeasel' : 'easel', p, { w: 0.95, ...art(es[k]) }));
    const g5 = R('Gallery 5'); const [h1, h2] = rowSpots(lay, g5, 2, { gap: 5 }); floorItem(d, g5, 'hologram', h1, { w: 1.3, ...art(img('kai-01')), o: { color: '#3fe3ff' } }); floorItem(d, g5, 'portal', h2, { w: 2.2, ...art(img('nova-04')), o: { color: '#9d7bff' } });
    const g6 = R('Gallery 6'); const [p1, p2] = rowSpots(lay, g6, 2, { gap: 5 }); floorItem(d, g6, 'photocube', p1, { w: 0.6, as: pick('ozzy-02', 'ozzy-08', 'sol-05', 'kai-03').map(a => a.path), ars: [1, 1, 1, 1], title: 'Four Squares' }); floorItem(d, g6, 'totem', p2, { w: 0.95, ...art(img('iris-05')) });
    cluster(d, g6, 'polaroid', pick('nova-05', 'kai-05', 'iris-01', 'sol-04', 'ozzy-06'), { w: 0.36, spacing: 0.55 });
    // outside: a billboard facing the lobby, an A-frame at the door, a chrome knot in the lawn
    const lobbyDir = Math.atan2(64, -64); // from this plot's centre toward the plaza (+x, −z)
    d.items.push({ id: id(), t: 'billboard', x: 17, z: -22, r: +lobbyDir.toFixed(4), w: 8, ...art(img('kai-01')), title: 'Open Call — now showing' });
    const ent = lay.doors.find(dd => new Layout(clone(lay)).edgeSides(...dd).includes('.')); const ex = -INNER + ent[1] * CELL + 1, ez = -INNER + (ent[2] + 1) * CELL;
    d.items.push({ id: id(), t: 'aframe', x: R2(ex + 3), z: R2(ez - 2.5), r: Math.PI, w: 0.7, ...art(img('ozzy-01')), title: 'Open Call — all welcome' });
    d.items.push({ id: id(), t: 'sculpture', x: -21, z: -21, r: 0.4, w: 2, o: { form: 'knot', finish: 'chrome', spin: true } });
    d.cover = 'assets/demo-kai/kai-03.webp';
  }

  /* ── users & manifest ── */
  const users = {};
  for (const [uidv, a] of Object.entries(ARTISTS)) {
    const assets = Object.entries(META).filter(([, m]) => m.artist === uidv).map(([p, m]) => ({ id: p.split('/').pop().replace(/\.\w+$/, ''), path: p, kind: 'image', name: m.title, w: m.w, h: m.h, ar: +(m.w / m.h).toFixed(4), added: NOW }));
    if (VIDEOS[uidv]) { const v = VIDEOS[uidv]; assets.push({ id: v.path.split('/').pop().replace(/\.\w+$/, ''), path: v.path, kind: 'video', name: v.name, w: v.w, h: v.h, ar: +(v.w / v.h).toFixed(4), poster: v.poster, dur: v.dur, added: NOW }); }
    if (MODELS[uidv]) assets.push({ id: MODELS[uidv].path.split('/').pop().replace(/\.\w+$/, ''), path: MODELS[uidv].path, kind: 'model', name: MODELS[uidv].name, added: NOW });
    if (MUSIC[uidv]) assets.push({ id: MUSIC[uidv].path.split('/').pop().replace(/\.\w+$/, ''), path: MUSIC[uidv].path, kind: 'audio', name: MUSIC[uidv].name, dur: MUSIC[uidv].dur, added: NOW });
    users[uidv] = { uid: uidv, name: a.name, bio: a.bio, link: '', avatar: null, plots: Object.values(plots).filter(p => p.owner === uidv).map(p => p.key), assets, created: NOW, updated: NOW };
  }
  const manifest = { v: 1, updated: NOW, plots: {}, users: {} };
  for (const d of Object.values(plots)) manifest.plots[d.key] = plotSummary(d);
  for (const u of Object.values(users)) manifest.users[u.uid] = { name: u.name, avatar: null };
  const out = { 'world/manifest.json': manifest, _log: log };
  for (const d of Object.values(plots)) out[`world/plots/${d.key.replace(',', '_')}.json`] = d;
  for (const u of Object.values(users)) out[`world/users/${u.uid}.json`] = u;
  return out;
}, { META, ARTISTS, PROMPTS, TOOLS, VIDEOS, MODELS, MUSIC });

console.log(files._log.join('\n')); delete files._log;
// keep plots that real users made: only demo-* owned plots are replaced
const manPath = path.join(ROOT, 'world/manifest.json');
if (fs.existsSync(manPath)) { const old = JSON.parse(fs.readFileSync(manPath, 'utf8')); const m = files['world/manifest.json']; for (const [k, v] of Object.entries(old.plots || {})) if (!m.plots[k] && !String(v.owner).startsWith('demo-')) m.plots[k] = v; for (const [k, v] of Object.entries(old.users || {})) if (!m.users[k]) m.users[k] = v; }
for (const [p, v] of Object.entries(files)) { const fp = path.join(ROOT, p); fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, JSON.stringify(v, null, 1) + '\n'); console.log('wrote', p, Array.isArray(v.items) ? `(${v.items.length} items)` : ''); }
await browser.close(); server.close();
