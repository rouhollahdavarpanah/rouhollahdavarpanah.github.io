# 3D River Basin Upgrade — Phase 1 Audit & Engineering Plan

## 1. Baseline Environment & Methodology

- **Repository:** `rouhollahdavarpanah.github.io` (plain HTML/CSS/JS, GitHub Pages, no build step).
- **Safety tag:** `before-3d-upgrade` on `main`; active branch: `upgrade-3d`.
- **Test machine / GPU:** Chrome headless (`--headless=new`), WebGL 2.0 on real hardware GPU:
  `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A1) Direct3D11 vs_5_0 ps_5_0, D3D11)`.
- **Profiles measured:**
  - **Desktop:** `1440×900`, DPR 1, 1× CPU (canvas rendered at `1425×900`).
  - **Mobile (throttled):** `390×844`, DPR 2, 4× CPU slowdown (canvas rendered at `585×1266`).
  - **Lighthouse:** Desktop and Mobile (Performance, Accessibility, Best Practices, SEO).
- **Before screenshots:** 12 PNGs stored in `docs/upgrade/before/` (`desktop-ch1..6-*.png` and `mobile-ch1..6-*.png`).

---

## 2. Baseline Metrics (Before)

### Startup & Payload

| Metric | Desktop (1440×900, 1×) | Mobile (390×844, 4× CPU) | Target |
|---|---:|---:|---:|
| First Paint / FCP | 756 ms | 2,196 ms | Fast text-first |
| First 3D Frame (first WebGL draw) | 910 ms* | 5,337.5 ms | < 1,500 ms desktop |
| `DOMContentLoaded` | 6,795.9 ms | 14,889.6 ms | < 1,000 ms |
| `load` Event | 6,803.5 ms | 14,909.7 ms | < 1,500 ms |
| Long Tasks Total (> 50 ms) | 5 | 18 | Minimal |
| Long Tasks > 100 ms after FP | **3** (max 3,338 ms) | **9** (max 5,715 ms) | **0** |
| JS Heap Used | 30.17 MB (18.65–30.19) | 21.88 MB (11.65–22.39) | Low |
| Total Page Transfer | 1,014.5 KiB (LH: 1,250 KiB) | 1,014.5 KiB (LH: 1,250 KiB) | < 4 MB |
| Console / Page Errors | 0 | 0 | 0 |

*\*Note: `first3dFrameMs` marks the very first WebGL draw call, immediately followed by blocking shader compilation (`3,338 ms`) and synchronous build work (`2,363 ms`) that stalled `DOMContentLoaded` to 6.8 s.*

### Per-Chapter Runtime Performance

| Chapter | Desktop FPS | Desktop p95 | Desktop Draws | Desktop Tris | Mobile 4× FPS | Mobile p95 | Mobile Draws | Mobile Tris |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Basin | 31.0 | 33.6 ms | 389 | 1,551,700 | 12.2 | 133.4 ms | 362 | 778,810 |
| 2. Climate | 33.6 | 33.5 ms | 301 | 1,534,492 | 14.7 | 133.3 ms | 232 | 771,986 |
| 3. Water | 37.4 | 33.5 ms | 76 | 1,519,174 | 19.9 | 83.3 ms | 71 | 750,648 |
| 4. Food | 32.6 | 33.5 ms | 98 | 1,520,298 | 20.8 | 83.3 ms | 72 | 751,568 |
| 5. Energy | 37.5 | 33.5 ms | 86 | 1,522,068 | 14.3 | 116.6 ms | 78 | 752,716 |
| 6. Ecosystem | 33.6 | 33.5 ms | 107 | 1,532,136 | 19.2 | 83.3 ms | 87 | 762,512 |
| Scroll Pass (Ch1→Ch6) | **33.2** | — | — | — | — | — | — | — |

### Lighthouse Scores

| Mode | Performance | Accessibility | Best Practices | SEO | FCP | LCP | TBT | CLS | SI | TTI | Main-Thread Work |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Desktop | **66** | 97 | 100 | 100 | 0.4 s | 0.4 s | **2,850 ms** | 0.011 | 2.0 s | 4.4 s | 7.6 s |
| Mobile | **68** | 92 | 100 | 100 | 1.4 s | 1.4 s | **6,480 ms** | 0 | 3.9 s | 14.0 s | 18.7 s |

*Note on `renderer.info`: UMD `three.min.js` bypassed the `window.THREE` property trap in our baseline probe, so exact draw calls and triangle counts were captured directly from wrapped `WebGL2RenderingContext` `draw*` calls. Phase 2 exposes a lightweight `window.__basinDebug()` hook returning exact `renderer.info` counts.*

---

## 3. Top 10 Costs in `basin.js` (and `site.js`) with Line References

