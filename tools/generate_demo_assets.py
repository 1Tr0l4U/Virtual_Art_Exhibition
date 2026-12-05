#!/usr/bin/env python3
"""Generates the demo artworks for Latent Halls (procedural 'generative art' stand-ins for AI images),
short looping videos, ambient music and two small GLB sculptures.

Usage:  python3 tools/generate_demo_assets.py      (writes into assets/demo-*/)
Needs:  numpy, Pillow, ffmpeg (for video/audio)
"""
import json, math, os, struct, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RNG = np.random.default_rng(7)

# ----------------------------------------------------------------------------- helpers
def palette(t, a, b, c, d):
    t = np.asarray(t)[..., None]
    return np.clip(np.array(a) + np.array(b) * np.cos(2 * np.pi * (np.array(c) * t + np.array(d))), 0, 1)

PALS = {
    'dusk':   ([0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [1.0, 1.0, 1.0], [0.00, 0.10, 0.20]),
    'ocean':  ([0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [1.0, 1.0, 0.5], [0.80, 0.90, 0.30]),
    'ember':  ([0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [1.0, 0.7, 0.4], [0.00, 0.15, 0.20]),
    'mint':   ([0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [2.0, 1.0, 0.0], [0.50, 0.20, 0.25]),
    'candy':  ([0.8, 0.5, 0.4], [0.2, 0.4, 0.2], [2.0, 1.0, 1.0], [0.00, 0.25, 0.25]),
    'violet': ([0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [1.0, 1.0, 1.0], [0.30, 0.20, 0.20]),
    'gold':   ([0.6, 0.5, 0.35], [0.4, 0.35, 0.3], [1.0, 1.0, 1.0], [0.0, 0.05, 0.12]),
}

def value_noise(h, w, cells, rng, octaves=5, persistence=0.5):
    out = np.zeros((h, w), np.float32); amp = 1.0; tot = 0.0
    for o in range(octaves):
        n = max(2, int(cells * (2 ** o)))
        small = rng.random((n + 1, n + 1)).astype(np.float32)
        img = Image.fromarray((small * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
        out += amp * (np.asarray(img, np.float32) / 255.0); tot += amp; amp *= persistence
    return out / tot

def bilinear(field, x, y):
    h, w = field.shape
    x = np.mod(x, w - 1); y = np.mod(y, h - 1)
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int)
    fx = x - x0; fy = y - y0
    x1 = np.minimum(x0 + 1, w - 1); y1 = np.minimum(y0 + 1, h - 1)
    return (field[y0, x0] * (1 - fx) * (1 - fy) + field[y0, x1] * fx * (1 - fy) +
            field[y1, x0] * (1 - fx) * fy + field[y1, x1] * fx * fy)

def save(img, path, q=86):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if isinstance(img, np.ndarray):
        img = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8))
    img.save(path, 'WEBP', quality=q, method=5)
    return img.size

def grain(arr, amount, rng):
    return np.clip(arr + (rng.random(arr.shape[:2])[..., None] - 0.5) * amount, 0, 1)

# ----------------------------------------------------------------------------- styles
def domain_warp(w, h, seed, pal, scale=3, warp=2.2):
    rng = np.random.default_rng(seed)
    n1 = value_noise(h, w, scale, rng, 6); n2 = value_noise(h, w, scale, rng, 6); n3 = value_noise(h, w, scale * 1.5, rng, 6)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    qx = xx + (n1 - 0.5) * warp * w * 0.25; qy = yy + (n2 - 0.5) * warp * h * 0.25
    v = bilinear(n3, qx, qy)
    v2 = bilinear(n1, qx * 0.7 + 50, qy * 0.7 + 90)
    t = v * 1.6 + v2 * 0.6
    col = palette(t, *PALS[pal])
    shade = 0.75 + 0.5 * (v2 - 0.5)
    col = col * shade[..., None]
    return grain(col, 0.04, rng)

def julia(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    angle = rng.uniform(0, 2 * np.pi); r = 0.7885
    c = complex(r * np.cos(angle), r * np.sin(angle))
    zoom = 1.6
    x = np.linspace(-zoom * w / h, zoom * w / h, w); y = np.linspace(-zoom, zoom, h)
    Z = x[None, :] + 1j * y[:, None]
    it = np.zeros(Z.shape, np.float32); mask = np.ones(Z.shape, bool)
    for i in range(160):
        Z[mask] = Z[mask] ** 2 + c
        esc = mask & (np.abs(Z) > 4)
        it[esc] = i + 1 - np.log2(np.log(np.abs(Z[esc]) + 1e-9) + 1e-9)
        mask &= ~esc
    t = np.sqrt(it / 160.0)
    col = palette(t * 2.2 + 0.1, *PALS[pal])
    col[mask] = [0.02, 0.02, 0.04]
    return grain(col, 0.03, rng)

def flow_field(w, h, seed, pal, bg=(0.95, 0.93, 0.88), n=2600, steps=90):
    rng = np.random.default_rng(seed)
    ang = value_noise(h, w, 2.5, rng, 4) * np.pi * 4
    img = Image.new('RGB', (w, h), tuple(int(c * 255) for c in bg))
    d = ImageDraw.Draw(img, 'RGBA')
    for k in range(n):
        x, y = rng.uniform(0, w), rng.uniform(0, h)
        t = rng.random()
        col = palette(np.array([t * 0.8 + 0.1]), *PALS[pal])[0]
        rgba = tuple(int(c * 255) for c in col) + (int(rng.uniform(70, 170)),)
        pts = [(x, y)]
        for s in range(steps):
            a = ang[int(y) % h, int(x) % w]
            x += np.cos(a) * 3.0; y += np.sin(a) * 3.0
            if x < 0 or y < 0 or x >= w or y >= h: break
            pts.append((x, y))
        if len(pts) > 2: d.line(pts, fill=rgba, width=int(rng.choice([1, 1, 2, 3])))
    return np.asarray(img, np.float32) / 255

def synthwave(w, h, seed):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); hz = h * 0.62
    sky_t = np.clip(yy / hz, 0, 1)[..., None]
    top = np.array([0.08, 0.02, 0.18]); mid = np.array([0.55, 0.12, 0.45]); bot = np.array([1.0, 0.55, 0.35])
    sky = np.where(sky_t < 0.6, top + (mid - top) * (sky_t / 0.6), mid + (bot - mid) * ((sky_t - 0.6) / 0.4))
    img = sky.copy()
    stars = rng.random((h, w)) > 0.9985
    img[stars & (yy < hz * 0.7)] = [1, 1, 1]
    cx, cy, R = w * 0.5, hz * 0.78, h * 0.2
    dsun = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
    sun = (dsun < R) & (yy < hz)
    stripe = ((yy - (cy - R)) / (2 * R))
    gaps = (np.sin(stripe * 60) > 0.55) & (stripe > 0.45)
    suncol = np.array([1.0, 0.85, 0.3]) * (1 - stripe[..., None]) + np.array([1.0, 0.25, 0.5]) * stripe[..., None]
    img = np.where((sun & ~gaps)[..., None], suncol, img)
    glow = np.exp(-np.maximum(dsun - R, 0) / (h * 0.12))[..., None] * 0.35
    img = img + glow * np.array([1.0, 0.4, 0.6]) * (yy < hz)[..., None]
    # mountains
    for layer, (col, amp, base) in enumerate([((0.25, 0.05, 0.35), 0.16, 0.0), ((0.12, 0.02, 0.22), 0.1, 0.03)]):
        ridge = value_noise(1, w, 3 + layer * 2, rng, 4)[0]
        top_y = hz - (ridge * amp + base + 0.02) * h
        m = (yy > top_y[None, :]) & (yy < hz)
        img[m] = col
    # grid floor
    gy = yy - hz; fl = gy > 0
    depth = np.where(fl, (h * 0.35) / np.maximum(gy, 1), 0)
    gx = (xx - w / 2) * depth / (h * 0.35) * 8
    lines = (np.abs(np.mod(gx, 1.0) - 0.5) > 0.47) | (np.abs(np.mod(depth * 3, 1.0) - 0.5) > 0.44)
    floor = np.array([0.05, 0.0, 0.1]) + np.array([0.9, 0.2, 0.9]) * (lines * np.clip(1.4 - depth * 0.15, 0, 1))[..., None]
    img = np.where(fl[..., None], floor, img)
    return grain(np.clip(img, 0, 1), 0.03, rng)

def bauhaus(w, h, seed):
    rng = np.random.default_rng(seed)
    bg = [(0.94, 0.91, 0.84), (0.12, 0.12, 0.14), (0.86, 0.82, 0.74)][seed % 3]
    cols = [(0.86, 0.2, 0.15), (0.12, 0.3, 0.65), (0.95, 0.75, 0.15), (0.1, 0.1, 0.1), (0.9, 0.9, 0.88), (0.3, 0.55, 0.45)]
    img = Image.new('RGB', (w, h), tuple(int(c * 255) for c in bg)); d = ImageDraw.Draw(img)
    for i in range(int(rng.integers(9, 16))):
        c = tuple(int(v * 255) for v in cols[int(rng.integers(0, len(cols)))])
        k = rng.integers(0, 4); x, y = rng.uniform(0, w), rng.uniform(0, h); s = rng.uniform(0.08, 0.38) * min(w, h)
        if k == 0: d.ellipse([x - s, y - s, x + s, y + s], fill=c)
        elif k == 1: d.rectangle([x - s, y - s * rng.uniform(0.2, 1), x + s * rng.uniform(0.2, 1.4), y + s], fill=c)
        elif k == 2: d.pieslice([x - s, y - s, x + s, y + s], int(rng.integers(0, 4)) * 90, int(rng.integers(0, 4)) * 90 + 180, fill=c)
        else: d.line([(x, y), (x + rng.uniform(-1, 1) * w, y + rng.uniform(-1, 1) * h)], fill=c, width=int(rng.uniform(6, 26)))
    arr = np.asarray(img, np.float32) / 255
    paper = value_noise(h, w, 40, rng, 3)
    return np.clip(arr * (0.92 + 0.1 * paper[..., None]), 0, 1)

def nebula(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    n = value_noise(h, w, 3, rng, 7); m = value_noise(h, w, 2, rng, 6)
    dens = np.clip((n - 0.35) * 2.2, 0, 1) ** 1.6
    col = palette(m * 1.3 + 0.2, *PALS[pal]) * dens[..., None] * 1.3
    stars = rng.random((h, w)); s = (stars > 0.998).astype(np.float32)
    s_img = Image.fromarray((s * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1))
    s2 = np.asarray(s_img, np.float32) / 255 * 3
    col = col + np.clip(s2, 0, 1)[..., None] + (stars > 0.9993)[..., None] * 0.9
    return grain(np.clip(col, 0, 1), 0.02, rng)

def misty_mountains(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    hues = {'ocean': ((0.80, 0.88, 0.95), (0.10, 0.16, 0.28)), 'ember': ((0.98, 0.84, 0.70), (0.28, 0.10, 0.10)),
            'violet': ((0.90, 0.84, 0.96), (0.18, 0.10, 0.30))}[pal]
    fog = np.array(hues[0]); dark = np.array(hues[1])
    t = (yy / h)[..., None]
    img = fog * (0.92 + 0.08 * t) + np.array([0.05, 0.03, 0.0]) * (1 - t)
    sun_d = np.sqrt((xx - w * 0.68) ** 2 + (yy - h * 0.24) ** 2)
    img = img + (np.exp(-sun_d / (h * 0.035)) * 0.6 + np.exp(-sun_d / (h * 0.2)) * 0.15)[..., None]
    layers = 7
    for i in range(layers):
        ridge = value_noise(1, w, 1.5 + i * 1.2, rng, 6)[0]
        top = h * (0.28 + i * 0.085) - ridge * h * (0.22 - i * 0.015)
        k = (i + 1) / layers
        col = fog * (1 - k) + dark * k
        mist = np.clip((yy - top[None, :]) / (h * 0.18), 0, 1)[..., None]
        layer_col = col * (0.55 + 0.45 * (1 - mist)) * 0.55 + col * 0.45 + fog * 0.25 * mist * (1 - k)
        img = np.where((yy > top[None, :])[..., None], layer_col, img)
    birds = rng.random(6)
    return grain(np.clip(img, 0, 1), 0.03, rng)

def stained_voronoi(w, h, seed, pal, n=90):
    rng = np.random.default_rng(seed)
    pts = rng.random((n, 2)) * [w, h]
    sw, sh = w // 2, h // 2
    yy, xx = np.mgrid[0:sh, 0:sw].astype(np.float32) * 2
    d1 = np.full((sh, sw), 1e9, np.float32); d2 = np.full((sh, sw), 1e9, np.float32); idx = np.zeros((sh, sw), int)
    for i, (px, py) in enumerate(pts):
        d = (xx - px) ** 2 + (yy - py) ** 2
        closer = d < d1
        d2 = np.where(closer, d1, np.minimum(d2, d)); idx = np.where(closer, i, idx); d1 = np.where(closer, d, d1)
    edge = np.sqrt(d2) - np.sqrt(d1)
    ts = rng.random(n)
    col = palette(ts[idx], *PALS[pal])
    lead = np.clip(edge / 5.0, 0, 1)[..., None]
    shade = 0.75 + 0.25 * np.clip(edge / 40, 0, 1)[..., None]
    img = col * shade * lead + np.array([0.05, 0.05, 0.06]) * (1 - lead)
    big = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    return np.asarray(big, np.float32) / 255

def topo(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    n = value_noise(h, w, 2.5, rng, 6)
    lv = n * 28
    frac = np.abs(np.mod(lv, 1.0) - 0.5)
    lines = np.clip((0.5 - frac) * 14 - 5.2, 0, 1)
    base = palette(n * 0.9 + 0.2, *PALS[pal]) * 0.35 + 0.6
    img = base * (1 - lines[..., None] * 0.85)
    return grain(np.clip(img, 0, 1), 0.03, rng)

def truchet(w, h, seed, pal, cell=60):
    rng = np.random.default_rng(seed)
    bgc = palette(np.array([rng.random()]), *PALS[pal])[0] * 0.25
    img = Image.new('RGB', (w, h), tuple(int(c * 255) for c in bgc)); d = ImageDraw.Draw(img)
    for gy in range(0, h + cell, cell):
        for gx in range(0, w + cell, cell):
            c = palette(np.array([(gx / w + gy / h) * 0.5 + rng.random() * 0.1]), *PALS[pal])[0]
            fill = tuple(int(v * 255) for v in c); wd = cell // 6
            if rng.random() < 0.5:
                d.arc([gx - cell / 2, gy - cell / 2, gx + cell / 2, gy + cell / 2], 0, 90, fill=fill, width=wd)
                d.arc([gx + cell / 2, gy + cell / 2, gx + cell * 1.5, gy + cell * 1.5], 180, 270, fill=fill, width=wd)
            else:
                d.arc([gx + cell / 2, gy - cell / 2, gx + cell * 1.5, gy + cell / 2], 90, 180, fill=fill, width=wd)
                d.arc([gx - cell / 2, gy + cell / 2, gx + cell / 2, gy + cell * 1.5], 270, 360, fill=fill, width=wd)
    return np.asarray(img, np.float32) / 255

def reaction_diffusion(w, h, seed, pal, steps=7000):
    rng = np.random.default_rng(seed)
    n = 220
    U = np.ones((n, n), np.float32); V = np.zeros((n, n), np.float32)
    for _ in range(60):
        cx, cy = rng.integers(20, n - 20, 2); r = int(rng.integers(3, 8))
        U[cy - r:cy + r, cx - r:cx + r] = 0.5; V[cy - r:cy + r, cx - r:cx + r] = 0.25
    f, k = [(0.0545, 0.062), (0.030, 0.062), (0.029, 0.057), (0.039, 0.058)][seed % 4]
    def lap(Z):
        return (np.roll(Z, 1, 0) + np.roll(Z, -1, 0) + np.roll(Z, 1, 1) + np.roll(Z, -1, 1) - 4 * Z)
    for i in range(steps):
        uvv = U * V * V
        U += 0.16 * lap(U) - uvv + f * (1 - U)
        V += 0.08 * lap(V) + uvv - (f + k) * V
    v = (V - V.min()) / (V.max() - V.min() + 1e-6)
    big = Image.fromarray((v * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    v = np.asarray(big, np.float32) / 255
    return grain(palette(v * 0.9 + 0.05, *PALS[pal]), 0.025, rng)

def watercolor(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    img = np.ones((h, w, 3), np.float32) * np.array([0.97, 0.95, 0.9])
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for i in range(14):
        cx, cy = rng.uniform(0.1, 0.9) * w, rng.uniform(0.1, 0.9) * h; r = rng.uniform(0.08, 0.3) * min(w, h)
        nz = value_noise(h, w, 6, rng, 4)
        d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / r + (nz - 0.5) * 0.9
        a = np.clip(1 - d, 0, 1) ** 0.7 * rng.uniform(0.25, 0.5)
        edge = np.clip(1 - np.abs(d - 0.95) * 12, 0, 1) * 0.25
        c = palette(np.array([rng.random()]), *PALS[pal])[0]
        img = img * (1 - (a + edge)[..., None]) + c * (a + edge)[..., None] * 0.9 + img * (a + edge)[..., None] * 0.1 * c
    paper = value_noise(h, w, 60, rng, 2)
    return np.clip(img * (0.94 + 0.08 * paper[..., None]), 0, 1)

def moire(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    acc = np.zeros((h, w), np.float32)
    for i in range(3):
        cx, cy = rng.uniform(0.2, 0.8) * w, rng.uniform(0.2, 0.8) * h
        acc += np.sin(np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) * rng.uniform(0.08, 0.16))
    t = (acc / 3 + 1) / 2
    return grain(palette(t * 0.8 + 0.1, *PALS[pal]), 0.02, rng)

def glitch(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    base = domain_warp(w, h, seed + 100, pal, scale=2, warp=1.2)
    out = base.copy()
    for i in range(26):
        y0 = int(rng.integers(0, h - 10)); hh = int(rng.integers(4, h // 12)); sh = int(rng.integers(-w // 6, w // 6))
        out[y0:y0 + hh] = np.roll(out[y0:y0 + hh], sh, axis=1)
    out[..., 0] = np.roll(out[..., 0], 9, axis=1); out[..., 2] = np.roll(out[..., 2], -9, axis=1)
    scan = (np.mgrid[0:h, 0:w][0] % 4 == 0)[..., None] * 0.12
    return np.clip(out - scan, 0, 1)

def sunset_sea(w, h, seed):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); hz = h * 0.55
    t = np.clip(yy / hz, 0, 1)[..., None]
    sky = np.array([0.18, 0.2, 0.45]) * (1 - t) + np.array([1.0, 0.55, 0.3]) * t
    clouds = value_noise(h, w, 3, rng, 6)
    sky = sky * (0.85 + 0.3 * (clouds[..., None] - 0.5))
    sun_d = np.sqrt((xx - w * 0.5) ** 2 + (yy - hz * 0.92) ** 2)
    sky = sky + (np.exp(-sun_d / (h * 0.04)) * 1.2 + np.exp(-sun_d / (h * 0.25)) * 0.3)[..., None] * np.array([1, 0.8, 0.5])
    sea_t = np.clip((yy - hz) / (h - hz), 0, 1)[..., None]
    waves = value_noise(h, w, 30, rng, 3)
    sea = np.array([0.6, 0.35, 0.3]) * (1 - sea_t) + np.array([0.05, 0.07, 0.18]) * sea_t
    refl = np.exp(-np.abs(xx - w * 0.5) / (w * (0.03 + 0.2 * sea_t[..., 0]))) * (waves > 0.5) * 0.8
    sea = sea + refl[..., None] * np.array([1, 0.8, 0.5])
    img = np.where((yy > hz)[..., None], sea, sky)
    return grain(np.clip(img, 0, 1), 0.03, rng)

def concentric(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    img = Image.new('RGB', (w, h), (18, 16, 22)); d = ImageDraw.Draw(img)
    cx, cy = w / 2, h / 2
    for i in range(48, 0, -1):
        r = i / 48 * min(w, h) * 0.48
        c = palette(np.array([i / 48 + rng.random() * 0.04]), *PALS[pal])[0]
        ox, oy = rng.normal(0, 6, 2)
        d.ellipse([cx - r + ox, cy - r + oy, cx + r + ox, cy + r + oy], fill=tuple(int(v * 255) for v in c))
    return np.asarray(img, np.float32) / 255

# ----------------------------------------------------------------------------- catalogue
P = (1200, 1500); L = (1600, 1000); S = (1200, 1200); T = (900, 1800); W = (2000, 800)
ARTISTS = {
    'demo-nova':  'Nova Lumen',
    'demo-kai':   'Kai Mori',
    'demo-iris':  'Iris Vale',
    'demo-ozzy':  'Ozzy Quartz',
    'demo-sol':   'Sol Ferreira',
}
ART = [
    # (artist, file, size, fn, title)
    ('demo-nova', 'nova-01', P, lambda w, h: domain_warp(w, h, 1, 'dusk'), 'Liquid Dusk'),
    ('demo-nova', 'nova-02', L, lambda w, h: domain_warp(w, h, 2, 'ocean', 2.5, 2.6), 'Tidal Memory'),
    ('demo-nova', 'nova-03', S, lambda w, h: domain_warp(w, h, 3, 'ember', 3.5, 1.8), 'Ember Bloom'),
    ('demo-nova', 'nova-04', P, lambda w, h: domain_warp(w, h, 4, 'violet', 2, 3.0), 'Violet Static'),
    ('demo-nova', 'nova-05', L, lambda w, h: domain_warp(w, h, 5, 'mint', 3, 2.0), 'Mint Currents'),
    ('demo-nova', 'nova-06', S, lambda w, h: domain_warp(w, h, 6, 'gold', 2.5, 2.4), 'Gilded Fluid'),
    ('demo-nova', 'nova-07', T, lambda w, h: domain_warp(w, h, 7, 'candy', 2, 2.2), 'Candy Cascade'),
    ('demo-nova', 'nova-08', W, lambda w, h: domain_warp(w, h, 8, 'dusk', 2, 2.8), 'Long Horizon'),
    ('demo-kai', 'kai-01', L, lambda w, h: synthwave(w, h, 11), 'Neon Arrival'),
    ('demo-kai', 'kai-02', P, lambda w, h: glitch(w, h, 12, 'violet'), 'Signal Decay'),
    ('demo-kai', 'kai-03', S, lambda w, h: truchet(w, h, 13, 'candy'), 'Infinite Maze'),
    ('demo-kai', 'kai-04', P, lambda w, h: julia(w, h, 14, 'violet'), 'Julia, Dreaming'),
    ('demo-kai', 'kai-05', L, lambda w, h: glitch(w, h, 15, 'ocean'), 'Corrupted Sea'),
    ('demo-kai', 'kai-06', S, lambda w, h: moire(w, h, 16, 'candy'), 'Interference'),
    ('demo-kai', 'kai-07', T, lambda w, h: synthwave(w, h, 17), 'Vertical Sunset'),
    ('demo-kai', 'kai-08', S, lambda w, h: julia(w, h, 18, 'ember'), 'Fire Set'),
    ('demo-iris', 'iris-01', L, lambda w, h: misty_mountains(w, h, 21, 'ocean'), 'Seven Ridges'),
    ('demo-iris', 'iris-02', P, lambda w, h: watercolor(w, h, 22, 'dusk'), 'Petal Weather'),
    ('demo-iris', 'iris-03', L, lambda w, h: sunset_sea(w, h, 23), 'The Last Light'),
    ('demo-iris', 'iris-04', S, lambda w, h: watercolor(w, h, 24, 'mint'), 'Spring Ghosts'),
    ('demo-iris', 'iris-05', P, lambda w, h: misty_mountains(w, h, 25, 'ember'), 'Ash Valley'),
    ('demo-iris', 'iris-06', L, lambda w, h: nebula(w, h, 26, 'violet'), 'Cradle Nebula'),
    ('demo-iris', 'iris-07', T, lambda w, h: misty_mountains(w, h, 27, 'violet'), 'Scroll of Mist'),
    ('demo-iris', 'iris-08', S, lambda w, h: nebula(w, h, 28, 'ember'), 'Red Giant'),
    ('demo-ozzy', 'ozzy-01', P, lambda w, h: bauhaus(w, h, 31), 'Composition No. 1'),
    ('demo-ozzy', 'ozzy-02', S, lambda w, h: bauhaus(w, h, 32), 'Composition No. 2'),
    ('demo-ozzy', 'ozzy-03', L, lambda w, h: bauhaus(w, h, 33), 'Composition No. 3'),
    ('demo-ozzy', 'ozzy-04', P, lambda w, h: stained_voronoi(w, h, 34, 'gold'), 'Cathedral Cells'),
    ('demo-ozzy', 'ozzy-05', S, lambda w, h: stained_voronoi(w, h, 35, 'ocean', 70), 'Blue Mosaic'),
    ('demo-ozzy', 'ozzy-06', L, lambda w, h: concentric(w, h, 36, 'candy'), 'Target Practice'),
    ('demo-ozzy', 'ozzy-07', P, lambda w, h: topo(w, h, 37, 'mint'), 'Survey Lines'),
    ('demo-ozzy', 'ozzy-08', S, lambda w, h: concentric(w, h, 38, 'gold'), 'Sun Disk'),
    ('demo-sol', 'sol-01', S, lambda w, h: reaction_diffusion(w, h, 41, 'ocean'), 'Coral Logic'),
    ('demo-sol', 'sol-02', P, lambda w, h: reaction_diffusion(w, h, 42, 'ember'), 'Mitosis'),
    ('demo-sol', 'sol-03', L, lambda w, h: flow_field(w, h, 43, 'dusk'), 'Wind Study'),
    ('demo-sol', 'sol-04', P, lambda w, h: flow_field(w, h, 44, 'ocean', (0.08, 0.09, 0.12)), 'Night Currents'),
    ('demo-sol', 'sol-05', S, lambda w, h: reaction_diffusion(w, h, 45, 'mint'), 'Lichen'),
    ('demo-sol', 'sol-06', L, lambda w, h: topo(w, h, 46, 'gold'), 'Elevation'),
    ('demo-sol', 'sol-07', S, lambda w, h: flow_field(w, h, 47, 'candy', (0.97, 0.96, 0.94)), 'Silk Road'),
    ('demo-sol', 'sol-08', P, lambda w, h: reaction_diffusion(w, h, 48, 'violet'), 'Turing Garden'),
]

# ----------------------------------------------------------------------------- video
def make_video(path, w, h, frames, fn, fps=24):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', str(fps), '-i', '-',
           '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(frames):
        fr = fn(i / frames)
        p.stdin.write((np.clip(fr, 0, 1) * 255).astype(np.uint8).tobytes())
    p.stdin.close(); p.wait()

def vid_warp(w, h, seed, pal):
    rng = np.random.default_rng(seed)
    n1 = value_noise(h, w, 2, rng, 5); n2 = value_noise(h, w, 2, rng, 5); n3 = value_noise(h, w, 3, rng, 5)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    def f(t):
        a = 2 * np.pi * t
        qx = xx + (n1 - 0.5) * w * 0.5 * (1.2 + 0.4 * np.sin(a)) + np.cos(a) * 40
        qy = yy + (n2 - 0.5) * h * 0.5 * (1.2 + 0.4 * np.cos(a)) + np.sin(a) * 40
        v = bilinear(n3, qx, qy)
        return palette(v * 1.8 + t, *PALS[pal]) * (0.8 + 0.4 * (n1[..., None] - 0.5))
    return f

def vid_grid(w, h):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); hz = h * 0.5
    sky_t = np.clip(yy / hz, 0, 1)[..., None]
    sky = np.array([0.06, 0.01, 0.15]) * (1 - sky_t) + np.array([0.9, 0.25, 0.55]) * sky_t
    dsun = np.sqrt((xx - w / 2) ** 2 + (yy - hz * 0.75) ** 2)
    def f(t):
        img = sky.copy()
        R = h * 0.22; sun = (dsun < R) & (yy < hz)
        stripe = (yy - (hz * 0.75 - R)) / (2 * R)
        gaps = (np.sin(stripe * 50 + t * 2 * np.pi) > 0.6) & (stripe > 0.4)
        img = np.where((sun & ~gaps)[..., None], np.array([1.0, 0.8, 0.3]), img)
        gy = yy - hz; fl = gy > 0
        depth = np.where(fl, (h * 0.3) / np.maximum(gy, 1), 0)
        gx = (xx - w / 2) * depth / (h * 0.3) * 6
        lines = (np.abs(np.mod(gx, 1.0) - 0.5) > 0.46) | (np.abs(np.mod(depth * 3 + t * 3, 1.0) - 0.5) > 0.43)
        floor = np.array([0.04, 0.0, 0.08]) + np.array([0.2, 0.9, 1.0]) * (lines * np.clip(1.5 - depth * 0.2, 0, 1))[..., None]
        return np.where(fl[..., None], floor, img)
    return f

def vid_particles(w, h, seed):
    rng = np.random.default_rng(seed); n = 400
    px, py = rng.random(n), rng.random(n); sp = rng.uniform(0.5, 2, n); ph = rng.random(n)
    def f(t):
        img = Image.new('RGB', (w, h), (6, 8, 18)); d = ImageDraw.Draw(img)
        for i in range(n):
            y = (py[i] - t * sp[i]) % 1.0; x = px[i] + 0.03 * np.sin(2 * np.pi * (t * 2 + ph[i]))
            r = 1 + 3 * (1 - y)
            c = palette(np.array([y * 0.6 + ph[i] * 0.3]), *PALS['ocean'])[0]
            d.ellipse([x * w - r, y * h - r, x * w + r, y * h + r], fill=tuple(int(v * 255) for v in c))
        return np.asarray(img.filter(ImageFilter.GaussianBlur(0.8)), np.float32) / 255
    return f

# ----------------------------------------------------------------------------- audio
def make_music(path, seconds, kind):
    sr = 44100; t = np.arange(int(sr * seconds)) / sr
    out = np.zeros_like(t)
    def note(f, start, dur, amp, wave='sine', attack=0.6, release=1.5):
        i0 = int(start * sr); i1 = min(len(t), int((start + dur + release) * sr))
        tt = t[i0:i1] - start
        if wave == 'sine': s = np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt)
        elif wave == 'tri': s = 2 * np.abs(2 * ((f * tt) % 1) - 1) - 1
        else: s = np.sign(np.sin(2 * np.pi * f * tt)) * 0.5
        env = np.minimum(1, tt / attack) * np.where(tt < dur, 1, np.exp(-(tt - dur) / (release / 4)))
        out[i0:i1] += s * env * amp
    if kind == 'ambient':
        chords = [[220, 277.18, 329.63, 415.3], [196, 246.94, 293.66, 369.99], [174.61, 220, 261.63, 329.63], [207.65, 261.63, 311.13, 392]]
        bar = 8.0
        for b in range(int(seconds // bar)):
            for k, f in enumerate(chords[b % 4]):
                note(f, b * bar, bar, 0.07, 'sine', 2.5, 4)
                note(f / 2, b * bar, bar, 0.05, 'sine', 3, 4)
            for k in range(8):
                f = chords[b % 4][(k * 3) % 4] * 2
                note(f, b * bar + k * 1.0 + 0.5, 0.25, 0.03, 'tri', 0.01, 1.2)
    else:
        scale = [261.63, 311.13, 349.23, 392, 466.16, 523.25]
        rng = np.random.default_rng(3); step = 0.15
        for i in range(int(seconds / step)):
            if i % 2 == 0 or rng.random() < 0.4:
                f = scale[int(rng.integers(0, len(scale)))] * (2 if rng.random() < 0.3 else 1)
                note(f, i * step, step * 0.8, 0.05, 'square', 0.005, 0.12)
            if i % 8 == 0: note(scale[0] / 2 if (i // 32) % 2 == 0 else scale[3] / 2, i * step, step * 6, 0.09, 'tri', 0.01, 0.3)
    # simple stereo delay reverb
    d1, d2 = int(0.31 * sr), int(0.47 * sr)
    L = out.copy(); R = out.copy()
    for k in range(1, 5):
        L[d1 * k:] += out[:-d1 * k] * (0.35 ** k); R[d2 * k:] += out[:-d2 * k] * (0.35 ** k)
    fade = np.minimum(1, np.minimum(t / 2, (seconds - t) / 2))
    st = np.stack([L * fade, R * fade], 1); st = st / (np.abs(st).max() + 1e-9) * 0.8
    pcm = (st * 32767).astype('<i2').tobytes()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    p = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(sr), '-ac', '2', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '112k', path], stdin=subprocess.PIPE)
    p.stdin.write(pcm); p.stdin.close(); p.wait()

# ----------------------------------------------------------------------------- glb
def write_glb(path, positions, normals, colors, indices):
    positions = np.asarray(positions, '<f4'); normals = np.asarray(normals, '<f4'); colors = np.asarray(colors, '<f4'); indices = np.asarray(indices, '<u4')
    bufs = [positions.tobytes(), normals.tobytes(), colors.tobytes(), indices.tobytes()]
    offs = []; blob = b''
    for b in bufs:
        offs.append(len(blob)); blob += b + b'\0' * ((4 - len(b) % 4) % 4)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'latent-halls demo'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'COLOR_0': 2}, 'indices': 3, 'material': 0}]}],
        'materials': [{'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0.35, 'roughnessFactor': 0.35}}],
        'buffers': [{'byteLength': len(blob)}],
        'bufferViews': [
            {'buffer': 0, 'byteOffset': offs[0], 'byteLength': len(bufs[0]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[1], 'byteLength': len(bufs[1]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[2], 'byteLength': len(bufs[2]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[3], 'byteLength': len(bufs[3]), 'target': 34963}],
        'accessors': [
            {'bufferView': 0, 'componentType': 5126, 'count': len(positions), 'type': 'VEC3', 'min': positions.min(0).tolist(), 'max': positions.max(0).tolist()},
            {'bufferView': 1, 'componentType': 5126, 'count': len(normals), 'type': 'VEC3'},
            {'bufferView': 2, 'componentType': 5126, 'count': len(colors), 'type': 'VEC3'},
            {'bufferView': 3, 'componentType': 5125, 'count': len(indices), 'type': 'SCALAR'}],
    }
    js = json.dumps(gltf).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
    out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob))
    out += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + blob
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(out)

def param_mesh(fn, nu, nv, colfn):
    us = np.linspace(0, 1, nu); vs = np.linspace(0, 1, nv)
    U, V = np.meshgrid(us, vs, indexing='ij')
    P = fn(U, V)
    eps = 1e-3
    du = (fn(U + eps, V) - fn(U - eps, V)); dv = (fn(U, V + eps) - fn(U, V - eps))
    N = np.cross(du, dv); N /= (np.linalg.norm(N, axis=-1, keepdims=True) + 1e-9)
    C = colfn(U, V)
    idx = []
    for i in range(nu - 1):
        for j in range(nv - 1):
            a = i * nv + j; b = (i + 1) * nv + j; c = (i + 1) * nv + j + 1; d = i * nv + j + 1
            idx += [a, b, d, b, c, d]
    return P.reshape(-1, 3), N.reshape(-1, 3), C.reshape(-1, 3), idx

def main():
    only = sys.argv[1] if len(sys.argv) > 1 else 'all'
    meta = {}
    if only in ('all', 'images'):
        for artist, name, (w, h), fn, title in ART:
            path = os.path.join(ROOT, 'assets', artist, name + '.webp')
            arr = fn(w, h); size = save(arr, path)
            meta[f'assets/{artist}/{name}.webp'] = {'w': size[0], 'h': size[1], 'title': title, 'artist': artist}
            print('img', path, size, os.path.getsize(path) // 1024, 'KB')
        json.dump(meta, open(os.path.join(ROOT, 'tools', 'demo_assets_meta.json'), 'w'), indent=1)
    if only in ('all', 'video'):
        make_video(os.path.join(ROOT, 'assets/demo-kai/kai-loop-grid.mp4'), 640, 360, 144, vid_grid(640, 360))
        make_video(os.path.join(ROOT, 'assets/demo-nova/nova-loop-flow.mp4'), 640, 360, 168, vid_warp(640, 360, 5, 'dusk'))
        make_video(os.path.join(ROOT, 'assets/demo-sol/sol-loop-rise.mp4'), 360, 640, 144, vid_particles(360, 640, 9))
        make_video(os.path.join(ROOT, 'assets/demo-iris/iris-loop-tide.mp4'), 640, 480, 168, vid_warp(640, 480, 12, 'ocean'))
        for v in ['assets/demo-kai/kai-loop-grid.mp4', 'assets/demo-nova/nova-loop-flow.mp4', 'assets/demo-sol/sol-loop-rise.mp4', 'assets/demo-iris/iris-loop-tide.mp4']:
            poster = v.replace('.mp4', '.poster.webp')
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', '1.5', '-i', os.path.join(ROOT, v), '-frames:v', '1', '-c:v', 'libwebp', '-quality', '80', os.path.join(ROOT, poster)])
            print('video', v, os.path.getsize(os.path.join(ROOT, v)) // 1024, 'KB')
    if only in ('all', 'audio'):
        make_music(os.path.join(ROOT, 'assets/demo-iris/latent-drift.mp3'), 96, 'ambient')
        make_music(os.path.join(ROOT, 'assets/demo-kai/neon-arcade.mp3'), 64, 'chip')
        print('audio done')
    if only in ('all', 'models'):
        def bloom(U, V):
            th = U * 2 * np.pi; ph = V * np.pi
            r = 0.5 + 0.12 * np.sin(5 * th) * np.sin(ph) ** 2 + 0.06 * np.sin(9 * ph)
            return np.stack([r * np.sin(ph) * np.cos(th), 0.55 - r * np.cos(ph) * 1.1, r * np.sin(ph) * np.sin(th)], -1)
        P_, N_, C_, I_ = param_mesh(bloom, 160, 80, lambda U, V: palette(V * 0.8 + U * 0.2, *PALS['candy']))
        write_glb(os.path.join(ROOT, 'assets/demo-sol/latent-bloom.glb'), P_, N_, C_, I_)
        def knot(U, V):
            t = U * 2 * np.pi; s = V * 2 * np.pi; p, q = 2, 3
            r = 0.32 + 0.12 * np.cos(q * t)
            cx = r * np.cos(p * t); cy = 0.12 * np.sin(q * t) * 2.2; cz = r * np.sin(p * t)
            tube = 0.07 + 0.02 * np.sin(8 * t)
            return np.stack([cx + tube * np.cos(s) * np.cos(p * t), cy + tube * np.sin(s) + 0.45, cz + tube * np.cos(s) * np.sin(p * t)], -1)
        P_, N_, C_, I_ = param_mesh(knot, 400, 32, lambda U, V: palette(U * 1.0, *PALS['gold']))
        write_glb(os.path.join(ROOT, 'assets/demo-ozzy/gold-knot.glb'), P_, N_, C_, I_)
        print('models done')

if __name__ == '__main__':
    main()
