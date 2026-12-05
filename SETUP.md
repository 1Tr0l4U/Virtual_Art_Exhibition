# Setup

The museum works in two modes:

| Mode | What you need | What visitors can do |
|---|---|---|
| **Demo** (default) | GitHub Pages only | walk around; build, upload and try moderation — all stored only in *their own* browser |
| **Shared** | + the publishing server in `worker/` (free Cloudflare Worker) | sign in with Discord or Google, build, submit → you review → publish to everyone |

## 1. Host the museum on GitHub Pages

1. Repository **Settings → Pages → Build and deployment**: *Deploy from a branch*, branch **`main`**, folder **`/ (root)`**.
2. After a minute it is live at `https://<user>.github.io/<repo>/` — e.g. `https://1tr0l4u.github.io/Virtual_Art_Exhibition/`.

That's the demo mode. Everything below is only needed for the shared mode.

## 2. GitHub token for the publishing server

The worker commits to this repository on artists' behalf (to `staging`) and, when you publish, to `main`.

1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. *Repository access*: **Only select repositories** → this repository.
3. *Permissions → Repository permissions*: **Contents: Read and write** (nothing else).
4. Copy the token (you'll paste it in step 5).

> Don't protect `main` with "require a pull request" — the worker publishes by moving `main` directly.
> The `staging` branch is created automatically on the first save.

## 3. Discord sign-in

1. <https://discord.com/developers/applications> → **New Application** (name it e.g. *Latent Halls*).
2. **OAuth2** → copy the **Client ID** and **Client Secret** (reset it if needed).
3. **OAuth2 → Redirects → Add**: `https://latent-halls.<your-subdomain>.workers.dev/api/auth/callback/discord`
   (you get the exact worker URL in step 5; you can come back and add it then).

Only the `identify` scope is used (name + avatar, no e-mail).

## 4. Google sign-in

1. <https://console.cloud.google.com/> → create a project → **APIs & Services → OAuth consent screen**:
   *External*, app name, support e-mail; scopes: `openid`, `profile` only; publish the app (no verification is needed for these scopes).
2. **Credentials → Create credentials → OAuth client ID** → *Web application*.
3. **Authorized redirect URIs**: `https://latent-halls.<your-subdomain>.workers.dev/api/auth/callback/google`.
4. Copy the **Client ID** and **Client Secret**.

You can enable just one of the two providers — the sign-in button for a provider without credentials is hidden.

## 5. Deploy the worker (Cloudflare, free plan)

```bash
cd worker
npx wrangler login
```
Edit `worker/wrangler.toml`:

- `GITHUB_REPO` — `owner/name` of this repository
- `ALLOWED_ORIGINS` — where the museum runs, e.g. `https://1tr0l4u.github.io` (comma-separated; add `http://localhost:8765` for local testing)
- `ADMINS` — leave empty for now (step 7)

Then add the secrets and deploy:
```bash
npx wrangler secret put GITHUB_TOKEN          # from step 2
npx wrangler secret put SESSION_SECRET        # any long random string, e.g. output of: openssl rand -hex 32
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler deploy
```
`wrangler deploy` prints the worker URL, e.g. `https://latent-halls.yourname.workers.dev` — make sure the
redirect URLs from steps 3 and 4 use it. Opening that URL should show `{"name":"Latent Halls publishing server","ok":true}`.

## 6. Point the museum at the worker

In `index.html`, near the top of the script, set:
```js
const CONFIG = {
  API_URL: 'https://latent-halls.yourname.workers.dev',
```
Commit and push to `main`. (To test first without editing, open the site with `?api=https://latent-halls.yourname.workers.dev`.)

## 7. Make yourself admin

1. Open the museum, **Sign in**, click your avatar → the account panel shows **Account ID** (e.g. `discord-123456789012345678`).
2. Put it in `ADMINS` in `wrangler.toml` (comma-separated for several moderators) and run `npx wrangler deploy` again.
3. Reload — the 🛡 **Review** button appears.

## Daily use

- Artists build and **Submit for review** → their changes land on `staging`, visible to them (and you) only.
- You press 🛡: the change log lists every artist with pending changes; click entries to fly there, walk around,
  then approve / reject per artist and **Publish**. GitHub Pages updates the public site about a minute later.
- **Suspend** stops an account from saving or uploading (their pending changes can still be rejected).

## Limits & notes

- Uploads: images are resized in the browser (max 2048 px, WebP); videos, models and music up to `MAX_UPLOAD_MB` (default 20 MB).
  Keep the repository well under GitHub's recommended size (~1 GB) — for a bigger museum, move `assets/` to object storage.
- Each artist can own `MAX_PLOTS_PER_USER` exhibitions (default 2).
- If the repository is public, pending (unreviewed) uploads are visible on the `staging` branch on github.com — they are not
  shown in the museum to anyone but their author and the admins.
- The worker uses the GitHub API (5 000 requests/hour per token) with caching; fine for a demo-sized community.
- Sessions are signed tokens valid 30 days; rotate `SESSION_SECRET` to sign everybody out.

## Try the shared mode locally (no accounts needed)

```bash
npx http-server -p 8765 -c-1 &        # serve the repository folder
node worker/test/dev-server.mjs       # worker + in-memory fake GitHub, fake sign-in (you are admin)
```
Open <http://localhost:8765/index.html?api=http://localhost:8787>, sign in, build, submit, review, publish.
Nothing is written to disk. Automated tests: `node worker/test/mock-test.mjs`.

## Regenerating the demo world

`tools/generate_demo_assets.py` (Python + NumPy + Pillow + ffmpeg) paints the demo artworks, videos, models and music;
`tools/seed_world.mjs` (Node + Playwright) lays out the six demo exhibitions using the app's own layout and auto-hang code.
