/* Latent Halls — publishing server (Cloudflare Worker)
 *
 * The museum itself is a static site (index.html on GitHub Pages). This worker is the only thing
 * that can write to the repository:
 *   • Discord / Google sign-in (OAuth 2, no e-mail scope) → signed session tokens
 *   • artists' saves & uploads → commits on the `staging` branch (pending, not live)
 *   • every write is checked: you can only change your own exhibition, profile and assets
 *   • admins list pending changes per artist, walk around them in the app, then approve / reject;
 *     publishing copies the approved files from `staging` to `main` (→ GitHub Pages)
 *
 * Storage is plain files in the repo (same layout the app reads):
 *   world/manifest.json, world/plots/<x>_<z>.json, world/users/<uid>.json,
 *   world/changelog.json (staging only), world/banned.json, assets/<uid>/<id>.<ext>
 *
 * Configuration: see wrangler.toml and SETUP.md.
 */

const MANIFEST = 'world/manifest.json', CHANGELOG = 'world/changelog.json', BANNED = 'world/banned.json';
const GRID = 28, LOBBY_KEY = '0,0';
const KINDS = {
  image: ['webp', 'jpg', 'jpeg', 'png', 'gif', 'avif'],
  video: ['mp4', 'webm'],
  model: ['glb'],
  audio: ['mp3', 'ogg', 'm4a', 'wav'],
};
const MIME = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', glb: 'model/gltf-binary', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', json: 'application/json; charset=utf-8' };
const enc = new TextEncoder(), dec = new TextDecoder();

/* ───────────────────────────── small helpers ───────────────────────────── */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };
const nowISO = () => new Date().toISOString();
const rid = (n = 12) => crypto.randomUUID().replace(/-/g, '').slice(0, n);
const clone = o => JSON.parse(JSON.stringify(o));
const fileKey = k => k.replace(',', '_');
const plotPath = key => `world/plots/${fileKey(key)}.json`;
const userPath = uid => `world/users/${uid}.json`;
const isKey = k => typeof k === 'string' && /^-?\d{1,3},-?\d{1,3}$/.test(k);
const isUid = u => typeof u === 'string' && /^[a-z]+-[A-Za-z0-9_]{1,64}$/.test(u);
const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const num = (v, lo, hi, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const b64url = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64url = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
function toBase64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
const list = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

/* ───────────────────────────── signed tokens (sessions, OAuth state) ───────────────────────────── */
async function hmacKey(env) { if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) fail(500, 'SESSION_SECRET is not configured'); return crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); }
async function sign(env, payload) { const body = b64url(enc.encode(JSON.stringify(payload))); const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body))); return body + '.' + b64url(sig); }
async function verify(env, token) {
  if (typeof token !== 'string' || !token.includes('.')) return null; const [body, sig] = token.split('.');
  let ok = false; try { ok = await crypto.subtle.verify('HMAC', await hmacKey(env), unb64url(sig), enc.encode(body)); } catch { return null; }
  if (!ok) return null; let p; try { p = JSON.parse(dec.decode(unb64url(body))); } catch { return null; }
  if (!p.exp || p.exp < Date.now()) return null; return p;
}

