# rouhollahdavarpanah.github.io

Personal academic website. Plain HTML, CSS and JavaScript (ES modules via local import map). No build step required.

## How to update the content

Everything you normally change lives in **one file**: `data/content.js`.

| I want to...                    | Edit in `data/content.js`                         |
|---------------------------------|---------------------------------------------------|
| Add a paper                     | add an entry at the top of `publications`         |
| Update citation numbers         | `metrics` and the `c` value of each publication   |
| Add a job or degree             | `work` or `education`                             |
| Add a project                   | `projects`                                        |
| Add a news item                 | `updates` (the section appears once it has items) |
| Add a talk or a course          | `talks` or `teaching` (same, appear when filled)  |
| Change links or email           | `links` and `contact`                             |

Profile photo: put it at `assets/images/profile.jpg` (portrait, about 800 x 1000 px).

## Files

- `index.html` page structure, import map and the text of the 3D intro
- `data/content.js` all academic content (single source of truth)
- `assets/css/site.css` styles (colours are CSS variables at the top)
- `assets/js/site.js` renders content, filters, search, BibTeX, theme switch, CO₂ lab read-outs
- `assets/js/basin-loader.js` lightweight bootstrapper for chapter dots, WebGL check and lazy 3D load
- `assets/js/basin.js` 3D river basin diorama (Three.js r187 ES module, GPU-animated particles/CO₂/crops, PBR splat terrain, water, clouds, post-processing)
- `assets/data/basin-meta.json` & `assets/data/basin-data.bin` pre-baked heightfield, 16-direction horizon AO, splat map and compact object placements
- `assets/env/kloppenheim_06_puresky_512.hdr` CC0 1k→512×256 HDRI environment map for IBL lighting
- `assets/textures/terrain/*.ktx2` 8 compressed ETC1S KTX2 PBR terrain textures (grass, rock, soil, snow, sand)
- `assets/models/*.glb` 7 Meshopt-compressed diorama models (`pine`, `oak`, `house_a`, `house_b`, `farm`, `turbine`, `dam`)
- `assets/vendor/` self-hosted ES module builds (`three.core.min.js`, `three.module.min.js`, `three-addons.mjs`, `postfx.mjs`, `meshopt_decoder.module.js`, `basis/`)
- `scripts/bake-basin.mjs` offline baker that regenerates `assets/data/`
- `scripts/build-models.mjs` offline builder that regenerates Meshopt-compressed `assets/models/*.glb`
- `docs/upgrade/` audit report (`PLAN.md`), plus `before/` and `after/` screenshots

When you change a CSS or JS file, also change the `?v=` date next to its name in `index.html` (and in `basin-loader.js` / `basin.js` for dynamically loaded modules/assets), so visitors get the new file instead of an old copy from their browser cache.

## 3D quality tiers

The diorama automatically detects the device and adapts pixel ratio from measured frame time:

- **High** (desktop WebGL 2): full `161×161` terrain, KTX2 PBR splat + normal maps, CC0 HDRI IBL, full foliage density, and `pmndrs/postprocessing` (`N8AO` half-res, `SMAA`, tilt-shift `DepthOfField`, selective `Bloom`, `Vignette`, `AgX` tone mapping). Automatically steps down DPR or disables post-processing if frame time stays above budget.
- **Medium** (tablets / lower-core laptops): full terrain, KTX2 PBR splat, HDRI IBL, medium foliage density, direct `AgX` renderer (no post-processing overhead).
- **Low** (phones / software WebGL): subsampled `81×81` terrain, 512 shadow map without tree shadows, compact foliage & cloud density, direct `AgX` renderer.

Respects `prefers-reduced-motion: reduce`, pauses rendering when `#story` is off screen or the tab is hidden, and falls back gracefully with working chapter dots if WebGL is unavailable.

## Rebuilding offline 3D data (optional)

No build step is needed to host or edit the site. If you ever modify terrain geometry or diorama models:

- Terrain & placements: `node scripts/bake-basin.mjs` (pure Node.js, zero dependencies)
- `.glb` models: `node scripts/build-models.mjs` (requires `@gltf-transform/core`, `extensions`, `functions`, and `meshoptimizer` installed outside the repo)

## Third-party libraries & asset licences

All runtime libraries and 3D assets are self-hosted in this repository (no external CDN requests except Google Fonts).

### Libraries
- **Three.js r187** — MIT License (`https://github.com/mrdoob/three.js`)
- **pmndrs/postprocessing 6.39.6** — Zlib License (`https://github.com/pmndrs/postprocessing`)
- **n8ao 2.1.2** — MIT License (`https://github.com/N8python/n8ao`)
- **meshoptimizer** (`meshopt_decoder.module.js`) — MIT License (`https://github.com/zeux/meshoptimizer`)
- **Basis Universal transcoder** (`assets/vendor/basis/`) — Apache-2.0 License (`https://github.com/BinomialLLC/basis_universal`)

### 3D assets & textures
- **HDRI environment map** — `kloppenheim_06_puresky` from **Poly Haven**, CC0 1.0 Universal (`https://polyhaven.com/license`), downsampled to `512×256` RGBE `.hdr`.
- **Terrain PBR textures** — `grass_path_2`, `aerial_rocks_02`, `brown_mud_leaves_01`, `snow_02`, `sand_01` from **Poly Haven**, CC0 1.0 Universal (`https://polyhaven.com/license`), resized to `256×256` and compressed as ETC1S KTX2 with mipmaps.
- **Diorama `.glb` models** — `pine.glb`, `oak.glb`, `house_a.glb`, `house_b.glb`, `farm.glb`, `turbine.glb`, `dam.glb`, authored procedurally in `scripts/build-models.mjs` and compressed with `gltf-transform` Meshopt + quantization (CC0 1.0 / repository-owned).

## Automatic updates from Google Scholar and ORCID

A GitHub Actions workflow (`.github/workflows/update-profile-data.yml`) runs every day at 04:23 UTC.
It runs `scripts/update-profile-data.mjs`, which writes `data/metrics.js`:

- **Google Scholar** (through SerpApi): total citations, h-index and the citation count of each paper.
- **ORCID**: published works that are not yet in `data/content.js` are added automatically, with authors, journal, volume and pages from Crossref. A preprint whose journal version is already listed is skipped.

`data/content.js` always wins: a paper you write there by hand is never replaced. If a source is down, yesterday's values stay. The file is only committed when something changed.

Setup (once): add the repository secret `SERPAPI_KEY` (Settings > Secrets and variables > Actions > New repository secret) with your free SerpApi key.
Manual run: Actions tab > Update profile data > Run workflow.
To hide an automatically added work, add it to `data/content.js` with your own wording, or remove it from ORCID.

## Fast first screen

The intro shows a still picture of the basin at once (`assets/images/poster-d.webp` for wide screens, `poster-m.webp` for phones). The live 3D scene loads in the background and fades in over it when it is complete, or as soon as the visitor scrolls. If you change the scene a lot, make new posters with `scripts/make-posters.py`.

Other speed settings:
- `index.html` preloads the 3D code and terrain data while the page text loads. The import map must stay above those preload lines.
- In `assets/js/basin.js`, integrated laptop and phone GPUs (Intel, Mali, Adreno and similar) use the `medium` quality tier without heavy post-processing, and every tier has a pixel budget (`maxPx`). Add `?tier=high`, `?tier=medium` or `?tier=low` to the address to test a tier.
