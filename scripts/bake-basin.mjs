#!/usr/bin/env node
/**
 * Offline baker for the 3D river basin diorama.
 * Generates assets/data/basin-meta.json and assets/data/basin-data.bin.
 *
 * Pure Node.js (zero external dependencies). Run anytime:
 *   node scripts/bake-basin.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'assets', 'data');
const t0 = performance.now();

/* ---------------- deterministic RNG & noise ---------------- */
let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const hash = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const vn = (x, y) => {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};
const fbm = (x, y, oct = 5) => {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vn(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
};
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, u) => a + (b - a) * u;
const mix3 = (a, b, u) => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

function hexToRgb01(hex) {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}
function hslToRgb01(h, s, l) {
  h = ((h % 1) + 1) % 1;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    t = ((t % 1) + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
}

/* ---------------- Catmull-Rom 2D river curve ---------------- */
function catmullRom2(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

function sampleCurveSpaced(ctrl, count) {
  const n = ctrl.length;
  const dense = [];
  const steps = 600;
  for (let i = 0; i <= steps; i++) {
    const f = (i / steps) * (n - 1);
    const idx = Math.min(n - 2, Math.floor(f));
    const u = f - idx;
    const p0 = ctrl[Math.max(0, idx - 1)];
    const p1 = ctrl[idx];
    const p2 = ctrl[idx + 1];
    const p3 = ctrl[Math.min(n - 1, idx + 2)];
    dense.push(catmullRom2(p0, p1, p2, p3, u));
  }
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1];
  const out = [];
  let cursor = 0;
  for (let i = 0; i <= count; i++) {
    const target = (i / count) * totalLen;
    while (cursor < cum.length - 2 && cum[cursor + 1] < target) cursor++;
    const segLen = cum[cursor + 1] - cum[cursor] || 1;
    const u = (target - cum[cursor]) / segLen;
    out.push([lerp(dense[cursor][0], dense[cursor + 1][0], u), lerp(dense[cursor][1], dense[cursor + 1][1], u)]);
  }
  return out;
}

/* ---------------- Basin constants (preserving original layout) ---------------- */
const HALF = 18;
const GRID = 161; // 160x160 segments (25,921 verts) on High/Med; subsampled to 80x80 on Low
const SEG = GRID - 1;
const BOT = -5.2;

const riverCtrl = [
  [-16.5, -15.5], [-12.5, -12], [-9.5, -9.3], [-7, -7], [-4.4, -4.5],
  [-1.5, -1.6], [1.5, 0.6], [4.5, 3], [7.5, 6], [10.3, 9.4],
  [12.6, 12.2], [15.5, 14.6], [19, 17],
];
const RP = 320;
const rpts = sampleCurveSpaced(riverCtrl, RP);

const RC = { x: -7.3, z: -7.3 };
const RR = 3.5;
const WL = 4.7;
const WC = { x: 12.4, z: 12.1 };
const WR = 3.1;
const VIL = { x: 11, z: -9.5, r: 3.3 };
const PIV = { x: -2.5, z: 11.5, r: 2.3 };
const SOL = { x: -11.5, z: 12, w: 3.4, d: 2.6 };
const tSites = [[-14, 3.2], [-15.6, 6], [-13.2, 8.6]];

let iDam = 0;
{
  let best = 1e9;
  for (let i = 0; i <= RP; i++) {
    const d = Math.hypot(rpts[i][0] + 4.5, rpts[i][1] + 4.6);
    if (d < best) { best = d; iDam = i; }
  }
}
const uDam = iDam / RP;
const dP = rpts[iDam];
const dPrev = rpts[Math.max(0, iDam - 1)];
const dNext = rpts[Math.min(RP, iDam + 1)];
const dLen = Math.hypot(dNext[0] - dPrev[0], dNext[1] - dPrev[1]) || 1;
const dT = [(dNext[0] - dPrev[0]) / dLen, (dNext[1] - dPrev[1]) / dLen]; // downstream tangent
const dN = [-dT[1], dT[0]]; // cross-valley normal

const bed = (u) => (u < uDam ? Math.max(WL - 1.5, lerp(9.2, WL - 1.5, u / uDam)) : lerp(2.3, 0.45, (u - uDam) / (1 - uDam)));

function near(x, z) {
  let dmin = 1e9, k = 0;
  for (let i = 0; i <= RP; i += 2) {
    const dx = x - rpts[i][0], dz = z - rpts[i][1];
    const d = dx * dx + dz * dz;
    if (d < dmin) { dmin = d; k = i; }
  }
  return [Math.sqrt(dmin), k / RP];
}

const mtn = (x, z) => sstep(-2, 12, (-x - z) / 2);
const WLV = bed(near(WC.x, WC.z)[1]) + 0.28;
const damBase = bed(uDam + 0.01) - 0.4;
const damTop = WL + 0.55;

function H(x, z) {
  const s = mtn(x, z), [d, u] = near(x, z);
  const ridged = 1 - Math.abs(fbm(x * 0.16 + 9, z * 0.16 + 4) * 2 - 1);
  let h = 1.45 + ((-x - z) / 2 + 18) * 0.012 + (fbm(x * 0.25, z * 0.25) - 0.5) * 0.5
    + s * (2.5 + 10.5 * (0.35 + 0.9 * ridged * ridged) * (0.6 + 0.6 * fbm(x * 0.09 + 2, z * 0.09)));
  const vw = lerp(0.45, 0.85, u);
  h = lerp(bed(u) - 0.18, h, sstep(vw, vw + lerp(3.6, 2.4, sstep(0.2, 0.6, u)), d));
  const dl = Math.hypot(x - RC.x, z - RC.z);
  if (dl < RR + 2) h = Math.min(h, WL - 1.7 + sstep(RR - 1.2, RR + 2, dl) * 6);
  const dw = Math.hypot(x - WC.x, z - WC.z);
  if (dw < WR + 1.2) h = Math.min(h, WLV - 0.45 + sstep(WR - 1.4, WR + 1.2, dw) * 1.6);
  return h;
}

/* ---------------- Land-use zones ---------------- */
const FA = 0.32, fCos = Math.cos(FA), fSin = Math.sin(FA);
function field(x, z) {
  if (Math.abs(x) > 17.3 || Math.abs(z) > 17.3 || mtn(x, z) > 0.045) return null;
  if (near(x, z)[0] < 1.9 || Math.hypot(x - WC.x, z - WC.z) < WR + 1.6 || Math.hypot(x - VIL.x, z - VIL.z) < VIL.r) return null;
  if (Math.abs(x - SOL.x) < SOL.w + 0.6 && Math.abs(z - SOL.z) < SOL.d + 0.6) return null;
  if (Math.hypot(x - PIV.x, z - PIV.z) < PIV.r + 0.3) return null;
  const a = (x * fCos + z * fSin) / 3.3, b = (-x * fSin + z * fCos) / 2.5;
  const ca = Math.floor(a), cb = Math.floor(b);
  const e = Math.min(a - ca, 1 - (a - ca)) * 3.3;
  const e2 = Math.min(b - cb, 1 - (b - cb)) * 2.5;
  return { type: Math.floor(hash(ca * 3.1 + 7, cb * 1.7) * 5), edge: Math.min(e, e2), row: (((b * 2.5) % 0.5) + 0.5) % 0.5 };
}

/* ---------------- 1. Bake terrain heightfield ---------------- */
const NV = GRID * GRID;
const hFloat = new Float32Array(NV);
const heightsI16 = new Int16Array(NV);
const dMinArr = new Float32Array(NV);
const cellSize = (HALF * 2) / SEG;

for (let iz = 0; iz < GRID; iz++) {
  const z = -HALF + iz * cellSize;
  for (let ix = 0; ix < GRID; ix++) {
    const x = -HALF + ix * cellSize;
    const i = iz * GRID + ix;
    const h = H(x, z);
    hFloat[i] = h;
    heightsI16[i] = clamp(Math.round(h * 1000), -32767, 32767);
    dMinArr[i] = near(x, z)[0];
  }
}

function sampleGridH(x, z) {
  const gx = clamp((x + HALF) / cellSize, 0, SEG);
  const gz = clamp((z + HALF) / cellSize, 0, SEG);
  const x0 = Math.floor(gx), z0 = Math.floor(gz);
  const x1 = Math.min(SEG, x0 + 1), z1 = Math.min(SEG, z0 + 1);
  const fx = gx - x0, fz = gz - z0;
  const h00 = hFloat[z0 * GRID + x0];
  const h10 = hFloat[z0 * GRID + x1];
  const h01 = hFloat[z1 * GRID + x0];
  const h11 = hFloat[z1 * GRID + x1];
  return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
}

/* ---------------- 2. Compute normals & 16-dir horizon-based AO ---------------- */
const nrmY = new Float32Array(NV);
const aoU8 = new Uint8Array(NV);
const DIRS = 16;
const dirCos = new Float32Array(DIRS);
const dirSin = new Float32Array(DIRS);
for (let k = 0; k < DIRS; k++) {
  const a = (k / DIRS) * Math.PI * 2;
  dirCos[k] = Math.cos(a);
  dirSin[k] = Math.sin(a);
}
const RADII = [0.35, 0.75, 1.35, 2.2, 3.4, 5.0];

for (let iz = 0; iz < GRID; iz++) {
  const z = -HALF + iz * cellSize;
  const zm = Math.max(0, iz - 1), zp = Math.min(SEG, iz + 1);
  for (let ix = 0; ix < GRID; ix++) {
    const x = -HALF + ix * cellSize;
    const xm = Math.max(0, ix - 1), xp = Math.min(SEG, ix + 1);
    const i = iz * GRID + ix;
    const h0 = hFloat[i];

    // normal Y from central differences
    const dhdx = (hFloat[iz * GRID + xp] - hFloat[iz * GRID + xm]) / ((xp - xm) * cellSize);
    const dhdz = (hFloat[zp * GRID + ix] - hFloat[zm * GRID + ix]) / ((zp - zm) * cellSize);
    nrmY[i] = 1 / Math.hypot(dhdx, 1, dhdz);

    // 16-direction horizon AO
    let occ = 0;
    for (let k = 0; k < DIRS; k++) {
      let maxSin = 0;
      const dx = dirCos[k], dz = dirSin[k];
      for (let rIdx = 0; rIdx < RADII.length; rIdx++) {
        const r = RADII[rIdx];
        const sx = x + dx * r, sz = z + dz * r;
        if (sx < -HALF || sx > HALF || sz < -HALF || sz > HALF) continue;
        const dh = sampleGridH(sx, sz) - h0;
        if (dh > 0) {
          const sinAngle = dh / Math.hypot(dh, r);
          if (sinAngle > maxSin) maxSin = sinAngle;
        }
      }
      occ += maxSin;
    }
    const ao = clamp(1 - (occ / DIRS) * 1.15, 0.22, 1.0);
    aoU8[i] = Math.round(ao * 255);
  }
}

/* ---------------- 3. Bake splat weights, base albedo RGB & snow/landuse meta ---------------- */
const pal = {
  snow: hexToRgb01(0xf2f5f8),
  rock: hexToRgb01(0x69645e),
  rock2: hexToRgb01(0x888175),
  forest: hexToRgb01(0x364d2c),
  alpine: hexToRgb01(0x697648),
  grass: hexToRgb01(0x6b7f3e),
  dry: hexToRgb01(0x948d56),
  sand: hexToRgb01(0xbaa77c),
  wheat: hexToRgb01(0xc4a554),
  green: hexToRgb01(0x557c33),
  fallow: hexToRgb01(0x6e5641),
  young: hexToRgb01(0x7c9c4e),
  canola: hexToRgb01(0xcfbb3d),
  hedge: hexToRgb01(0x304d28),
  lush: hexToRgb01(0x3f6935),
  town: hexToRgb01(0x8e8c81),
  pivot: hexToRgb01(0x4a8e38),
};
const fieldCols = [pal.wheat, pal.green, pal.fallow, pal.young, pal.canola];

const splatU8 = new Uint8Array(NV * 4);  // R: rock, G: grass/forest, B: soil/farm, A: sand/shore
const colorU8 = new Uint8Array(NV * 3);  // sRGB base albedo tint
const metaU8 = new Uint8Array(NV * 2);   // [0]: snowHeight quantized, [1]: landuse bitmask

for (let iz = 0; iz < GRID; iz++) {
  const z = -HALF + iz * cellSize;
  for (let ix = 0; ix < GRID; ix++) {
    const x = -HALF + ix * cellSize;
    const i = iz * GRID + ix;
    const y = hFloat[i];
    const slope = 1 - nrmY[i];
    const s = mtn(x, z);
    const d = dMinArr[i];
    const n1 = fbm(x * 0.7, z * 0.7, 4);

    // Base splat weights
    let wRock = sstep(0.18, 0.45, slope) + sstep(8.4, 11.2, y) * 0.75 * s;
    let wSand = 0;
    let wSoil = 0;
    let wGrass = 1;

    let col;
    let flags = 0;
    if (slope > 0.42) {
      col = mix3(pal.rock, pal.rock2, n1);
      wRock = 1;
    } else if (s > 0.07) {
      col = mix3(pal.forest, pal.alpine, sstep(6.5, 9.5, y) * 0.9);
      col = mix3(col, pal.rock2, sstep(9, 11.5, y) * 0.8);
    } else {
      col = mix3(pal.grass, pal.dry, n1 * 0.7);
    }

    const f = field(x, z);
    if (f && slope < 0.2) {
      col = mul3(fieldCols[f.type], 0.86 + 0.2 * (f.row < 0.25 ? 1 : 0) + n1 * 0.08);
      if (f.edge < 0.16) {
        col = [...pal.hedge];
      } else {
        if (f.type === 2) { flags |= 8; wSoil = 1; }
        else { flags |= 1; wSoil = 0.55; }
      }
    }

    const dp = Math.hypot(x - PIV.x, z - PIV.z);
    if (dp < PIV.r) {
      col = mul3(pal.pivot, 0.85 + 0.25 * (((Math.atan2(z - PIV.z, x - PIV.x) + 7) % 0.5) < 0.25 ? 1 : 0));
      flags |= 3; // field + pivot
      wSoil = 0.35;
    }
    if (Math.hypot(x - VIL.x, z - VIL.z) < VIL.r - 0.4) {
      col = mix3(col, pal.town, 0.55);
      wSoil = Math.max(wSoil, 0.45);
    }
    if (Math.abs(x - SOL.x) < SOL.w && Math.abs(z - SOL.z) < SOL.d) {
      col = mul3(pal.dry, 0.86);
      wSoil = Math.max(wSoil, 0.6);
    }
    const dw = Math.hypot(x - WC.x, z - WC.z);
    if (dw < WR + 1.6) {
      col = mix3(col, pal.lush, 0.8);
      flags |= 4;
      if (dw < WR + 0.35) wSand = Math.max(wSand, 0.45);
    }
    const dl = Math.hypot(x - RC.x, z - RC.z);
    if (dl < RR + 0.9 && y < WL + 0.55) {
      const k = sstep(WL + 0.55, WL - 0.1, y);
      col = mix3(col, pal.sand, k * 0.65);
      wSand = Math.max(wSand, k * 0.9);
    }
    const vw = 0.9 + (1 - s) * 0.3;
    if (d < vw + 0.5) {
      const k = sstep(vw + 0.5, vw - 0.1, d);
      col = mix3(col, pal.sand, k * 0.85);
      wSand = Math.max(wSand, k);
    }

    const grain = 0.92 + 0.16 * hash(x * 3, z * 3);
    colorU8[i * 3] = Math.round(clamp(col[0] * grain, 0, 1) * 255);
    colorU8[i * 3 + 1] = Math.round(clamp(col[1] * grain, 0, 1) * 255);
    colorU8[i * 3 + 2] = Math.round(clamp(col[2] * grain, 0, 1) * 255);

    // Normalize splat weights so R+G+B+A = 255
    wRock = clamp(wRock, 0, 1);
    wSand = clamp(wSand, 0, 1);
    wSoil = clamp(wSoil, 0, 1);
    wGrass = clamp(1 - wRock * 0.85 - wSand * 0.85 - wSoil * 0.5, 0.05, 1);
    const wSum = wRock + wGrass + wSoil + wSand || 1;
    splatU8[i * 4] = Math.round((wRock / wSum) * 255);
    splatU8[i * 4 + 1] = Math.round((wGrass / wSum) * 255);
    splatU8[i * 4 + 2] = Math.round((wSoil / wSum) * 255);
    splatU8[i * 4 + 3] = Math.round((wSand / wSum) * 255);

    // Snow height: range [-2, 16] mapped to [0, 255]; 0 = never snows
    const snowH = slope < 0.62 ? y + (n1 - 0.5) * 2.2 : -2;
    metaU8[i * 2] = Math.round(clamp((snowH + 2) / 18, 0, 1) * 255);
    metaU8[i * 2 + 1] = flags;
  }
}

/* ---------------- 4. Placement lists (strictly cleared of overlaps) ---------------- */
const phX = dP[0] + dT[0] * 1.7 + dN[0] * 2.1;
const phZ = dP[1] + dT[1] * 1.7 + dN[1] * 2.1;
const phY = sampleGridH(phX, phZ);

const clearOfStructures = (x, z) =>
  tSites.some(([a, b]) => Math.hypot(x - a, z - b) < 1.35) ||
  Math.hypot(x - phX, z - phZ) < 1.65 ||
  Math.hypot(x - dP[0], z - dP[1]) < 1.55 ||
  (Math.abs(x - SOL.x) < SOL.w + 1.15 && Math.abs(z - SOL.z) < SOL.d + 1.15);

// Conifers: up to 2200 well-spaced mountain trees (Fisher-Yates shuffled so subsets remain uniform!)
const conifers = [];
const coniferGrid = new Set();
for (let attempt = 0; attempt < 26000 && conifers.length < 2200; attempt++) {
  const x = (rnd() - 0.5) * 34.8;
  const z = (rnd() - 0.5) * 34.8;
  const s = mtn(x, z);
  if (s < 0.06 || clearOfStructures(x, z)) continue;
  const h = sampleGridH(x, z);
  if (h > 9.35 || rnd() < sstep(6.6, 9.35, h)) continue;
  if (Math.hypot(x - RC.x, z - RC.z) < RR + 3 && h < WL + 0.35) continue;
  const [d] = near(x, z);
  if (d < 1.05) continue;
  const e = 0.35;
  const sl = Math.abs(sampleGridH(x + e, z) - h) + Math.abs(sampleGridH(x, z + e) - h);
  if (sl > 0.48) continue;
  // Minimum spacing via grid hash (~0.42m)
  const gx = Math.round(x * 2.3), gz = Math.round(z * 2.3);
  const key = (gx + 100) * 300 + (gz + 100);
  if (coniferGrid.has(key)) continue;
  coniferGrid.add(key);
  const rgb = hslToRgb01(0.28 + rnd() * 0.07, 0.34, 0.14 + rnd() * 0.09);
  conifers.push([x, h - 0.04, z, 0.36 + rnd() * 0.34, rnd() * Math.PI * 2, rgb[0], rgb[1], rgb[2]]);
}

// Broadleaf: up to 520 riparian, wetland, hedgerow, and village trees
const broadleaf = [];
const broadGrid = new Set();
for (let attempt = 0; attempt < 9000 && broadleaf.length < 520; attempt++) {
  const x = (rnd() - 0.5) * 34.5;
  const z = (rnd() - 0.5) * 34.5;
  if (mtn(x, z) > 0.11 || clearOfStructures(x, z)) continue;
  const [d] = near(x, z);
  const dw = Math.hypot(x - WC.x, z - WC.z);
  const f = field(x, z);
  const dv = Math.hypot(x - VIL.x, z - VIL.z);
  const ok =
    (d > 1.25 && d < 2.25 && rnd() < 0.55) ||
    (dw > WR + 0.55 && dw < WR + 2.3 && rnd() < 0.85) ||
    (f && f.edge < 0.14 && rnd() < 0.55) ||
    (dv < VIL.r && rnd() < 0.25) ||
    (!f && d > 2.1 && dv > VIL.r && rnd() < 0.14);
  if (!ok || Math.hypot(x - PIV.x, z - PIV.z) < PIV.r + 0.35) continue;
  const h = sampleGridH(x, z);
  if (h < WLV + 0.15) continue;
  const gx = Math.round(x * 1.9), gz = Math.round(z * 1.9);
  const key = (gx + 100) * 300 + (gz + 100);
  if (broadGrid.has(key)) continue;
  broadGrid.add(key);
  const rgb = hslToRgb01(0.22 + rnd() * 0.08, 0.38, 0.21 + rnd() * 0.11);
  broadleaf.push([x, h - 0.02, z, 0.24 + rnd() * 0.18, 0.28 + rnd() * 0.20, rnd() * Math.PI * 2, rgb[0], rgb[1], rgb[2]]);
}

// Crops (wheat & canola tufts), shuffled uniformly so lower tiers keep even field density
const cropAll = [];
for (let x = -17; x <= 17; x += 0.34) {
  for (let z = -17; z <= 17; z += 0.34) {
    const jx = x + (hash(x, z) - 0.5) * 0.16;
    const jz = z + (hash(z, x) - 0.5) * 0.16;
    const f = field(jx, jz);
    if (!f || f.edge < 0.22 || (f.type !== 0 && f.type !== 4)) continue;
    cropAll.push([jx, sampleGridH(jx, jz), jz, 0.8 + hash(z, x) * 0.45, f.type === 4 ? 1 : 0]);
  }
}
for (let i = cropAll.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  const tmp = cropAll[i]; cropAll[i] = cropAll[j]; cropAll[j] = tmp;
}
const crops = cropAll.slice(0, 1600);

// Village houses (non-overlapping cottages inside VIL circle)
const houses = [];
for (let i = 0; i < 200 && houses.length < 62; i++) {
  const a = rnd() * Math.PI * 2;
  const r = Math.sqrt(rnd()) * (VIL.r - 0.55);
  const x = VIL.x + Math.cos(a) * r;
  const z = VIL.z + Math.sin(a) * r;
  if (houses.some((h) => Math.hypot(h[0] - x, h[2] - z) < 0.48)) continue;
  const y = sampleGridH(x, z);
  const ry = Math.round(rnd() * 3) * 0.5 + 0.3;
  const w = 0.28 + rnd() * 0.14;
  const hh = 0.18 + rnd() * 0.14;
  houses.push([x, y, z, w, hh, 0.28 + rnd() * 0.08, ry, i % 4]);
}

// Reeds around the wetland perimeter
const reeds = [];
for (let i = 0; i < 1600 && reeds.length < 520; i++) {
  const a = rnd() * Math.PI * 2;
  const r = WR - 0.45 + rnd() * 1.45;
  const x = WC.x + Math.cos(a) * r;
  const z = WC.z + Math.sin(a) * r;
  const h = sampleGridH(x, z);
  if (h < WLV - 0.22 || h > WLV + 0.38 || near(x, z)[0] < 0.72) continue;
  const rgb = hslToRgb01(0.21 + rnd() * 0.07, 0.42, 0.22 + rnd() * 0.12);
  reeds.push([x, Math.max(h - 0.03, WLV - 0.06), z, 0.4 + rnd() * 0.38, rnd() * Math.PI * 2, rgb[0], rgb[1], rgb[2]]);
}

// Vapour origins (reservoir + wetland + fields)
const vapour = [];
for (let i = 0; i < 65; i++) {
  const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * RR * 0.75;
  const x = RC.x + Math.cos(a) * r - 0.6, z = RC.z + Math.sin(a) * r - 0.6;
  if (sampleGridH(x, z) < WL && (x - dP[0]) * dT[0] + (z - dP[1]) * dT[1] < -0.3) {
    vapour.push([x, WL, z, rnd()]);
  }
}
for (let i = 0; i < 35; i++) {
  const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * WR * 0.85;
  vapour.push([WC.x + Math.cos(a) * r, WLV, WC.z + Math.sin(a) * r, rnd()]);
}
for (let i = 0; i < 140 && crops.length; i++) {
  const w = crops[Math.floor(rnd() * crops.length)];
  vapour.push([w[0], w[1] + 0.3, w[2], rnd()]);
}

/* ---------------- 5. Clean non-clipping water geometry data ---------------- */
// Upstream river stops cleanly where it enters the reservoir basin (behind WL water plane)
const upRiver = [];
for (let i = 0; i < iDam; i++) {
  const p = rpts[i];
  const u = i / RP;
  const y = bed(u) + 0.16;
  const dl = Math.hypot(p[0] - RC.x, p[1] - RC.z);
  // Stop once comfortably submerged inside the reservoir rim so no ribbon pokes over the lake
  if (y < WL - 0.12 && dl < RR + 0.8) break;
  upRiver.push([+p[0].toFixed(3), +y.toFixed(3), +p[1].toFixed(3), +u.toFixed(4)]);
}
// Extend one submerged point to blend seamlessly under lake surface
if (upRiver.length > 0 && upRiver.length < iDam) {
  const p = rpts[Math.min(iDam - 2, upRiver.length + 2)];
  upRiver.push([+p[0].toFixed(3), +(WL - 0.08).toFixed(3), +p[1].toFixed(3), +(Math.min(iDam - 2, upRiver.length + 2) / RP).toFixed(4)]);
}

// Downstream river A: dam tailwater -> wetland inlet shoreline (stops cleanly at wetland!)
const dnRiverA = [];
let wetExitIdx = RP;
for (let i = iDam + 4; i <= RP; i++) {
  const p = rpts[i];
  const u = i / RP;
  const y = bed(u) + 0.16;
  const dw = Math.hypot(p[0] - WC.x, p[1] - WC.z);
  if (dw < WR + 0.15) {
    // One tucked point under wetland edge for seamless join
    dnRiverA.push([+p[0].toFixed(3), +(WLV - 0.02).toFixed(3), +p[1].toFixed(3), +u.toFixed(4)]);
    break;
  }
  dnRiverA.push([+p[0].toFixed(3), +y.toFixed(3), +p[1].toFixed(3), +u.toFixed(4)]);
}

// Downstream river B: wetland outlet shoreline -> diorama front edge (no overlap across wetland!)
const dnRiverB = [];
for (let i = iDam + 4; i <= RP; i++) {
  const p = rpts[i];
  const u = i / RP;
  const dw = Math.hypot(p[0] - WC.x, p[1] - WC.z);
  const pastWet = (p[0] - WC.x) * 0.72 + (p[1] - WC.z) * 0.69 > 0;
  if (pastWet && dw >= WR - 0.35) {
    if (wetExitIdx === RP) wetExitIdx = i;
    const y = Math.min(WLV - 0.01, bed(u) + 0.16);
    // Clip river exactly at the diorama edge (HALF) so it doesn't float outside the cut block
    const rx = clamp(p[0], -HALF, HALF), rz = clamp(p[1], -HALF, HALF);
    dnRiverB.push([+rx.toFixed(3), +Math.max(0.45, y).toFixed(3), +rz.toFixed(3), +u.toFixed(4)]);
    if (Math.abs(p[0]) >= HALF || Math.abs(p[1]) >= HALF) break;
  }
}

// Irrigation canal from river to pivot field
const cA = rpts[Math.round(RP * 0.56)];
const canal = [];
for (let i = 0; i <= 40; i++) {
  const u = i / 40;
  const x = lerp(cA[0], PIV.x + 1.2, u) + Math.sin(u * Math.PI) * -1.2;
  const z = lerp(cA[1], PIV.z - 1.8, u);
  canal.push([+x.toFixed(3), +(sampleGridH(x, z) + 0.07).toFixed(3), +z.toFixed(3), +u.toFixed(4)]);
}

// Solar panels (9x6 grid grounded to terrain)
const solar = [];
for (let i = 0; i < 9; i++) {
  for (let j = 0; j < 6; j++) {
    const x = SOL.x - SOL.w + 0.5 + (i * (SOL.w * 2 - 1)) / 8;
    const z = SOL.z - SOL.d + 0.4 + (j * (SOL.d * 2 - 0.8)) / 5;
    solar.push([+x.toFixed(3), +sampleGridH(x, z).toFixed(3), +z.toFixed(3)]);
  }
}

// Pylons & power-line wires (sampled evenly for GPU pulse shader!)
const pylons = [];
for (let i = 0; i <= 6; i++) {
  const u = i / 6;
  const x = lerp(phX + 0.6, VIL.x - 1.6, u);
  const z = lerp(phZ - 0.5, VIL.z + 1.2, u) - Math.sin(u * Math.PI) * 1.5;
  pylons.push([+x.toFixed(3), +sampleGridH(x, z).toFixed(3), +z.toFixed(3)]);
}
const pdir = Math.atan2(pylons[6][0] - pylons[0][0], pylons[6][2] - pylons[0][2]);
const ox = Math.cos(pdir) * 0.42, oz = -Math.sin(pdir) * 0.42;
const wires = [1, -1].map((sgn) => {
  const line = [];
  for (let i = 0; i < pylons.length - 1; i++) {
    for (let k = 0; k < 10; k++) {
      const u = k / 10;
      const a = pylons[i], b = pylons[i + 1];
      line.push([
        +(lerp(a[0], b[0], u) + ox * sgn).toFixed(3),
        +(lerp(a[1], b[1], u) + 2.0 - Math.sin(u * Math.PI) * 0.28).toFixed(3),
        +(lerp(a[2], b[2], u) + oz * sgn).toFixed(3),
      ]);
    }
  }
  const last = pylons[pylons.length - 1];
  line.push([+(last[0] + ox * sgn).toFixed(3), +(last[1] + 2.0).toFixed(3), +(last[2] + oz * sgn).toFixed(3)]);
  return line;
});

// Wind turbine bases
const turbines = tSites.map(([x, z]) => [x, +(sampleGridH(x, z) - 0.1).toFixed(3), z]);

// Perimeter cutaway heights (4 sides × GRID vertices)
const sideSpecs = [
  [-HALF, -HALF, 1, 0, 0.62],
  [HALF, -HALF, 0, 1, 1.0],
  [HALF, HALF, -1, 0, 0.9],
  [-HALF, HALF, 0, -1, 0.55],
];
const sideHeightsI16 = new Int16Array(sideSpecs.length * GRID);
sideSpecs.forEach(([x0, z0, dx, dz], si) => {
  for (let i = 0; i < GRID; i++) {
    const x = x0 + dx * (i * cellSize);
    const z = z0 + dz * (i * cellSize);
    sideHeightsI16[si * GRID + i] = clamp(Math.round(sampleGridH(x, z) * 1000), -32767, 32767);
  }
});

// Label anchors (precomputed terrain heights)
const at = (x, z, up) => [+x.toFixed(3), +(sampleGridH(x, z) + up).toFixed(3), +z.toFixed(3)];
const labels = [
  { text: 'Rain and snow', pos: [-11, 18.2, -12], color: '#cfe8ff', ch: [0, 1] },
  { text: 'Snowpack', pos: at(-14.5, -14.5, 1.2), color: '#ffffff', ch: [1] },
  { text: 'CO₂', pos: null, color: '#f08a80', ch: [1] },
  { text: 'Reservoir', pos: [+(RC.x - 0.5).toFixed(3), +(WL + 1.3).toFixed(3), +(RC.z - 0.5).toFixed(3)], color: '#7cc4f5', ch: [0, 2] },
  { text: 'Dam and hydropower', pos: [+dP[0].toFixed(3), +(damTop + 0.9).toFixed(3), +dP[1].toFixed(3)], color: '#f3a15f', ch: [2, 4] },
  { text: 'Aquifer', pos: [7, -1.2, 18], color: '#7cc4f5', ch: [0, 2] },
  { text: 'Irrigated fields', pos: at(5.5, -3, 1.2), color: '#e8c95a', ch: [0, 3] },
  { text: 'Centre pivot', pos: at(PIV.x, PIV.z, 1.3), color: '#9fd66a', ch: [3] },
  { text: 'Village', pos: at(VIL.x, VIL.z, 1.9), color: '#f0e6d2', ch: [0, 3, 4] },
  { text: 'Wind', pos: at(-14, 3.2, 4.2), color: '#f3a15f', ch: [0, 4] },
  { text: 'Solar', pos: at(SOL.x, SOL.z, 1.1), color: '#f3a15f', ch: [4] },
  { text: 'Grid', pos: [pylons[3][0], +(pylons[3][1] + 2.9).toFixed(3), pylons[3][2]], color: '#ffb057', ch: [4] },
  { text: 'Wetland', pos: [WC.x, +(WLV + 1.5).toFixed(3), WC.z], color: '#8fd6a0', ch: [0, 5] },
  { text: 'Forest', pos: at(-3, -12.5, 2), color: '#8fd6a0', ch: [5] },
];

// Pack placement arrays compactly (Int16/Uint8) to keep total page weight well under 4 MB
const clampByte = (x) => clamp(Math.round(x), 0, 255);
const packPlacement = (rows, spec) => {
  const posI16 = new Int16Array(rows.length * 3); // x, y, z * 200
  const dataU8 = new Uint8Array(rows.length * spec.bytes);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    posI16[i * 3] = clamp(Math.round(r[0] * 200), -32767, 32767);
    posI16[i * 3 + 1] = clamp(Math.round(r[1] * 200), -32767, 32767);
    posI16[i * 3 + 2] = clamp(Math.round(r[2] * 200), -32767, 32767);
    spec.write(r, dataU8, i * spec.bytes);
  }
  return { posI16, dataU8 };
};
const conPack = packPlacement(conifers, {
  bytes: 5, // scale(0..2), ry(0..2pi), r, g, b
  write: (r, a, o) => {
    a[o] = clampByte((r[3] / 1.5) * 255);
    a[o + 1] = clampByte((r[4] / (Math.PI * 2)) * 255);
    a[o + 2] = clampByte(r[5] * 255);
    a[o + 3] = clampByte(r[6] * 255);
    a[o + 4] = clampByte(r[7] * 255);
  },
});
const broadPack = packPlacement(broadleaf, {
  bytes: 6, // sx, sy, ry, r, g, b
  write: (r, a, o) => {
    a[o] = clampByte((r[3] / 1.2) * 255);
    a[o + 1] = clampByte((r[4] / 1.2) * 255);
    a[o + 2] = clampByte((r[5] / (Math.PI * 2)) * 255);
    a[o + 3] = clampByte(r[6] * 255);
    a[o + 4] = clampByte(r[7] * 255);
    a[o + 5] = clampByte(r[8] * 255);
  },
});
const cropPack = packPlacement(crops, {
  bytes: 2, // scale, type
  write: (r, a, o) => {
    a[o] = clampByte((r[3] / 2.0) * 255);
    a[o + 1] = r[4] ? 255 : 0;
  },
});
const housePack = packPlacement(houses, {
  bytes: 5, // w, hh, d, ry, variant
  write: (r, a, o) => {
    a[o] = clampByte(r[3] * 255);
    a[o + 1] = clampByte(r[4] * 255);
    a[o + 2] = clampByte(r[5] * 255);
    a[o + 3] = clampByte((r[6] / (Math.PI * 2)) * 255);
    a[o + 4] = r[7] & 255;
  },
});
const reedPack = packPlacement(reeds, {
  bytes: 5, // scale, ry, r, g, b
  write: (r, a, o) => {
    a[o] = clampByte((r[3] / 1.5) * 255);
    a[o + 1] = clampByte((r[4] / (Math.PI * 2)) * 255);
    a[o + 2] = clampByte(r[5] * 255);
    a[o + 3] = clampByte(r[6] * 255);
    a[o + 4] = clampByte(r[7] * 255);
  },
});
const vapPack = packPlacement(vapour, {
  bytes: 1, // seed
  write: (r, a, o) => { a[o] = clampByte(r[3] * 255); },
});