/* ───────────────────────────── GitHub (Git Data API) ───────────────────────────── */
class GitHub {
  constructor(env) {
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) fail(500, 'GITHUB_TOKEN / GITHUB_REPO are not configured');
    this.env = env; this.base = `${env.GITHUB_API || 'https://api.github.com'}/repos/${env.GITHUB_REPO}`;
    this.main = env.MAIN_BRANCH || 'main'; this.staging = env.STAGING_BRANCH || 'staging';
  }
  async req(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) {
    const r = await fetch(this.base + path, { method, headers: { Authorization: `Bearer ${this.env.GITHUB_TOKEN}`, Accept: accept, 'User-Agent': 'latent-halls-worker', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (raw) { if (!r.ok) fail(r.status === 404 ? 404 : 502, `GitHub ${r.status}`); return r; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new HttpError(r.status === 404 ? 404 : r.status === 409 || r.status === 422 ? 409 : 502, `GitHub ${r.status}: ${j.message || ''}`); e.gh = r.status; throw e; }
    return j;
  }
  async head(branch) { try { const j = await this.req(`/git/ref/heads/${branch}`); return j.object.sha; } catch (e) { if (e.status === 404 || e.gh === 409) return null; throw e; } }
  async commit(sha) { return this.req(`/git/commits/${sha}`); }
  async tree(treeSha) {
    const j = await this.req(`/git/trees/${treeSha}?recursive=1`); if (j.truncated) console.warn('tree listing truncated');
    const m = new Map(); for (const e of j.tree || []) if (e.type === 'blob') m.set(e.path, { sha: e.sha, size: e.size }); return m;
  }
  async blob(sha) { // immutable → cache forever
    const cache = typeof caches !== 'undefined' ? caches.default : null; const ck = new Request(`https://latent-halls.cache/blob/${sha}`);
    if (cache) { const hit = await cache.match(ck); if (hit) return new Uint8Array(await hit.arrayBuffer()); }
    const r = await this.req(`/git/blobs/${sha}`, { accept: 'application/vnd.github.raw', raw: true }); const buf = new Uint8Array(await r.arrayBuffer());
    if (cache && buf.byteLength < 25e6) await cache.put(ck, new Response(buf, { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } }));
    return buf;
  }
  async createBlob(bytes) { return (await this.req('/git/blobs', { method: 'POST', body: { content: toBase64(bytes), encoding: 'base64' } })).sha; }
  async createTree(base, entries) { return (await this.req('/git/trees', { method: 'POST', body: { base_tree: base, tree: entries } })).sha; }
  async createCommit(message, tree, parents) { return (await this.req('/git/commits', { method: 'POST', body: { message, tree, parents, author: { name: 'Latent Halls', email: 'latent-halls@users.noreply.github.com', date: nowISO() } } })).sha; }
  async moveRef(branch, sha) { return this.req(`/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha, force: false } }); }
  async createRef(branch, sha) { return this.req('/git/refs', { method: 'POST', body: { ref: `refs/heads/${branch}`, sha } }); }
}

/** A read-only view of one commit: path → blob, lazily loaded and cached per isolate. */
const SNAP_CACHE = new Map(); // ref → { at, snap }
class Snapshot {
  constructor(gh, commitSha, treeSha, files) { this.gh = gh; this.sha = commitSha; this.treeSha = treeSha; this.files = files; this.json = new Map(); }
  static async of(gh, branch, { fresh = false } = {}) {
    const c = SNAP_CACHE.get(branch); if (!fresh && c && Date.now() - c.at < 8000) return c.snap;
    let sha = await gh.head(branch);
    if (!sha && branch === gh.staging) sha = await gh.head(gh.main); // staging not created yet → same as main
    if (!sha) return new Snapshot(gh, null, null, new Map()); // empty repository
    const cm = await gh.commit(sha); const snap = new Snapshot(gh, sha, cm.tree.sha, await gh.tree(cm.tree.sha));
    SNAP_CACHE.set(branch, { at: Date.now(), snap }); return snap;
  }
  has(path) { return this.files.has(path); }
  async bytes(path) { const f = this.files.get(path); if (!f) return null; return this.gh.blob(f.sha); }
  async readJSON(path) { if (this.json.has(path)) return clone(this.json.get(path)); const b = await this.bytes(path); let v = null; if (b) { try { v = JSON.parse(dec.decode(b)); } catch { v = null; } } this.json.set(path, v); return clone(v); }
}

/** Read-modify-write on the staging branch with optimistic concurrency (retries when someone else committed first). */
async function commitStaging(gh, message, mutate) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const stHead = await gh.head(gh.staging); const mainHead = await gh.head(gh.main);
    const base = stHead || mainHead; if (!base) fail(500, 'The repository has no main branch yet — push index.html first.');
    const cm = await gh.commit(base); const snap = new Snapshot(gh, base, cm.tree.sha, await gh.tree(cm.tree.sha));
    const changes = new Map(); // path → { json } | { bytes } | { sha } | null (delete)
    const tx = {
      snap,
      async read(path) { if (changes.has(path)) { const c = changes.get(path); return c === null ? null : c.json !== undefined ? clone(c.json) : null; } return snap.readJSON(path); },
      write(path, json) { changes.set(path, { json }); }, put(path, bytes) { changes.set(path, { bytes }); }, del(path) { changes.set(path, null); },
    };
    const result = await mutate(tx); if (!changes.size) return result;
    const entries = [];
    for (const [path, c] of changes) {
      if (c === null) { if (snap.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null }); continue; }
      if (c.json !== undefined) entries.push({ path, mode: '100644', type: 'blob', content: JSON.stringify(c.json, null, 1) + '\n' });
      else entries.push({ path, mode: '100644', type: 'blob', sha: await gh.createBlob(c.bytes) });
    }
    if (!entries.length) return result;
    const tree = await gh.createTree(cm.tree.sha, entries); const commit = await gh.createCommit(message, tree, [base]);
    try { if (stHead) await gh.moveRef(gh.staging, commit); else await gh.createRef(gh.staging, commit); SNAP_CACHE.delete(gh.staging); return result; }
    catch (e) { if (e.status === 409 || e.gh === 422) { await new Promise(r => setTimeout(r, 150 + Math.random() * 400)); continue; } throw e; }
  }
  fail(409, 'The museum is busy — please try again in a moment.');
}

/* ───────────────────────────── world data helpers (mirror the app) ───────────────────────────── */
function footprint(layout) { const bytes = new Uint8Array(Math.ceil(GRID * GRID / 8)); for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) if ((layout?.cells?.[j]?.[i] ?? '.') !== '.') { const k = j * GRID + i; bytes[k >> 3] |= 1 << (k & 7); } let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
const IMG_RE = /\.(webp|jpe?g|png|gif|avif)$/i;
function plotSummary(d) {
  const cover = d.cover || (d.items || []).map(it => it.a || it.as?.[0]).find(p => p && IMG_RE.test(p)) || (d.items || []).find(it => it.poster)?.poster || null;
  return { owner: d.owner, title: str(d.title || 'Untitled', 80), fp: footprint(d.layout), cover, n: (d.items || []).length, updated: d.updated || nowISO() };
}
function ownerOfPath(p, a, b) { let m; if ((m = p.match(/^world\/users\/([^/]+)\.json$/))) return m[1]; if ((m = p.match(/^assets\/([^/]+)\//))) return m[1]; if (p.startsWith('world/plots/')) return (b || a)?.owner || 'unknown'; return 'system'; }
const emptyManifest = () => ({ v: 1, updated: nowISO(), plots: {}, users: {} });

/** Validate + normalise an exhibition sent by the app. Throws 400 on anything malformed. */
function sanitizePlot(raw, key, uid) {
  if (!raw || typeof raw !== 'object') fail(400, 'Missing exhibition data');
  const lay = raw.layout || {}; const cells = lay.cells;
  if (!Array.isArray(cells) || cells.length !== GRID || cells.some(r => typeof r !== 'string' || r.length !== GRID || !/^[.a-zA-Z0-9]+$/.test(r))) fail(400, 'Invalid layout grid');
  const used = new Set(cells.join('').replace(/\./g, '')); if (!used.size) fail(400, 'An exhibition needs at least one room');
  const rooms = {}; for (const id of used) { const r = (lay.rooms || {})[id] || {};
    rooms[id] = { name: str(r.name || 'Gallery', 40), wall: str(r.wall || 'white', 20), floor: str(r.floor || 'oak', 20), ceil: num(r.ceil, 3, 12, 4.5), ceiling: str(r.ceiling || 'panels', 20), light: str(r.light || 'gallery', 20), music: sanitizeMusic(r.music, uid, true) }; }
  const doors = (Array.isArray(lay.doors) ? lay.doors : []).filter(d => Array.isArray(d) && (d[0] === 'e' || d[0] === 's') && Number.isInteger(d[1]) && Number.isInteger(d[2]) && d[1] >= -1 && d[2] >= -1 && d[1] < GRID && d[2] < GRID).slice(0, 400).map(d => [d[0], d[1], d[2]]);
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 800).map(it => sanitizeItem(it, uid)).filter(Boolean);
  const ids = new Set(); for (const it of items) { if (ids.has(it.id)) it.id = 'i' + rid(10); ids.add(it.id); }
  const out = { v: 1, key, owner: uid, title: str(raw.title || 'Untitled exhibition', 80), desc: str(raw.desc, 1200), layout: { cells: cells.slice(), rooms, doors }, items, music: sanitizeMusic(raw.music, uid, false), created: str(raw.created || nowISO(), 30), updated: nowISO() };
  if (raw.cover && assetOk(raw.cover, uid)) out.cover = str(raw.cover, 300);
  if (JSON.stringify(out).length > 600_000) fail(413, 'Exhibition is too large');
  return out;
}
/** Artists may only use their own uploads (assets/<uid>/…) or public web links. */
function assetOk(p, uid) { return typeof p === 'string' && p.length < 400 && (p.startsWith(`assets/${uid}/`) && !p.includes('..') || /^https:\/\/[^\s"'<>]+$/.test(p)); }
function sanitizeItem(it, uid) {
  if (!it || typeof it !== 'object' || typeof it.t !== 'string' || !/^[a-z0-9]{1,24}$/.test(it.t)) return null;
  const o = { id: str(it.id || 'i' + rid(10), 32).replace(/[^\w-]/g, '') || 'i' + rid(10), t: it.t, x: num(it.x, -31.5, 31.5), z: num(it.z, -31.5, 31.5), r: num(it.r, -100, 100), w: num(it.w, 0.05, 20, 1) };
  if (it.y != null) o.y = num(it.y, -2, 14, 1.6); if (it.ar != null) o.ar = num(it.ar, 0.05, 20, 1.333);
  if (it.a != null) { if (!assetOk(it.a, uid)) fail(403, 'You can only use your own uploads in your exhibition'); o.a = it.a; }
  if (Array.isArray(it.as)) { if (!it.as.every(p => assetOk(p, uid))) fail(403, 'You can only use your own uploads in your exhibition'); o.as = it.as.slice(0, 12); }
  if (Array.isArray(it.ars)) o.ars = it.ars.slice(0, 12).map(v => num(v, 0.05, 20, 1));
  if (it.poster != null) { if (!assetOk(it.poster, uid)) fail(403, 'You can only use your own uploads in your exhibition'); o.poster = it.poster; }
  if (it.url != null && /^https:\/\//.test(it.url)) o.url = str(it.url, 400);
  for (const k of ['title', 'tool', 'year']) if (it[k] != null) o[k] = str(it[k], k === 'title' ? 120 : 60);
  for (const k of ['desc', 'prompt']) if (it[k] != null) o[k] = str(it[k], 1500);
  if (it.link != null && /^https?:\/\//.test(it.link)) o.link = str(it.link, 400);
  if (it.o && typeof it.o === 'object') { o.o = {}; for (const [k, v] of Object.entries(it.o).slice(0, 20)) if (/^\w{1,20}$/.test(k) && (typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v) || typeof v === 'string' && v.length <= 40)) o.o[k] = v; }
  return o;
}
function sanitizeMusic(m, uid, room) {
  if (!m || typeof m !== 'object') return room ? { mode: 'inherit' } : { mode: 'off', tracks: [], loop: 'all', volume: 0.8 };
  const mode = ['off', 'tracks', 'spotify', ...(room ? ['inherit'] : [])].includes(m.mode) ? m.mode : room ? 'inherit' : 'off';
  const out = { mode };
  if (Array.isArray(m.tracks)) out.tracks = m.tracks.filter(t => t && assetOk(t.a, uid)).slice(0, 30).map(t => ({ a: t.a, n: str(t.n, 80) }));
  if (m.loop != null) out.loop = ['all', 'one', 'shuffle', 'none'].includes(m.loop) ? m.loop : 'all';
  if (m.spotify != null) { const s = str(m.spotify, 200); if (/^https:\/\/open\.spotify\.com\/(intl-[a-z-]+\/)?(playlist|album|track|artist|episode|show)\/[A-Za-z0-9]+/.test(s) || /^spotify:(playlist|album|track|artist|episode|show):[A-Za-z0-9]+$/.test(s)) out.spotify = s; }
  if (m.volume != null) out.volume = num(m.volume, 0, 1, 0.8);
  return out;
}

/* ───────────────────────────── request plumbing ───────────────────────────── */
function corsHeaders(req, env) {
  const origin = req.headers.get('Origin'); const allowed = list(env.ALLOWED_ORIGINS || '*');
  const ok = origin && (allowed.includes('*') || allowed.includes(origin));
  return { 'Access-Control-Allow-Origin': ok ? origin : allowed.includes('*') ? '*' : allowed[0] || '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
}
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': MIME.json, 'Cache-Control': 'no-store', ...extra } });
async function session(req, env) { const h = req.headers.get('Authorization') || ''; const t = h.startsWith('Bearer ') ? h.slice(7) : null; return t ? verify(env, t) : null; }
function isAdmin(env, uid) { return list(env.ADMINS).includes(uid); }
async function requireUser(req, env, gh, { write = true } = {}) {
  const s = await session(req, env); if (!s) fail(401, 'Please sign in again');
  if (write) { const snap = await Snapshot.of(gh, gh.staging); const banned = (await snap.readJSON(BANNED)) || []; if (banned.includes(s.uid)) fail(403, 'Your account has been suspended from editing.'); }
  const rl = rateLimit(s.uid, write ? 40 : 400); if (!rl) fail(429, 'Slow down a little — too many changes in a short time.');
  return s;
}
const RL = new Map(); // per-isolate best-effort throttle: uid → [timestamps]
function rateLimit(uid, max, windowMs = 10 * 60e3) { const t = Date.now(); const a = (RL.get(uid) || []).filter(x => t - x < windowMs); if (a.length >= max) return false; a.push(t); RL.set(uid, a); return true; }
async function requireAdmin(req, env) { const s = await session(req, env); if (!s) fail(401, 'Please sign in again'); if (!isAdmin(env, s.uid)) fail(403, 'Admins only'); return s; }
function safeReturn(env, url) {
  let u; try { u = new URL(url); } catch { fail(400, 'Bad return URL'); }
  const allowed = list(env.ALLOWED_ORIGINS || '*'); if (!allowed.includes('*') && !allowed.includes(u.origin)) fail(400, 'Return URL not allowed: ' + u.origin);
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') fail(400, 'Return URL must be https');
  u.hash = ''; return u.toString();
}

/* ───────────────────────────── OAuth providers ───────────────────────────── */
const PROVIDERS = {
  discord: {
    enabled: env => !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
    authorize: (env, redirect, state) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: 'identify', state, prompt: 'none' })}`,
    async profile(env, code, redirect) {
      const tr = await fetch('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirect }) });
      const tok = await tr.json(); if (!tr.ok || !tok.access_token) fail(400, 'Discord sign-in was not completed');
      const u = await (await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tok.access_token}` } })).json(); if (!u.id) fail(400, 'Could not read your Discord profile');
      return { uid: `discord-${u.id}`, name: str(u.global_name || u.username || 'Artist', 40), avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : null, provider: 'discord' };
    },
  },
  google: {
    enabled: env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    authorize: (env, redirect, state) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: 'openid profile', state, prompt: 'select_account' })}`,
    async profile(env, code, redirect) {
      const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirect }) });
      const tok = await tr.json(); if (!tr.ok || !tok.access_token) fail(400, 'Google sign-in was not completed');
      const u = await (await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } })).json(); if (!u.sub) fail(400, 'Could not read your Google profile');
      return { uid: `google-${u.sub}`, name: str(u.given_name || u.name || 'Artist', 40), avatar: u.picture || null, provider: 'google' };
    },
  },
};