1. **Synchronous blocking `build()` & first-frame shader compile** (`basin.js:21`, `basin.js:34-38` PMREM sky, `basin.js:373-407` frame 1): **2,279 ms** build + **3,358 ms** shader compile (`three.min.js` `D`). Blocks `DOMContentLoaded` and causes the 2.3 s + 3.3 s main-thread stalls.
2. **`hash()` / `vn()` / `fbm()` procedural terrain & noise evaluation** (`basin.js:48-51`, `basin.js:79-90`): **960 ms** self in `hash()`, **780 ms** total in `H()`, **759 ms** in `fbm()`, **732 ms** in `vn()`. Evaluated synchronously on the main thread for every terrain vertex, tree candidate, crop, reed, and wall segment.
3. **`near()` O(RP/2) river-distance scan** (`basin.js:76`): **334 ms** self. Loops over 160 river points for every call inside `H()` (L80), `field()` (L97), vertex coloring (L116), conifer placement (L226), broadleaf placement (L229), and reeds (L319).
4. **Forced synchronous layout thrashing (`offsetTop` / `offsetHeight`)** (`site.js:125-129`, `basin.js:16`): **509 ms** in `site.js:onScroll` + **278 ms** in `basin.js:progress` at startup, and **428 ms** self in `get offsetTop` during the 4 s scroll pass!
5. **Main-thread procedural texture synthesis `makeTex()`** (`basin.js:55-66`): **325 ms** total generating 3 × 256² periodic noise/normal `CanvasTexture`s synchronously.
6. **Excessive instanced vegetation & shadow-map triangle load** (`basin.js:224-242`, `basin.js:41` 2048² shadow map): 26,000 conifer candidates × 4 instanced layers + 6,500 broadleaf candidates × 3 instanced layers (`IcosahedronGeometry(1,2)` = 320 tris × 2 crowns + trunk = ~660 tris/tree), doubled by shadow casting → **1.52–1.55M triangles/frame** on desktop (~750–779k on mobile).
7. **Unbatched cloud sprites & CO2 sphere meshes** (`basin.js:304-307`, `basin.js:313-316`): 6 clouds × 30 `Sprite`s = **180 draw calls**; 60 CO2 molecules × 3 `Mesh`es = **180 draw calls**. Together these explain the jump from ~76 draws (Ch3) to **389 draws** (Ch1) and **301 draws** (Ch2).
8. **4× MSAA HalfFloat render target + 22-tap DOF full-screen shader** (`basin.js:355-369`): heavy GPU fill-rate and bandwidth cost on integrated GPUs with no adaptive pixel ratio or quality tiering.
9. **Per-frame CPU buffer rewrites & DOM label updates** (`basin.js:392-402`, `basin.js:410-411`): rain (420 lines), vapour (280 points), mist (40 points), and energy pulses (36 points) rewrite Float32Arrays and set `needsUpdate = true` every frame. Label projection mutates `style.left`/`top`/`opacity` for 14 DOM nodes every frame (**35.6 ms** during scroll pass).
10. **Deprecated Three.js r160 UMD (`assets/vendor/three.min.js`, 670 KB)** loaded synchronously before `DOMContentLoaded` (`index.html:206`).

### Suspect Verification

| Suspect | Status | Evidence |
|---|---|---|
| `near()` loop per vertex | **Confirmed** | 334 ms self (`basin.js:76`), called in `H`, `field`, vertex color, trees, reeds |
| Per-frame CPU buffer rewrites: river | **Rejected** | River uses `normalMap.offset` UV scrolling (`basin.js:387`), not vertex buffer rewrites |
| Per-frame CPU buffer rewrites: rain, vapour, mist, power-line pulses | **Confirmed** | `basin.js:392-402` rewrite arrays & set `needsUpdate = true` every frame |
| Tens of thousands of trees in multiple instanced layers | **Confirmed** | 26k conifer + 6.5k broadleaf candidates × 7 InstancedMeshes → 1.55M tris/frame |
| 2048² shadow map + 22-tap DOF pass | **Confirmed** | `basin.js:41` + `basin.js:357-368` (4× MSAA HalfFloat + 22-tap shader) |
| Procedural textures built on main thread | **Confirmed** | `makeTex()` (`basin.js:58-66`): 325 ms total |
| No adaptive resolution / quality tiers | **Confirmed** | Only binary `innerWidth < 900` check (`basin.js:23`) |
| *Newly discovered:* Forced layout thrashing (`offsetTop`) | **Confirmed (Critical)** | 787 ms at startup + 428 ms during scroll (`site.js:125`, `basin.js:16`) |
| *Newly discovered:* 360 unbatched sprite/CO2 draw calls | **Confirmed (Critical)** | 180 cloud sprites + 180 CO2 sphere meshes (`basin.js:304-316`) |

---

## 4. Visual Issues Found in "Before" Screenshots