/* ---------------- 6. Write aligned binary buffer + JSON metadata ---------------- */
const chunks = [];
const layout = {};
let offset = 0;
function append(name, typedArr) {
  // 4-byte align every chunk
  const pad = (4 - (offset % 4)) % 4;
  if (pad) {
    chunks.push(Buffer.alloc(pad));
    offset += pad;
  }
  const buf = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
  layout[name] = { offset, byteLength: buf.byteLength, length: typedArr.length };
  chunks.push(buf);
  offset += buf.byteLength;
}

append('heightsI16', heightsI16);
append('aoU8', aoU8);
append('splatU8', splatU8);
append('colorU8', colorU8);
append('metaU8', metaU8);
append('sideHeightsI16', sideHeightsI16);
append('conPosI16', conPack.posI16);
append('conDataU8', conPack.dataU8);
append('broadPosI16', broadPack.posI16);
append('broadDataU8', broadPack.dataU8);
append('cropPosI16', cropPack.posI16);
append('cropDataU8', cropPack.dataU8);
append('housePosI16', housePack.posI16);
append('houseDataU8', housePack.dataU8);
append('reedPosI16', reedPack.posI16);
append('reedDataU8', reedPack.dataU8);
append('vapPosI16', vapPack.posI16);
append('vapDataU8', vapPack.dataU8);

