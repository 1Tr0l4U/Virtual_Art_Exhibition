// End-to-end test of worker.js against an in-memory fake of the GitHub Git Data API.
//   node worker/test/mock-test.mjs
import worker, { _test } from '../worker.js';
import assert from 'node:assert/strict';

import { installFakeGitHub } from './fake-github.mjs';
const seed = new Map([
  ['world/manifest.json', Buffer.from(JSON.stringify({ v: 1, plots: { '3,3': { owner: 'discord-owner', title: 'Owned' } }, users: { 'discord-owner': { name: 'Owner' } } }))],
  ['world/plots/3_3.json', Buffer.from(JSON.stringify({ key: '3,3', owner: 'discord-owner', title: 'Owned', layout: { cells: [], rooms: {}, doors: [] }, items: [] }))],
  ['index.html', Buffer.from('<!doctype html>')],
]);
const fake = installFakeGitHub(seed); const store = fake.store;
const env = { GITHUB_TOKEN: 't', GITHUB_REPO: 'me/museum', GITHUB_API: 'https://api.github.test', SESSION_SECRET: 'x'.repeat(32), ADMINS: 'discord-admin', ALLOWED_ORIGINS: 'https://me.github.io', DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 's', MAX_PLOTS_PER_USER: '2' };
const W = 'https://api.example';
async function call(method, path, { token, body, form } = {}) {
  const headers = { Origin: 'https://me.github.io' }; if (token) headers.Authorization = 'Bearer ' + token; if (body) headers['Content-Type'] = 'application/json';
  _test.SNAP_CACHE.clear(); // isolates are short-lived; don't let the 8 s cache hide writes between steps
  const res = await worker.fetch(new Request(W + path, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) }), env);
  const text = await res.text(); let j; try { j = JSON.parse(text); } catch { j = text; } return { status: res.status, j, res };
}
const token = (uid, name) => _test.sign(env, { uid, name, avatar: null, provider: 'discord', exp: Date.now() + 3600e3 });
const read = async (ref, path) => { const r = await call('GET', `/api/file?ref=${ref}&path=${encodeURIComponent(path)}`); return r.status === 200 ? r.j : null; };
const cells = (ch, x0, y0, w, h) => Array.from({ length: 28 }, (_, j) => Array.from({ length: 28 }, (_, i) => i >= x0 && i < x0 + w && j >= y0 && j < y0 + h ? ch : '.').join(''));
const plot = (title, extra = {}) => ({ title, layout: { cells: cells('a', 5, 5, 6, 6), rooms: { a: { name: 'Room' } }, doors: [['e', 4, 7]] }, items: [], music: { mode: 'off' }, ...extra });
let pass = 0; const t = async (name, fn) => { await fn(); pass++; console.log('  ✓', name); };

