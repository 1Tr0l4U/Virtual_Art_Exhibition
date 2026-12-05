// In-memory fake of the parts of the GitHub Git Data API the worker uses (blobs, trees, commits, refs).
// installFakeGitHub(seed) patches globalThis.fetch so requests to https://api.github.test/repos/me/museum/… are served from memory.
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

export function installFakeGitHub(seed = new Map(), { repo = 'me/museum', host = 'api.github.test' } = {}) {
  const store = { blobs: new Map(), trees: new Map(), commits: new Map(), refs: new Map(), calls: 0 };
  const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
  const putBlob = (bytes) => { const b = Buffer.from(bytes); const h = sha(Buffer.concat([Buffer.from('blob ' + b.length + '\0'), b])); store.blobs.set(h, b); return h; };
  const putTree = (map) => { const h = sha('tree' + JSON.stringify([...map].sort())); store.trees.set(h, new Map(map)); return h; };
  const putCommit = (tree, parents, message) => { const h = sha('commit' + tree + parents.join() + message + Math.random()); store.commits.set(h, { tree, parents, message }); return h; };
  { const files = new Map(); for (const [p, bytes] of seed) files.set(p, putBlob(bytes)); store.refs.set('main', putCommit(putTree(files), [], 'initial')); }
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url); const method = (init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    if (url.hostname !== host) return realFetch(input, init);
    store.calls++; const p = url.pathname.replace(`/repos/${repo}`, ''); const body = init.body ? JSON.parse(init.body) : null; let m;
    const ok = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
    if ((m = p.match(/^\/git\/ref\/heads\/(.+)$/))) return store.refs.has(m[1]) ? ok({ object: { sha: store.refs.get(m[1]) } }) : ok({ message: 'Not Found' }, 404);
    if (p === '/git/refs' && method === 'POST') { const b = body.ref.replace('refs/heads/', ''); if (store.refs.has(b)) return ok({ message: 'Reference already exists' }, 422); store.refs.set(b, body.sha); return ok({}); }
    if ((m = p.match(/^\/git\/refs\/heads\/(.+)$/)) && method === 'PATCH') {
      const cur = store.refs.get(m[1]); let ff = false; const seen = new Set(); const st = [body.sha];
      while (st.length) { const x = st.pop(); if (x === cur) { ff = true; break; } if (seen.has(x)) continue; seen.add(x); st.push(...(store.commits.get(x)?.parents || [])); }
      if (!ff && !body.force) return ok({ message: 'Update is not a fast forward' }, 422); store.refs.set(m[1], body.sha); return ok({});
    }
    if ((m = p.match(/^\/git\/commits\/(\w+)$/))) { const c = store.commits.get(m[1]); return c ? ok({ sha: m[1], tree: { sha: c.tree }, parents: c.parents.map(s => ({ sha: s })) }) : ok({}, 404); }
    if (p === '/git/commits' && method === 'POST') return ok({ sha: putCommit(body.tree, body.parents, body.message) }, 201);
    if ((m = p.match(/^\/git\/trees\/(\w+)$/))) { const t = store.trees.get(m[1]); if (!t) return ok({}, 404); return ok({ sha: m[1], truncated: false, tree: [...t].map(([path, s]) => ({ path, type: 'blob', mode: '100644', sha: s, size: store.blobs.get(s).length })) }); }
    if (p === '/git/trees' && method === 'POST') { const t = new Map(store.trees.get(body.base_tree)); for (const e of body.tree) { if (e.sha === null) { assert.ok(t.has(e.path), 'deleting a path that does not exist: ' + e.path); t.delete(e.path); } else if (e.content != null) t.set(e.path, putBlob(e.content)); else { assert.ok(store.blobs.has(e.sha), 'unknown blob'); t.set(e.path, e.sha); } } return ok({ sha: putTree(t) }, 201); }
    if (p === '/git/blobs' && method === 'POST') return ok({ sha: putBlob(Buffer.from(body.content, 'base64')) }, 201);
    if ((m = p.match(/^\/git\/blobs\/(\w+)$/))) { const b = store.blobs.get(m[1]); return b ? new Response(b) : ok({}, 404); }
    return ok({ message: 'unhandled ' + method + ' ' + p }, 500);
  };
  const files = (branch) => { const c = store.commits.get(store.refs.get(branch)); return c ? store.trees.get(c.tree) : new Map(); };
  const read = (branch, path) => { const s = files(branch).get(path); return s ? store.blobs.get(s) : null; };
  return { store, files, read, readJSON: (b, p) => { const x = read(b, p); return x ? JSON.parse(x.toString()) : null; }, restore: () => { globalThis.fetch = realFetch; } };
}
