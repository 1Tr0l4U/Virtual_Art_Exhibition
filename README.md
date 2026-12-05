# Latent Halls — an endless, walkable museum of generative-AI art

**One `index.html`** (three.js, no build step) that turns this repository into a 3D city of
exhibitions. Every artist gets a plot on an endless grid, builds galleries on it, hangs their
AI images, videos and 3D pieces, picks the music — and every exhibition is connected to every
other one by streets, so you can wander from show to show forever.

> Live site (after you enable GitHub Pages): `https://1tr0l4u.github.io/Virtual_Art_Exhibition/`
> Works without any server in **local demo mode**: you can build, upload and even try the
> moderation tools — everything is stored in your own browser. Add the small publishing
> server (`worker/`, free Cloudflare Worker) to let people sign in with Discord or Google and
> publish to the shared museum after your review. See **[SETUP.md](SETUP.md)**.

## Visiting

| | Desktop | Phone / tablet |
|---|---|---|
| Walk | `W A S D` / arrows, `Shift` to run | left thumb-stick |
| Look | move the mouse — the view follows it (`Esc` frees the cursor, click the view to look again; *Settings → Mouse look* switches to click-and-drag) | drag on the right half |
| View an artwork | click it | tap it |
| Map | `M` — search artists / exhibitions, click to teleport | 🗺 button |
| Guided tour of the room you're in | `T` | 🎞 button |
| Fly over the city | `F` (`Space`/`E` up, `Q`/`C` down) | — |
| Settings (quality, sky, music…) | `H` | ⚙ button |

**If the screen goes dark for a moment** ("Graphics are restarting…"), the browser had to reset the
graphics card, usually because it ran out of memory. The museum recovers by itself and lowers the
quality one step each time (High → Medium → Low → no glow); *Settings → Graphics* shows the
resolution, anti-aliasing and graphics card in use.

**Close-up viewer.** Clicking any piece opens it flat and full-screen (zoom, pan, arrows to step
through the room) *or* as a slowly rotating 3D object together with the frame / stand / device it
is mounted on. Videos on TVs, CRTs, retro computers, arcade cabinets, phones… open in a zoomed
device view and play like on YouTube. Every artwork, exhibition and spot has a shareable link
(`#a=…`, `#e=…`, `#p=…`).

## Building an exhibition (artists)

1. **Sign in** (Discord / Google — or "Create an artist profile" in demo mode).
2. Press **B** (🛠): build here, take the nearest free plot, or pick one on the map.
3. **Layout** — start from one of 10 ready-made layouts (studio, long gallery, grand salon,
   twin rooms, L-wing, enfilade, rotunda cross, courtyard ring, labyrinth, museum wing) or
   *sketch your own*: rectangle, free-hand lasso and brush tools on a 56 × 56 m plot, several rooms,
   doors (auto-doors makes everything reachable), per-room walls, floors, ceilings, height and lighting mood.
4. **Library** — upload images (auto-resized to WebP), videos (MP4/WebM, poster frame is
   generated), GLB models and music; or paste YouTube / Vimeo / Spotify links. Your library is
   tied to your account, so it is there next time you come back.
5. **Place** — 65 ways to show work:
   - *Wall frames (18):* gilded baroque, modern black + mat, oak, gallery white, stretched canvas,
     float frame, polaroid, round tondo, victorian oval, cathedral arch, hex panel, triptych,
     3×3 grid mosaic, hanging scroll, shadow box, pinned print, leaning floor frame, wall mural
   - *Light & glass (5):* acrylic face-mount, lightbox, neon outline, stained-glass window, light projection
   - *Hanging & threads (5):* poster on wires, clothesline photos (fairy lights!), fabric banner, hanging cube, suspended glass
   - *Easels & stands (10):* painter's easel, studio easel + palette, lectern, double-sided totem,
     A-frame sign, billboard, hologram projector, photo-cube pedestal, dream portal, floor inlay
   - *Screens & devices (13):* retro CRT, 60s console TV, flat screen, TV on stand, retro computer,
     laptop, arcade cabinet, cinema screen with curtains, projector, 3×3 video wall, giant smartphone,
     video hologram, neon screen
   - *3D & sculpture (6):* plinth, glass vitrine, turntable stage, classical column, levitation field, abstract sculpture
   - *Architecture & decor (8):* pillars, columns, benches, plants, trees, rope barriers, rugs, wall text  
   Snap to walls, drag to move, mouse-wheel to resize, `R` rotate, `G` move, `Ctrl+D` duplicate,
   `Del` delete, `Ctrl+Z / Y` undo / redo. Auto-hang spreads a whole selection along the walls.
6. **Music** — per exhibition *and* per room: your own uploaded tracks (one looping track,
   a playlist in order or shuffled) or a public Spotify playlist; rooms can inherit the
   exhibition's music, have their own, or be silent. So: a playlist in one room, a single loop in
   another, silence in the next — all possible.
7. **Submit for review.** Drafts are kept automatically. Submitted changes are *pending*: you
   see them in the world (marked "pending review"), everyone else still sees the published version.

You can only ever change your own exhibitions, profile and uploads — the server checks every write.

## Moderating (admins)

Press the 🛡 button (or open **Review**) to load *everything that is pending*:

- a change log grouped per artist: new / changed / removed artworks, rooms, music, uploads, profile edits;
- click any line and you are **flown to that exact spot** in the museum — the piece is outlined
  (green = new, yellow = changed, red ghost = removed), `N` jumps to the next change;
- walk around their rooms freely to check for inappropriate content;
- approve or reject per artist, then **Publish** — approved changes are copied to `main`
  (GitHub Pages redeploys in ~1 minute), rejected ones are discarded. Abusive accounts can be suspended.

## How it is stored

Everything lives in this repository as plain files:

```
index.html                 the whole app
world/manifest.json        index of all exhibitions (map, minimap, lobby portals)
world/plots/<x>_<z>.json   one exhibition: layout, items, music
world/users/<uid>.json     artist profile + asset library
assets/<uid>/<id>.<ext>    uploaded images, videos, models, music
```

`main` is the live museum. Artists' saves go to the `staging` branch through the worker;
publishing copies approved files to `main`.

## Repository layout

| Path | What |
|---|---|
| `index.html` | the app (three.js r187 from jsDelivr) |
| `world/`, `assets/` | the museum's content (demo artists `demo-*`) |
| `worker/` | Cloudflare Worker: sign-in, uploads, saves to `staging`, review & publish; `worker/test/` has a GitHub mock, end-to-end tests and a local dev server |
| `tools/` | scripts that generated the demo art (`generate_demo_assets.py`) and the demo world (`seed_world.mjs`) |

## Local development

```bash
npx http-server -p 8765 -c-1            # any static server in the repo folder
```
Open `http://localhost:8765/index.html` (demo mode). To try the real sign-in / review / publish
flow locally without GitHub or Cloudflare:
```bash
node worker/test/dev-server.mjs          # fake GitHub in memory, fake sign-in (you are admin)
```
then open `http://localhost:8765/index.html?api=http://localhost:8787`.

Worker tests: `node worker/test/mock-test.mjs`.

The demo art is procedurally generated (domain-warped noise, reaction–diffusion, flow fields,
fractals…) by `tools/generate_demo_assets.py` — no third-party images are included.