const alice = await token('discord-alice', 'Alice'), bob = await token('discord-bob', 'Bob'), admin = await token('discord-admin', 'Admin');
console.log('worker mock tests');
await t('config + CORS', async () => { const r = await call('GET', '/api/config'); assert.equal(r.status, 200); assert.equal(r.j.discord, true); assert.equal(r.j.google, false); assert.equal(r.res.headers.get('access-control-allow-origin'), 'https://me.github.io'); });
await t('login redirects to Discord with signed state; foreign return URL refused', async () => {
  const r = await worker.fetch(new Request(W + '/api/auth/login?provider=discord&return=' + encodeURIComponent('https://me.github.io/museum/')), env); assert.equal(r.status, 302); const loc = new URL(r.headers.get('location')); assert.equal(loc.hostname, 'discord.com'); assert.equal(loc.searchParams.get('scope'), 'identify'); assert.ok(await _test.verify(env, loc.searchParams.get('state')));
  const bad = await call('GET', '/api/auth/login?provider=discord&return=' + encodeURIComponent('https://evil.example/')); assert.equal(bad.status, 400);
});
await t('tokens: tampered / expired rejected', async () => { assert.equal(await _test.verify(env, alice.slice(0, -2) + 'xx'), null); assert.equal(await _test.verify(env, await _test.sign(env, { uid: 'x', exp: Date.now() - 1 })), null); assert.equal((await call('GET', '/api/me', { token: 'nope.nope' })).status, 401); });
await t('me: new user gets an empty profile', async () => { const r = await call('GET', '/api/me', { token: alice }); assert.equal(r.status, 200); assert.equal(r.j.user.uid, 'discord-alice'); assert.equal(r.j.isAdmin, false); assert.deepEqual(r.j.profile.assets, []); });
let imgPath;
await t('upload an image → staging only, listed in the profile', async () => {
  const fd = new FormData(); fd.append('meta', JSON.stringify({ kind: 'image', name: 'Sunset', w: 800, h: 600, ar: 1.333, ext: 'webp' })); fd.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }), 'upload.webp');
  const r = await call('POST', '/api/upload', { token: alice, form: fd }); assert.equal(r.status, 200, JSON.stringify(r.j)); imgPath = r.j.asset.path; assert.match(imgPath, /^assets\/discord-alice\/a\w+\.webp$/);
  assert.equal(r.j.profile.assets.length, 1); const f = await call('GET', `/api/file?ref=staging&path=${imgPath}`); assert.equal(f.status, 200); assert.equal(f.res.headers.get('content-type'), 'image/webp');
  assert.equal((await call('GET', `/api/file?ref=main&path=${imgPath}`)).status, 404);
});
await t('upload: bad type refused', async () => { const fd = new FormData(); fd.append('meta', JSON.stringify({ kind: 'image', name: 'x', ext: 'exe' })); fd.append('file', new Blob([new Uint8Array([1])]), 'x.exe'); assert.equal((await call('POST', '/api/upload', { token: alice, form: fd })).status, 415); });
await t('save exhibition with own image', async () => {
  const r = await call('POST', '/api/save', { token: alice, body: { key: '1,2', plot: plot('Alice Show', { items: [{ id: 'i1', t: 'gilded', x: 0, z: 0, r: 0, w: 1, a: imgPath, title: 'Sunset' }] }) } });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.manifest.plots['1,2'].owner, 'discord-alice'); assert.equal(r.j.manifest.plots['1,2'].cover, imgPath); assert.deepEqual(r.j.profile.plots, ['1,2']);
  const st = await read('staging', 'world/plots/1_2.json'); assert.equal(st.owner, 'discord-alice'); assert.equal(await read('main', 'world/plots/1_2.json'), null);
});
await t('ownership: cannot overwrite someone else’s plot (live or pending), cannot use others’ uploads, lobby refused', async () => {
  assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '1,2', plot: plot('Hijack') } })).status, 403);
  assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '3,3', plot: plot('Hijack live') } })).status, 403);
  assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '5,5', plot: plot('Steal', { items: [{ id: 'x', t: 'gilded', x: 0, z: 0, a: imgPath }] }) } })).status, 403);
  assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '0,0', plot: plot('Lobby') } })).status, 403);
  assert.equal((await call('POST', '/api/delete-plot', { token: bob, body: { key: '1,2' } })).status, 403);
});
await t('owner field is forced to the signer, junk is stripped', async () => {
  const r = await call('POST', '/api/save', { token: bob, body: { key: '-2,1', plot: { ...plot('Bob Show'), owner: 'discord-alice', items: [{ id: 'k', t: 'modern', x: 999, z: 0, w: 1, a: 'https://example.com/a.jpg', evil: '<script>' }] } } });
  assert.equal(r.status, 200, JSON.stringify(r.j)); const st = await read('staging', 'world/plots/-2_1.json'); assert.equal(st.owner, 'discord-bob'); assert.equal(st.items[0].x, 31.5); assert.equal(st.items[0].evil, undefined);
});
await t('plot limit', async () => { assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '-3,1', plot: plot('Two') } })).status, 200); assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '-4,1', plot: plot('Three') } })).status, 403); });
await t('profile update', async () => { const r = await call('POST', '/api/profile', { token: alice, body: { name: 'Alice A.', bio: 'hi', link: 'javascript:alert(1)' } }); assert.equal(r.status, 200); assert.equal(r.j.profile.link, ''); assert.equal((await read('staging', 'world/manifest.json')).users['discord-alice'].name, 'Alice A.'); });
await t('admin only endpoints', async () => { assert.equal((await call('GET', '/api/admin/pending', { token: alice })).status, 403); assert.equal((await call('GET', '/api/admin/pending')).status, 401); });
await t('pending lists changes per artist with their log', async () => {
  const r = await call('GET', '/api/admin/pending', { token: admin }); assert.equal(r.status, 200); const by = Object.fromEntries(r.j.users.map(u => [u.uid, u]));
  assert.ok(by['discord-alice'] && by['discord-bob']); assert.ok(by['discord-alice'].files.some(f => f.path === 'world/plots/1_2.json' && f.change === 'added')); assert.ok(by['discord-alice'].files.some(f => f.path === imgPath)); assert.ok(by['discord-alice'].log.length >= 3); assert.equal(by['discord-alice'].name, 'Alice A.');
});
await t('publish: approve Alice, reject Bob', async () => {
  const r = await call('POST', '/api/admin/publish', { token: admin, body: { approve: ['discord-alice'], reject: ['discord-bob'] } }); assert.equal(r.status, 200, JSON.stringify(r.j));
  const live = await read('main', 'world/manifest.json'); assert.equal(live.plots['1,2'].title, 'Alice Show'); assert.equal(live.plots['-2,1'], undefined); assert.equal(live.users['discord-alice'].name, 'Alice A.'); assert.equal(live.plots['3,3'].title, 'Owned');
  assert.ok(await read('main', 'world/plots/1_2.json')); assert.equal((await call('GET', `/api/file?ref=main&path=${imgPath}`)).status, 200);
  assert.equal(await read('staging', 'world/plots/-2_1.json'), null, 'rejected plot removed from staging'); const sm = await read('staging', 'world/manifest.json'); assert.equal(sm.plots['-2,1'], undefined); assert.ok(sm.plots['1,2']);
  const p = await call('GET', '/api/admin/pending', { token: admin }); assert.equal(p.j.users.length, 0, JSON.stringify(p.j.users)); assert.deepEqual(await read('staging', 'world/changelog.json'), []);
  const mainHead = store.refs.get('main'); const stHead = store.refs.get('staging'); assert.ok(store.commits.get(stHead).parents.includes(mainHead), 'staging merges main');
});
await t('edit after publish shows up as a modification; deleting is pending until approved', async () => {
  await call('POST', '/api/save', { token: alice, body: { key: '1,2', plot: plot('Alice Show v2', { items: [] }) } });
  let p = await call('GET', '/api/admin/pending', { token: admin }); assert.deepEqual(p.j.users[0].files.map(f => f.change), ['modified']);
  await call('POST', '/api/delete-plot', { token: alice, body: { key: '1,2' } }); p = await call('GET', '/api/admin/pending', { token: admin }); assert.equal(p.j.users[0].files.find(f => f.path === 'world/plots/1_2.json').change, 'removed');
  assert.ok((await read('main', 'world/manifest.json')).plots['1,2'], 'still live until approved'); assert.equal((await read('staging', 'world/manifest.json')).plots['1,2'], undefined);
  const r = await call('POST', '/api/admin/publish', { token: admin, body: { approve: ['discord-alice'] } }); assert.equal(r.status, 200); assert.equal((await read('main', 'world/manifest.json')).plots['1,2'], undefined); assert.equal(await read('main', 'world/plots/1_2.json'), null);
});
await t('rejecting a deletion restores the live exhibition on staging', async () => {
  await call('POST', '/api/save', { token: alice, body: { key: '2,2', plot: plot('Keep me') } }); await call('POST', '/api/admin/publish', { token: admin, body: { approve: ['discord-alice'] } });
  await call('POST', '/api/delete-plot', { token: alice, body: { key: '2,2' } }); assert.equal((await read('staging', 'world/manifest.json')).plots['2,2'], undefined);
  await call('POST', '/api/admin/publish', { token: admin, body: { reject: ['discord-alice'] } });
  assert.ok(await read('staging', 'world/plots/2_2.json')); assert.equal((await read('staging', 'world/manifest.json')).plots['2,2'].title, 'Keep me');
});
await t('ban blocks writes', async () => {
  assert.equal((await call('POST', '/api/admin/ban', { token: admin, body: { uid: 'discord-bob', banned: true } })).status, 200);
  const r = await call('POST', '/api/save', { token: bob, body: { key: '-2,1', plot: plot('Again') } }); assert.equal(r.status, 403); assert.match(r.j.error, /suspended/);
  assert.equal((await call('GET', '/api/me', { token: bob })).j.banned, true);
  await call('POST', '/api/admin/ban', { token: admin, body: { uid: 'discord-bob', banned: false } }); assert.equal((await call('POST', '/api/save', { token: bob, body: { key: '-2,1', plot: plot('Again') } })).status, 200);
});
await t('concurrent saves are serialised (optimistic retry)', async () => {
  const c = await token('discord-carol', 'Carol'), d = await token('discord-dave', 'Dave');
  const rs = await Promise.all([call('POST', '/api/save', { token: c, body: { key: '7,7', plot: plot('C') } }), call('POST', '/api/save', { token: d, body: { key: '8,8', plot: plot('D') } })]);
  assert.deepEqual(rs.map(r => r.status), [200, 200]); const m = await read('staging', 'world/manifest.json'); assert.ok(m.plots['7,7'] && m.plots['8,8'], 'both survive in the manifest');
});
console.log(`\n${pass} passed · ${store.calls} fake GitHub calls`);
