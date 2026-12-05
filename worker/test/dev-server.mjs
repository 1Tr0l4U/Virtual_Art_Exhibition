// Run the publishing server locally against an in-memory copy of this repository (no GitHub, no Cloudflare needed):
//   node worker/test/dev-server.mjs            → http://localhost:8787
// then open the museum with  index.html?api=http://localhost:8787  (serve the repo folder with any static server).
// "Sign in" is faked: you are signed in instantly as "Dev Artist" (an admin). Add &as=Someone to the login URL to be someone else.
// Nothing is written to disk — restart to reset.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakeGitHub } from './fake-github.mjs';
import worker, { _test } from '../worker.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function walk(dir, out = new Map()) { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) { const rel = dir + '/' + e.name; if (e.isDirectory()) walk(rel, out); else out.set(rel, fs.readFileSync(path.join(ROOT, rel))); } return out; }

export async function startDevServer({ port = 8787, admins = 'discord-dev', origins = '*' } = {}) {
  const seed = new Map([...walk('world'), ...walk('assets')]); seed.set('index.html', fs.readFileSync(path.join(ROOT, 'index.html')));
  const gh = installFakeGitHub(seed);
  const env = { GITHUB_TOKEN: 'fake', GITHUB_REPO: 'me/museum', GITHUB_API: 'https://api.github.test', SESSION_SECRET: 'dev-secret-dev-secret-dev-secret', ADMINS: admins, ALLOWED_ORIGINS: origins, DISCORD_CLIENT_ID: 'dev', DISCORD_CLIENT_SECRET: 'dev', MAX_PLOTS_PER_USER: '2', MAX_UPLOAD_MB: '20' };
  const token = (uid, name) => _test.sign(env, { uid, name, avatar: null, provider: 'discord', exp: Date.now() + 7 * 24 * 3600e3 });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://localhost:${port}`);
      if (url.pathname === '/api/auth/login') { // fake OAuth: straight back to the app, signed in
        const as = (url.searchParams.get('as') || 'Dev Artist').slice(0, 40); const uid = as === 'Dev Artist' ? 'discord-dev' : 'discord-' + as.toLowerCase().replace(/[^a-z0-9]/g, '');
        res.writeHead(302, { Location: url.searchParams.get('return') + '#lh_token=' + encodeURIComponent(await token(uid, as)) + '&lh_nonce=' + encodeURIComponent(url.searchParams.get('nonce') || '') }); return res.end();
      }
      const chunks = []; for await (const c of req) chunks.push(c); const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body, duplex: 'half' }), env);
      const headers = Object.fromEntries(r.headers); res.writeHead(r.status, headers); res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { console.error(e); res.writeHead(500); res.end(String(e)); }
  });
  await new Promise(r => server.listen(port, r));
  return { server, gh, env, token, close: () => new Promise(r => { server.close(r); gh.restore(); }) };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const s = await startDevServer(); console.log('Latent Halls dev publishing server on http://localhost:8787 (fake GitHub, fake sign-in, you are admin)');
  console.log('Open: http://localhost:8765/index.html?api=http://localhost:8787   (e.g. `npx http-server -p 8765` in the repo folder)');
}