1. **Water clipping bugs:** Upstream river ribbon pokes visibly through the flat reservoir circle; reservoir surface clips through the arch dam (`ch2-climate`, `ch3-water`); river ribbon cuts straight across the wetland circle (`ch6-ecosystem`).
2. **Flat procedural geometry:** Spillways are 2 flat striped vertical planes; powerhouse is a white box with a blue lid; barn and silo are basic primitives; crops are tiny yellow cones on a grid; conifers are uniform pastel stacked cones; broadleaf trees are faceted icosahedron blobs.
3. **Clouds & rain:** Clouds are fuzzy low-res layered sprites; rain streaks are short thin line segments stopping mid-air.
4. **Blocky cutaway sides:** Aquifer texture uses a repetitive dotted grid pattern and pixelated noise squares.
5. **Trees intersecting solar farm** (`ch5-energy`).
6. **Mobile header contrast:** White `R. Davarpanah` logo overlaps a bright white mountain cloud/snowpack in `mobile-ch1-basin.png`.
7. **Label collision:** On `desktop-ch1-basin.png`, the `Village` label collides slightly with the `Basin` chapter dot along the right edge.

---

## 5. Phased Upgrade Plan

### Phase 2 — Performance Engine
- Upgrade to **Three.js `0.187.0`** ES modules with a local `<script type="importmap">` (self-hosted in `assets/vendor/`, zero CDN, zero runtime build step). Bundle required addons (`three-addons.mjs`) and post-processing (`postfx.mjs`) locally via `esbuild`. Remove deprecated `three.min.js`.
- Add offline baker `scripts/bake-basin.mjs` → precompute `assets/data/basin-meta.json` + `assets/data/basin-data.bin`:
  - `161×161` terrain heightfield (subsampled `81×81` on Low tier), 16-direction horizon-based **baked Ambient Occlusion**, 4-channel PBR splat weights, base albedo tint, snowline/land-use metadata.
  - Pre-filtered, non-overlapping placement lists for conifers, broadleaf trees, crop tufts, village houses, reeds, and vapour origins.
  - Clean water curves (upstream river ending at reservoir, reservoir clipped behind dam arch, downstream river split around wetland).
- Eliminate forced layout thrashing in `site.js` and `basin-loader.js` by caching `storyOffsetTop` / `storyHeight` on init and `ResizeObserver`.
- Lazy-load 3D scene after first paint via `assets/js/basin-loader.js` (chapter dots & WebGL fallback work immediately).
- Chunk async build stages with main-thread yields + `renderer.compileAsync(scene, cam)` to eliminate > 100 ms long tasks after first paint.
- Merge static geometry & collapse instanced layers: 1 InstancedMesh for conifers, 1 for broadleaf, 1 for cloud puffs (replacing 180 sprites), 2 for CO2 molecules (replacing 180 meshes), 1 for birds.
- Move ALL particle & CO2 animations to GPU shaders (`uTime`, `uSnowline`, `uCropGrowth`, `uRich`, `uGs`) — zero per-frame buffer rewrites.
- 3-tier adaptive quality (`high`, `medium`, `low`) + dynamic pixel ratio driven by frame time; render-on-demand when hidden/reduced-motion.
- Update label DOM via `transform: translate3d` only when changed; clamp right margin clear of chapter dots and top clear of header.

### Phase 3 — Photoreal Miniature Diorama Visual Quality
- CC0 1k HDRI environment map (Poly Haven, self-hosted) + `AgXToneMapping` and proper color management.
- PBR terrain splat material blending CC0 ground textures (ambientCG: grass, rock, soil, sand, snow — compressed KTX2) by slope, height, land use, and baked AO.
- Upgraded reflective water with flow-map normals, depth/shoreline absorption, Fresnel sky reflections, spillway foam, and watertight dam/wetland seams.
- Optimized CC0 glTF assets (compressed with `gltf-transform`: Meshopt + KTX2/WebP textures) replacing primitive cones/boxes where appropriate, with full licence credits in `README.md`.
- `pmndrs/postprocessing` + `N8AO` pipeline on High tier: SMAA, subtle N8AO ambient occlusion, tilt-shift depth of field, selective highlight bloom; lightweight fallback on Medium/Low tiers.
- Soft volumetric-lit cloud puffs, improved cutaway soil/strata/aquifer cross-section, and museum diorama plinth trim.
- Save all 12 "after" screenshots to `docs/upgrade/after/`.

### Phase 4 — Verify & Release
- Test every desktop & mobile interaction (6 chapters, scrolling, chapter dots, drag-to-rotate, CO2 slider, labels vs header, mobile menu, dark/light theme, About/Research/Publications search & BibTeX/Experience/Projects/Contact). Zero console errors.
- Re-run `audit.mjs` (desktop, mobile 4× CPU, Lighthouse) and compare against Phase 1 baseline.
- Update `README.md` (new files, asset licences, quality tiers, how to edit). Bump changed `?v=` cache-busting parameters in `index.html`.
- Merge `upgrade-3d` → `main`, push, wait for GitHub Pages deploy, verify live site at `https://rouhollahdavarpanah.github.io/`.