const binBuf = Buffer.concat(chunks);
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'basin-data.bin'), binBuf);

const fx = PIV.x + 3.6, fz = PIV.z - 0.6;
const meta = {
  version: 1,
  half: HALF,
  grid: GRID,
  bot: BOT,
  binBytes: binBuf.byteLength,
  layout,
  counts: {
    conifers: conifers.length,
    broadleaf: broadleaf.length,
    crops: crops.length,
    houses: houses.length,
    reeds: reeds.length,
    vapour: vapour.length,
  },
  reservoir: { x: RC.x, z: RC.z, r: RR, waterLevel: WL },
  wetland: { x: WC.x, z: WC.z, r: WR, waterLevel: +WLV.toFixed(3) },
  dam: {
    x: +dP[0].toFixed(3),
    z: +dP[1].toFixed(3),
    tx: +dT[0].toFixed(4),
    tz: +dT[1].toFixed(4),
    nx: +dN[0].toFixed(4),
    nz: +dN[1].toFixed(4),
    base: +damBase.toFixed(3),
    top: +damTop.toFixed(3),
  },
  powerhouse: { x: +phX.toFixed(3), y: +phY.toFixed(3), z: +phZ.toFixed(3) },
  pivot: { x: PIV.x, y: +sampleGridH(PIV.x, PIV.z).toFixed(3), z: PIV.z, r: PIV.r },
  farm: { x: +fx.toFixed(3), y: +sampleGridH(fx, fz).toFixed(3), z: +fz.toFixed(3) },
  village: { x: VIL.x, z: VIL.z, r: VIL.r, towerY: +sampleGridH(VIL.x + 0.3, VIL.z + 0.2).toFixed(3) },
  solar,
  turbines,
  pylons,
  pdir: +pdir.toFixed(4),
  wires,
  upRiver,
  dnRiverA,
  dnRiverB,
  canal,
  labels,
};
fs.writeFileSync(path.join(OUT_DIR, 'basin-meta.json'), JSON.stringify(meta));

const dt = (performance.now() - t0).toFixed(1);
console.log(
  `Baked basin-data.bin (${(binBuf.byteLength / 1024).toFixed(1)} KiB) + basin-meta.json ` +
  `(${(Buffer.byteLength(JSON.stringify(meta)) / 1024).toFixed(1)} KiB) in ${dt} ms`
);
console.log('Counts:', meta.counts);