/* ───────────────────────────── shared write helpers ───────────────────────────── */
async function profileOf(tx, s) { return (await tx.read(userPath(s.uid))) || { uid: s.uid, name: s.name, bio: '', link: '', avatar: s.avatar || null, plots: [], assets: [], created: nowISO() }; }
async function log(tx, s, entry) { const l = (await tx.read(CHANGELOG)) || []; l.push({ id: 'c' + rid(10), time: nowISO(), name: s.name, uid: s.uid, ...entry }); tx.write(CHANGELOG, l.slice(-1000)); }
async function touchManifest(tx, fn) { const m = (await tx.read(MANIFEST)) || emptyManifest(); m.plots ||= {}; m.users ||= {}; fn(m); tx.write(MANIFEST, m); return m; }
async function readBody(req) { try { return await req.json(); } catch { fail(400, 'Expected a JSON body'); } }

/* ───────────────────────────── routes ───────────────────────────── */
const routes = {
  'GET /api/config': async (req, env) => json({ discord: PROVIDERS.discord.enabled(env), google: PROVIDERS.google.enabled(env), repo: env.GITHUB_REPO, maxUploadMB: num(env.MAX_UPLOAD_MB, 1, 95, 20), maxPlots: num(env.MAX_PLOTS_PER_USER, 1, 50, 2), version: 1 }),

  'GET /api/auth/login': async (req, env) => {
    const u = new URL(req.url); const provider = u.searchParams.get('provider'); const P = PROVIDERS[provider];
    if (!P || !P.enabled(env)) fail(400, 'Unknown or disabled sign-in provider');
    const ret = safeReturn(env, u.searchParams.get('return') || ''); const redirect = `${u.origin}/api/auth/callback/${provider}`;
    const nonce = (u.searchParams.get('nonce') || '').replace(/[^\w-]/g, '').slice(0, 64); const state = await sign(env, { ret, provider, nonce, exp: Date.now() + 10 * 60e3 });
    return Response.redirect(P.authorize(env, redirect, state), 302);
  },
  'GET /api/auth/callback': async (req, env, provider) => {
    const u = new URL(req.url); const st = await verify(env, u.searchParams.get('state')); if (!st || st.provider !== provider) fail(400, 'Sign-in expired — please try again.');
    const back = (frag) => Response.redirect(st.ret + '#' + frag + (st.nonce ? '&lh_nonce=' + st.nonce : ''), 302); // the app only accepts a token carrying the nonce it created
    if (u.searchParams.get('error')) return back('lh_error=' + encodeURIComponent(u.searchParams.get('error_description') || u.searchParams.get('error')));
    try {
      const prof = await PROVIDERS[provider].profile(env, u.searchParams.get('code') || '', `${u.origin}/api/auth/callback/${provider}`);
      const token = await sign(env, { ...prof, exp: Date.now() + 30 * 24 * 3600e3 });
      return back('lh_token=' + encodeURIComponent(token));
    } catch (e) { return back('lh_error=' + encodeURIComponent(e.message || 'sign-in failed')); }
  },
  'GET /api/me': async (req, env) => {
    const s = await session(req, env); if (!s) fail(401, 'Not signed in');
    const gh = new GitHub(env); const snap = await Snapshot.of(gh, gh.staging);
    const profile = (await snap.readJSON(userPath(s.uid))) || { uid: s.uid, name: s.name, bio: '', link: '', avatar: s.avatar || null, plots: [], assets: [] };
    const banned = ((await snap.readJSON(BANNED)) || []).includes(s.uid);
    return json({ user: { uid: s.uid, name: profile.name || s.name, avatar: profile.avatar || s.avatar || null, provider: s.provider }, profile, isAdmin: isAdmin(env, s.uid), banned });
  },
  'POST /api/logout': async () => json({ ok: true }),

  'GET /api/file': async (req, env) => {
    const u = new URL(req.url); const path = u.searchParams.get('path') || ''; const ref = u.searchParams.get('ref') === 'main' ? 'main' : 'staging';
    if (!/^(world|assets)\/[\w\-./]+$/.test(path) || path.includes('..')) fail(400, 'Bad path');
    const gh = new GitHub(env); const snap = await Snapshot.of(gh, ref === 'main' ? gh.main : gh.staging);
    const bytes = await snap.bytes(path); if (!bytes) return json({ error: 'not found' }, 404);
    const ext = path.split('.').pop().toLowerCase(); const immutable = path.startsWith('assets/');
    return new Response(bytes, { headers: { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store', 'Access-Control-Allow-Origin': '*' } });
  },

  'POST /api/upload': async (req, env) => {
    const gh = new GitHub(env); const s = await requireUser(req, env, gh);
    const max = num(env.MAX_UPLOAD_MB, 1, 95, 20) * 1024 * 1024; const len = +req.headers.get('Content-Length') || 0; if (len > max + 2e6) fail(413, `Files can be at most ${Math.round(max / 1048576)} MB`);
    const fd = await req.formData(); let meta; try { meta = JSON.parse(fd.get('meta') || '{}'); } catch { fail(400, 'Bad upload metadata'); }
    const file = fd.get('file'); if (!file || typeof file === 'string') fail(400, 'No file');
    const kind = meta.kind; const ext = String(meta.ext || '').toLowerCase(); if (!KINDS[kind] || !KINDS[kind].includes(ext)) fail(415, `Unsupported ${kind || 'file'} type .${ext}`);
    const bytes = new Uint8Array(await file.arrayBuffer()); if (bytes.byteLength > max) fail(413, `Files can be at most ${Math.round(max / 1048576)} MB`); if (!bytes.byteLength) fail(400, 'Empty file');
    let posterBytes = null, posterExt = null; const poster = fd.get('poster');
    if (poster && typeof poster !== 'string') { posterExt = (poster.name || '').split('.').pop().toLowerCase(); if (!KINDS.image.includes(posterExt)) posterExt = 'webp'; posterBytes = new Uint8Array(await poster.arrayBuffer()); if (posterBytes.byteLength > 3e6) posterBytes = null; }
    const id = 'a' + rid(11); const path = `assets/${s.uid}/${id}.${ext}`; const posterPath = posterBytes ? `assets/${s.uid}/${id}.poster.${posterExt}` : undefined;
    const asset = { id, path, kind, name: str(meta.name || 'Untitled', 120), w: meta.w ? num(meta.w, 1, 20000) : undefined, h: meta.h ? num(meta.h, 1, 20000) : undefined, ar: meta.ar ? num(meta.ar, 0.05, 20, 1) : undefined, dur: meta.dur ? num(meta.dur, 0, 36000) : undefined, size: bytes.byteLength, poster: posterPath, added: nowISO() };
    for (const k of Object.keys(asset)) if (asset[k] === undefined) delete asset[k];
    const profile = await commitStaging(gh, `${s.name} uploaded ${kind} “${asset.name}”`, async tx => {
      const prof = await profileOf(tx, s); const n = (prof.assets || []).length; if (n >= num(env.MAX_ASSETS_PER_USER, 10, 5000, 400)) fail(403, 'Your library is full — delete something first.');
      tx.put(path, bytes); if (posterBytes) tx.put(posterPath, posterBytes);
      prof.assets = [...(prof.assets || []), asset]; prof.updated = nowISO(); tx.write(userPath(s.uid), prof);
      if (n === 0) await touchManifest(tx, m => { m.users[s.uid] = { name: prof.name, avatar: prof.avatar || null }; });
      await log(tx, s, { kind: 'upload', summary: `uploaded ${kind} “${asset.name}”`, path }); return prof;
    });
    return json({ asset, profile });
  },
  'POST /api/link': async (req, env) => {
    const gh = new GitHub(env); const s = await requireUser(req, env, gh); const b = await readBody(req);
    const url = str(b.url, 400); if (!/^https:\/\/[^\s"'<>]+$/.test(url)) fail(400, 'Links must start with https://');
    const kind = ['youtube', 'spotify', 'image', 'video', 'link'].includes(b.kind) ? b.kind : 'link';
    const asset = { id: 'a' + rid(11), path: url, url, kind, name: str(b.name || url, 120), added: nowISO() }; if (b.ar) asset.ar = num(b.ar, 0.05, 20, 1.777); if (b.w) asset.w = num(b.w, 1, 20000); if (b.h) asset.h = num(b.h, 1, 20000);
    const profile = await commitStaging(gh, `${s.name} added a ${kind} link`, async tx => { const prof = await profileOf(tx, s); prof.assets = [...(prof.assets || []), asset]; prof.updated = nowISO(); tx.write(userPath(s.uid), prof); await log(tx, s, { kind: 'upload', summary: `added ${kind} link`, path: url }); return prof; });
    return json({ asset, profile });
  },
  'POST /api/asset': async (req, env) => {
    const gh = new GitHub(env); const s = await requireUser(req, env, gh); const b = await readBody(req);
    const profile = await commitStaging(gh, `${s.name} edited their library`, async tx => {
      const prof = await profileOf(tx, s); const a = (prof.assets || []).find(x => x.path === b.path); if (!a) fail(404, 'Asset not found in your library');
      const p = b.patch || {}; if (p.name != null) a.name = str(p.name, 120); if (p.credit != null) a.credit = str(p.credit, 200);
      if (p.deleted) prof.assets = prof.assets.filter(x => x.path !== b.path); // the file itself stays (it may still hang in a published room)
      prof.updated = nowISO(); tx.write(userPath(s.uid), prof); return prof;
    });
    return json({ profile });
  },
  'POST /api/profile': async (req, env) => {
    const gh = new GitHub(env); const s = await requireUser(req, env, gh); const b = await readBody(req);
    const name = str(b.name, 40).trim(); if (name.length < 2) fail(400, 'Name too short');
    const profile = await commitStaging(gh, `${name} updated their profile`, async tx => {
      const prof = await profileOf(tx, s); prof.name = name; if (b.bio != null) prof.bio = str(b.bio, 600); if (b.link != null) prof.link = /^https?:\/\//.test(b.link) ? str(b.link, 300) : '';
      if (b.avatar !== undefined) prof.avatar = b.avatar && (assetOk(b.avatar, s.uid)) ? b.avatar : (s.avatar || null);
      prof.updated = nowISO(); tx.write(userPath(s.uid), prof); await touchManifest(tx, m => { m.users[s.uid] = { name: prof.name, avatar: prof.avatar || null }; });
      await log(tx, s, { kind: 'profile', summary: 'updated profile' }); return prof;
    });
    return json({ profile });
  },
  'POST /api/save': async (req, env) => {
    const gh = new GitHub(env); const s = await requireUser(req, env, gh); const b = await readBody(req);
    const key = b.key; if (!isKey(key)) fail(400, 'Bad plot'); if (key === LOBBY_KEY) fail(403, 'The lobby cannot be claimed.');
    const [px, pz] = key.split(',').map(Number); if (Math.abs(px) > 200 || Math.abs(pz) > 200) fail(400, 'That plot is too far out');
    const plot = sanitizePlot(b.plot, key, s.uid); const main = await Snapshot.of(gh, gh.main, { fresh: true });
    const live = await main.readJSON(plotPath(key)); if (live && live.owner !== s.uid) fail(403, 'This plot belongs to another artist.');
    let manifest;
    const profile = await commitStaging(gh, `${s.name} saved “${plot.title}” (${key})`, async tx => {
      const cur = await tx.read(plotPath(key)); if (cur && cur.owner !== s.uid) fail(403, 'This plot belongs to another artist.');
      const prof = await profileOf(tx, s);
      if (!(prof.plots || []).includes(key)) { if ((prof.plots || []).length >= num(env.MAX_PLOTS_PER_USER, 1, 50, 2)) fail(403, 'You have reached the plot limit.'); prof.plots = [...(prof.plots || []), key]; prof.updated = nowISO(); tx.write(userPath(s.uid), prof); }
      if (cur?.created) plot.created = cur.created; tx.write(plotPath(key), plot);
      manifest = await touchManifest(tx, m => { m.plots[key] = plotSummary(plot); m.users[s.uid] = { name: prof.name, avatar: prof.avatar || null }; m.updated = nowISO(); });
      await log(tx, s, { kind: 'save', key, summary: cur || live ? `updated “${plot.title}”` : `created “${plot.title}” on plot ${key}` }); return prof;
    });
    return json({ ok: true, profile, manifest });
  },
  'POST /api/delete-plot': async (req, env) => {
    const gh = new GitHub(env); const s = await requireUser(req, env, gh); const b = await readBody(req); const key = b.key; if (!isKey(key)) fail(400, 'Bad plot');
    const main = await Snapshot.of(gh, gh.main, { fresh: true }); const live = await main.readJSON(plotPath(key)); if (live && live.owner !== s.uid) fail(403, 'This plot belongs to another artist.');
    let manifest;
    const profile = await commitStaging(gh, `${s.name} deleted their exhibition (${key})`, async tx => {
      const cur = await tx.read(plotPath(key)); if (cur && cur.owner !== s.uid) fail(403, 'This plot belongs to another artist.'); if (!cur && !live) fail(404, 'Nothing to delete');
      const prof = await profileOf(tx, s); if ((prof.plots || []).includes(key)) { prof.plots = prof.plots.filter(k => k !== key); prof.updated = nowISO(); tx.write(userPath(s.uid), prof); }
      tx.del(plotPath(key)); manifest = await touchManifest(tx, m => { delete m.plots[key]; m.updated = nowISO(); });
      await log(tx, s, { kind: 'delete', key, summary: `deleted exhibition on plot ${key}` }); return prof;
    });
    return json({ ok: true, profile, manifest });
  },

  /* ── moderation ── */
  'GET /api/admin/pending': async (req, env) => { await requireAdmin(req, env); const gh = new GitHub(env); return json(await pendingOf(gh)); },
  'POST /api/admin/publish': async (req, env) => {
    const admin = await requireAdmin(req, env); const b = await readBody(req); const gh = new GitHub(env);
    const reject = new Set((b.reject || []).filter(isUid)), approve = new Set((b.approve || []).filter(u => isUid(u) && !reject.has(u))); if (!approve.size && !reject.size) fail(400, 'Nothing selected');
    return json(await publish(gh, admin, approve, reject));
  },
  'POST /api/admin/ban': async (req, env) => {
    const admin = await requireAdmin(req, env); const b = await readBody(req); if (!isUid(b.uid)) fail(400, 'Bad user'); const gh = new GitHub(env);
    await commitStaging(gh, `${admin.name} ${b.banned ? 'suspended' : 'restored'} ${b.uid}`, async tx => { const set = new Set((await tx.read(BANNED)) || []); b.banned ? set.add(b.uid) : set.delete(b.uid); tx.write(BANNED, [...set]); });
    return json({ ok: true });
  },
};

/** Changed files (main → staging) grouped by the artist who owns them. */
async function pendingOf(gh) {
  const [main, st] = await Promise.all([Snapshot.of(gh, gh.main, { fresh: true }), Snapshot.of(gh, gh.staging, { fresh: true })]);
  const paths = new Set([...main.files.keys(), ...st.files.keys()].filter(p => (p.startsWith('world/') || p.startsWith('assets/')) && p !== MANIFEST && p !== CHANGELOG && p !== BANNED));
  const byUser = {};
  for (const p of paths) {
    const a = main.files.get(p), b = st.files.get(p); if (a && b && a.sha === b.sha) continue;
    const isPlot = p.startsWith('world/plots/'); const av = isPlot && a ? await main.readJSON(p) : null, bv = isPlot && b ? await st.readJSON(p) : null;
    const who = ownerOfPath(p, av, bv); (byUser[who] ||= { uid: who, files: [] }).files.push({ path: p, change: !a ? 'added' : !b ? 'removed' : 'modified' });
  }
  const m = (await st.readJSON(MANIFEST)) || emptyManifest(), mm = (await main.readJSON(MANIFEST)) || emptyManifest(); const log = (await st.readJSON(CHANGELOG)) || [];
  return { main: main.sha, staging: st.sha, users: Object.values(byUser).map(u => ({ ...u, name: m.users?.[u.uid]?.name || mm.users?.[u.uid]?.name || u.uid, avatar: m.users?.[u.uid]?.avatar || null, log: log.filter(e => e.uid === u.uid) })) };
}

/** Copy approved artists' files staging → main; revert rejected artists' files on staging. */
async function publish(gh, admin, approve, reject) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const pend = await pendingOf(gh); const main = await Snapshot.of(gh, gh.main, { fresh: true }); const st = await Snapshot.of(gh, gh.staging, { fresh: true });
    if (!main.sha) fail(500, 'No main branch');
    // 1) main: approved files + updated manifest
    const mm = (await main.readJSON(MANIFEST)) || emptyManifest(); mm.plots ||= {}; mm.users ||= {};
    const mainEntries = []; const names = [];
    for (const u of pend.users) {
      if (!approve.has(u.uid)) continue; names.push(u.name);
      for (const f of u.files) {
        const sf = st.files.get(f.path); mainEntries.push({ path: f.path, mode: '100644', type: 'blob', sha: sf ? sf.sha : null });
        const km = f.path.match(/^world\/plots\/(-?\d+)_(-?\d+)\.json$/); if (km) { const key = `${km[1]},${km[2]}`; const v = sf ? await st.readJSON(f.path) : null; if (v) mm.plots[key] = plotSummary(v); else delete mm.plots[key]; }
        if (f.path === userPath(u.uid) && sf) { const v = await st.readJSON(f.path); mm.users[u.uid] = { name: v.name, avatar: v.avatar || null }; }
      }
    }
    let newMain = main.sha;
    if (mainEntries.length) {
      mm.updated = nowISO(); mainEntries.push({ path: MANIFEST, mode: '100644', type: 'blob', content: JSON.stringify(mm, null, 1) + '\n' });
      const tree = await gh.createTree(main.treeSha, mainEntries); newMain = await gh.createCommit(`Publish: ${names.join(', ')} (approved by ${admin.name})`, tree, [main.sha]);
      try { await gh.moveRef(gh.main, newMain); } catch (e) { if (e.status === 409) continue; throw e; }
      SNAP_CACHE.delete(gh.main);
    }
    // 2) staging: drop rejected changes, rebuild the staging manifest = main + what is still pending, merge main in
    for (let k = 0; k < 4; k++) {
      const st2 = await Snapshot.of(gh, gh.staging, { fresh: true }); const stEntries = [];
      for (const u of pend.users) if (reject.has(u.uid)) for (const f of u.files) { const mf = main.files.get(f.path); stEntries.push({ path: f.path, mode: '100644', type: 'blob', sha: mf ? mf.sha : null }); }
      // staging manifest already describes everything pending; only the rejected entries go back to their live state
      const sm = (await st2.readJSON(MANIFEST)) || clone(mm); sm.plots ||= {}; sm.users ||= {};
      for (const e of stEntries) {
        const km = e.path.match(/^world\/plots\/(-?\d+)_(-?\d+)\.json$/); if (km) { const key = `${km[1]},${km[2]}`; if (mm.plots[key]) sm.plots[key] = mm.plots[key]; else delete sm.plots[key]; }
        const um = e.path.match(/^world\/users\/([^/]+)\.json$/); if (um) { if (mm.users[um[1]]) sm.users[um[1]] = mm.users[um[1]]; else delete sm.users[um[1]]; }
      }
      for (const u of pend.users) if (approve.has(u.uid)) { for (const [key, v] of Object.entries(mm.plots)) if (v.owner === u.uid) sm.plots[key] = v; if (mm.users[u.uid]) sm.users[u.uid] = mm.users[u.uid]; }
      sm.updated = nowISO();
      const done = new Set([...approve, ...reject]); const log = ((await st2.readJSON(CHANGELOG)) || []).filter(e => !done.has(e.uid));
      stEntries.push({ path: MANIFEST, mode: '100644', type: 'blob', content: JSON.stringify(sm, null, 1) + '\n' }, { path: CHANGELOG, mode: '100644', type: 'blob', content: JSON.stringify(log, null, 1) + '\n' });
      const tree = await gh.createTree(st2.treeSha, stEntries); const parents = mainEntries.length && st2.sha !== newMain ? [st2.sha, newMain] : [st2.sha];
      const commit = await gh.createCommit(`Review by ${admin.name}: ${approve.size} approved, ${reject.size} rejected`, tree, parents);
      try { if (await gh.head(gh.staging)) await gh.moveRef(gh.staging, commit); else await gh.createRef(gh.staging, commit); SNAP_CACHE.delete(gh.staging); return { ok: true, main: newMain, staging: commit, published: names }; }
      catch (e) { if (e.status === 409) continue; throw e; }
    }
    fail(409, 'Staging kept changing — publish again.');
  }
  fail(409, 'The live branch changed during publishing — please try again.');
}

/* ───────────────────────────── entry point ───────────────────────────── */
export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url); let path = url.pathname.replace(/\/+$/, ''); let arg;
    const m = path.match(/^\/api\/auth\/callback\/(\w+)$/); if (m) { path = '/api/auth/callback'; arg = m[1]; if (!PROVIDERS[arg]) arg = null; }
    const h = routes[`${req.method} ${path}`];
    let res;
    try {
      if (!h || (path === '/api/auth/callback' && !arg)) res = path === '' || path === '/' ? json({ name: 'Latent Halls publishing server', ok: true }) : json({ error: 'Not found' }, 404);
      else res = await h(req, env, arg);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500; if (status >= 500) console.error(e);
      res = json({ error: e.message || 'Server error' }, status);
    }
    const out = new Response(res.body, res); for (const [k, v] of Object.entries(cors)) if (!(k === 'Access-Control-Allow-Origin' && out.headers.has(k))) out.headers.set(k, v);
    return out;
  },
};
export const _test = { sign, verify, sanitizePlot, plotSummary, footprint, SNAP_CACHE, RL };
