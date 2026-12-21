#!/usr/bin/env node
/**
 * Builds cohesive, museum-diorama-quality .glb hero & instanced assets and
 * compresses them with Meshopt + KTX/Quantization via @gltf-transform.
 *
 * Uses scratch tooling (never adds node_modules to the repo):
 *   NODE_PATH=<scratch>/asset-tools/node_modules node scripts/build-models.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'assets', 'models');
const SCRATCH_NM = 'file:///C:/Users/RouhollahD/.gemini/antigravity/brain/ce9f1c47-85e3-4f83-baca-fbdccc6d3293/scratch/asset-tools/node_modules';
const THREE_NM = 'C:/Users/RouhollahD/.gemini/antigravity/brain/ce9f1c47-85e3-4f83-baca-fbdccc6d3293/scratch/vendor-stage/node_modules/three/build/three.module.js';

const { Document, NodeIO } = await import(`${SCRATCH_NM}/@gltf-transform/core/dist/index.js`);
const { KHRMeshQuantization, EXTMeshoptCompression } = await import(`${SCRATCH_NM}/@gltf-transform/extensions/dist/index.js`);
const { quantize, meshopt, dedup, prune } = await import(`${SCRATCH_NM}/@gltf-transform/functions/dist/index.js`);
const { MeshoptEncoder } = await import(`${SCRATCH_NM}/meshoptimizer/meshopt_encoder.js`);
await MeshoptEncoder.ready;

/* ---------------- Minimal geometry builder helpers ---------------- */
class Geo {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.idx = [];
  }
  get vcount() { return this.pos.length / 3; }

  addTri(ax, ay, az, bx, by, bz, cx, cy, cz, flat = true) {
    const base = this.vcount;
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    if (flat) {
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      this.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    }
    this.idx.push(base, base + 1, base + 2);
  }

  addQuad(a, b, c, d) {
    this.addTri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.addTri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
  }

  addBox(cx, cy, cz, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const xform = (x, y, z) => {
      // rz -> rx -> ry
      let px = x, py = y, pz = z;
      if (rz) { const c = Math.cos(rz), s = Math.sin(rz); [px, py] = [px * c - py * s, px * s + py * c]; }
      if (rx) { const c = Math.cos(rx), s = Math.sin(rx); [py, pz] = [py * c - pz * s, py * s + pz * c]; }
      if (ry) { const c = Math.cos(ry), s = Math.sin(ry); [px, pz] = [px * c + pz * s, -px * s + pz * c]; }
      return [px + cx, py + cy, pz + cz];
    };
    const p = [
      xform(-hx, -hy, -hz), xform(hx, -hy, -hz), xform(hx, hy, -hz), xform(-hx, hy, -hz),
      xform(-hx, -hy, hz), xform(hx, -hy, hz), xform(hx, hy, hz), xform(-hx, hy, hz),
    ];
    this.addQuad(p[4], p[5], p[6], p[7]); // +z
    this.addQuad(p[1], p[0], p[3], p[2]); // -z
    this.addQuad(p[5], p[1], p[2], p[6]); // +x
    this.addQuad(p[0], p[4], p[7], p[3]); // -x
    this.addQuad(p[7], p[6], p[2], p[3]); // +y
    this.addQuad(p[0], p[1], p[5], p[4]); // -y
  }

  addCyl(cx, y0, cz, rBot, rTop, height, segs = 8, capTop = true, capBot = false, twist = 0, wobble = 0) {
    const base = this.vcount;
    const rings = 2;
    for (let j = 0; j < rings; j++) {
      const y = j === 0 ? y0 : y0 + height;
      const r = j === 0 ? rBot : rTop;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2 + j * twist;
        const w = wobble ? 1 + wobble * Math.sin(a * 3 + j * 1.9 + cx * 5) : 1;
        const x = Math.cos(a) * r * w;
        const z = Math.sin(a) * r * w;
        this.pos.push(cx + x, y, cz + z);
        const slope = (rBot - rTop) / Math.max(0.01, height);
        const l = Math.hypot(Math.cos(a), slope, Math.sin(a)) || 1;
        this.nrm.push(Math.cos(a) / l, slope / l, Math.sin(a) / l);
      }
    }
    const stride = segs + 1;
    for (let i = 0; i < segs; i++) {
      const a = base + i, b = a + 1, c = base + stride + i, d = c + 1;
      this.idx.push(a, c, b, b, c, d);
    }
    if (capTop && rTop > 0.001) {
      const tc = this.vcount;
      this.pos.push(cx, y0 + height, cz);
      this.nrm.push(0, 1, 0);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2 + twist;
        const w = wobble ? 1 + wobble * Math.sin(a * 3 + 1.9 + cx * 5) : 1;
        this.pos.push(cx + Math.cos(a) * rTop * w, y0 + height, cz + Math.sin(a) * rTop * w);
        this.nrm.push(0, 1, 0);
      }
      for (let i = 0; i < segs; i++) this.idx.push(tc, tc + 1 + i + 1, tc + 1 + i);
    }
    if (capBot && rBot > 0.001) {
      const bc = this.vcount;
      this.pos.push(cx, y0, cz);
      this.nrm.push(0, -1, 0);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const w = wobble ? 1 + wobble * Math.sin(a * 3 + cx * 5) : 1;
        this.pos.push(cx + Math.cos(a) * rBot * w, y0, cz + Math.sin(a) * rBot * w);
        this.nrm.push(0, -1, 0);
      }
      for (let i = 0; i < segs; i++) this.idx.push(bc, bc + 1 + i, bc + 1 + i + 1);
    }
  }

  addIcoPuff(cx, cy, cz, rx, ry, rz, seed = 1) {
    // Low-poly sculpted organic foliage puff (displaced UV sphere, smooth normals)
    const lat = 4, lon = 7;
    const base = this.vcount;
    for (let j = 0; j <= lat; j++) {
      const v = j / lat;
      const phi = v * Math.PI;
      for (let i = 0; i <= lon; i++) {
        const u = i / lon;
        const theta = u * Math.PI * 2;
        const sx = Math.sin(phi) * Math.cos(theta);
        const sy = Math.cos(phi);
        const sz = Math.sin(phi) * Math.sin(theta);
        const disp = 0.86 + 0.22 * Math.sin(sx * 3.1 + seed) * Math.cos(sy * 2.7 - seed * 0.7) + 0.1 * Math.cos(sz * 4.3 + seed * 1.3);
        const px = sx * rx * disp, py = sy * ry * disp, pz = sz * rz * disp;
        this.pos.push(cx + px, cy + py, cz + pz);
        const l = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz)) || 1;
        this.nrm.push((px / (rx * rx)) / l, (py / (ry * ry)) / l, (pz / (rz * rz)) / l);
      }
    }
    const stride = lon + 1;
    for (let j = 0; j < lat; j++) {
      for (let i = 0; i < lon; i++) {
        const a = base + j * stride + i, b = a + 1, c = a + stride, d = c + 1;
        this.idx.push(a, c, b, b, c, d);
      }
    }
  }

  addGableRoof(cx, y0, cz, w, d, h, overhang = 0.06) {
    const hw = w / 2 + overhang, hd = d / 2 + overhang;
    const fl = [cx - hw, y0, cz + hd], fr = [cx + hw, y0, cz + hd];
    const bl = [cx - hw, y0, cz - hd], br = [cx + hw, y0, cz - hd];
    const ridgeF = [cx, y0 + h, cz + hd], ridgeB = [cx, y0 + h, cz - hd];
    this.addQuad(fl, ridgeF, ridgeB, bl); // left slope
    this.addQuad(fr, br, ridgeB, ridgeF); // right slope
    this.addTri(fl[0], fl[1], fl[2], fr[0], fr[1], fr[2], ridgeF[0], ridgeF[1], ridgeF[2]); // front gable
    this.addTri(br[0], br[1], br[2], bl[0], bl[1], bl[2], ridgeB[0], ridgeB[1], ridgeB[2]); // back gable
    this.addQuad(bl, fl, fr, br); // soffit underside
  }

  addHippedRoof(cx, y0, cz, w, d, h, overhang = 0.06) {
    const hw = w / 2 + overhang, hd = d / 2 + overhang;
    const rf = Math.max(0.05, Math.abs(hw - hd) * 0.65);
    const fl = [cx - hw, y0, cz + hd], fr = [cx + hw, y0, cz + hd];
    const bl = [cx - hw, y0, cz - hd], br = [cx + hw, y0, cz - hd];
    const rA = hw >= hd ? [cx - rf, y0 + h, cz] : [cx, y0 + h, cz - rf];
    const rB = hw >= hd ? [cx + rf, y0 + h, cz] : [cx, y0 + h, cz + rf];
    if (hw >= hd) {
      this.addQuad(fl, fr, rB, rA);
      this.addQuad(br, bl, rA, rB);
      this.addTri(fr[0], fr[1], fr[2], br[0], br[1], br[2], rB[0], rB[1], rB[2]);
      this.addTri(bl[0], bl[1], bl[2], fl[0], fl[1], fl[2], rA[0], rA[1], rA[2]);
    } else {
      this.addQuad(fr, br, rA, rB);
      this.addQuad(bl, fl, rB, rA);
      this.addTri(fl[0], fl[1], fl[2], fr[0], fr[1], fr[2], rB[0], rB[1], rB[2]);
      this.addTri(br[0], br[1], br[2], bl[0], bl[1], bl[2], rA[0], rA[1], rA[2]);
    }
    this.addQuad(bl, fl, fr, br);
  }
}

async function saveGlb(name, parts) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene('Scene');
  let tris = 0;

  for (const part of parts) {
    const mat = doc.createMaterial(part.name)
      .setBaseColorFactor([...(part.color || [1, 1, 1]), 1])
      .setRoughnessFactor(part.roughness ?? 0.85)
      .setMetallicFactor(part.metalness ?? 0.0);
    if (part.doubleSided) mat.setDoubleSided(true);

    const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(part.geo.pos)).setBuffer(buf);
    const nrm = doc.createAccessor().setType('VEC3').setArray(new Float32Array(part.geo.nrm)).setBuffer(buf);
    const idx = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(part.geo.idx)).setBuffer(buf);
    tris += part.geo.idx.length / 3;

    const prim = doc.createPrimitive().setMaterial(mat).setAttribute('POSITION', pos).setAttribute('NORMAL', nrm).setIndices(idx);
    const mesh = doc.createMesh(part.name).addPrimitive(prim);
    const node = doc.createNode(part.name).setMesh(mesh);
    if (part.translation) node.setTranslation(part.translation);
    scene.addChild(node);
  }

  doc.createExtension(KHRMeshQuantization);
  doc.createExtension(EXTMeshoptCompression).setRequired(true);

  await doc.transform(
    dedup(),
    prune(),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );

  const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const glb = await io.writeBinary(doc);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, `${name}.glb`);
  fs.writeFileSync(outPath, glb);
  console.log(`  ${name}.glb -> ${(glb.byteLength / 1024).toFixed(1)} KiB (${Math.round(tris)} tris)`);
  return glb.byteLength;
}

/* ---------------- 1. Alpine Spruce (pine.glb) ---------------- */
const pineCrown = new Geo();
// 5 staggered irregular bough whorls for natural alpine spruce silhouette
[
  [0.26, 0.44, 0.14, 0.42, 0.1, 0.13],
  [0.54, 0.36, 0.10, 0.40, 0.55, 0.12],
  [0.82, 0.29, 0.08, 0.38, 1.1, 0.11],
  [1.08, 0.21, 0.05, 0.35, 1.65, 0.10],
  [1.32, 0.14, 0.015, 0.34, 2.2, 0.08],
].forEach(([y0, rb, rt, h, tw, wob]) => {
  pineCrown.addCyl(0, y0, 0, rb, rt, h, 8, false, true, tw, wob);
});
const pineTrunk = new Geo();
pineTrunk.addCyl(0, 0, 0, 0.075, 0.032, 0.48, 6, false, false);

/* ---------------- 2. Deciduous Oak/Broadleaf (oak.glb) ---------------- */
const oakCrown = new Geo();
oakCrown.addIcoPuff(0.0, 1.18, 0.0, 0.72, 0.58, 0.68, 1.2);
oakCrown.addIcoPuff(0.42, 0.96, 0.18, 0.48, 0.40, 0.45, 2.7);
oakCrown.addIcoPuff(-0.34, 1.02, -0.22, 0.44, 0.38, 0.42, 4.1);
oakCrown.addIcoPuff(0.06, 1.48, -0.08, 0.40, 0.34, 0.38, 5.5);
const oakTrunk = new Geo();
oakTrunk.addCyl(0, 0, 0, 0.14, 0.07, 0.85, 6, false, false);

/* ---------------- 3. Village Cottages (house_a.glb, house_b.glb) ---------------- */
function makeHouse(hipped = false) {
  const wall = new Geo();
  wall.addBox(0, 0.52, 0, 1.0, 0.88, 1.0);
  const roof = new Geo();
  if (hipped) roof.addHippedRoof(0, 0.95, 0, 1.0, 1.0, 0.55, 0.08);
  else roof.addGableRoof(0, 0.95, 0, 1.0, 1.0, 0.58, 0.08);
  const detail = new Geo();
  // Stone plinth + chimney + subtle recessed dark windows
  detail.addBox(0, 0.07, 0, 1.04, 0.14, 1.04);
  detail.addBox(0.24, 1.32, -0.18, 0.14, 0.36, 0.14);
  // Front & back tiny windows
  detail.addBox(-0.24, 0.56, 0.505, 0.18, 0.22, 0.02);
  detail.addBox(0.24, 0.56, 0.505, 0.18, 0.22, 0.02);
  detail.addBox(0.0, 0.56, -0.505, 0.22, 0.22, 0.02);
  detail.addBox(0.505, 0.56, 0.0, 0.02, 0.22, 0.22);
  detail.addBox(-0.505, 0.56, 0.0, 0.02, 0.22, 0.22);
  return [
    { name: 'wall', geo: wall, color: [1, 1, 1], roughness: 0.88 },
    { name: 'roof', geo: roof, color: [1, 1, 1], roughness: 0.72 },
    { name: 'detail', geo: detail, color: [0.24, 0.26, 0.28], roughness: 0.85 },
  ];
}

/* ---------------- 4. Farm Complex: Timber Barn + Corrugated Silo (farm.glb) ---------------- */
const farmWall = new Geo();
farmWall.addBox(0, 0.28, 0, 0.96, 0.56, 0.64);
const farmRoof = new Geo();
farmRoof.addGableRoof(0, 0.55, 0, 0.96, 0.64, 0.34, 0.06);
const farmTrim = new Geo();
// Stone base, white barn door X-frame trim, hayloft window
farmTrim.addBox(0, 0.04, 0, 1.0, 0.08, 0.68);
farmTrim.addBox(-0.18, 0.22, 0.325, 0.28, 0.32, 0.02);
farmTrim.addBox(0.22, 0.24, 0.325, 0.14, 0.14, 0.02);
farmTrim.addBox(0.0, 0.44, 0.325, 0.16, 0.12, 0.02);
const farmSilo = new Geo();
farmSilo.addCyl(0.76, 0, 0.08, 0.21, 0.21, 0.95, 14, true, false);
farmSilo.addIcoPuff(0.76, 0.95, 0.08, 0.215, 0.18, 0.215, 0);
// Chute along silo side
farmSilo.addBox(0.56, 0.46, 0.08, 0.08, 0.82, 0.1);

/* ---------------- 5. Wind Turbine (turbine.glb) ---------------- */
const turbTower = new Geo();
// Base collar + sleek tapered mast + aerodynamic rounded nacelle
turbTower.addCyl(0, 0, 0, 0.14, 0.11, 0.14, 10, true, false);
turbTower.addCyl(0, 0.14, 0, 0.105, 0.048, 3.06, 12, true, false);
turbTower.addBox(0, 3.22, 0.04, 0.18, 0.18, 0.46);
turbTower.addCyl(0, 3.16, -0.18, 0.09, 0.05, 0.12, 8, true, false);
const turbRotor = new Geo();
// Nose cone hub + 3 tapered airfoil blades rotated 120° apart
turbRotor.addIcoPuff(0, 0, 0.04, 0.09, 0.09, 0.14, 0);
for (let k = 0; k < 3; k++) {
  const ang = k * ((Math.PI * 2) / 3);
  const c = Math.cos(ang), s = Math.sin(ang);
  const blade = new Geo();
  // Tapered airfoil cross-section from root to tip
  const bLen = 1.52;
  const x0 = -0.055, x1 = 0.035, tx0 = -0.014, tx1 = 0.014;
  blade.addBox(0, bLen * 0.28, 0.0, 0.095, bLen * 0.48, 0.024, 0, 0.18, 0);
  blade.addBox(0, bLen * 0.72, 0.0, 0.052, bLen * 0.48, 0.016, 0, 0.1, 0);
  blade.addBox(0, bLen * 0.96, 0.0, 0.024, bLen * 0.14, 0.010, 0, 0.05, 0);
  // Rotate blade around Z by ang
  for (let i = 0; i < blade.pos.length; i += 3) {
    const px = blade.pos[i], py = blade.pos[i + 1], pz = blade.pos[i + 2];
    turbRotor.pos.push(px * c - py * s, px * s + py * c, pz);
    const nx = blade.nrm[i], ny = blade.nrm[i + 1], nz = blade.nrm[i + 2];
    turbRotor.nrm.push(nx * c - ny * s, nx * s + ny * c, nz);
  }
  const offset = turbRotor.vcount - blade.vcount;
  for (const ix of blade.idx) turbRotor.idx.push(ix + offset);
}

/* ---------------- 6. Architectural Double-Curvature Arch Dam (dam.glb) ---------------- */
// Read basin-meta.json to fit dam accurately to canyon coordinates
const meta = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'data', 'basin-meta.json'), 'utf8'));
const damH = meta.dam.top - meta.dam.base;
const damConc = new Geo();
{
  const N = 40;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * 2 - 1, a1 = ((i + 1) / N) * 2 - 1;
    const c0 = 1 - a0 * a0, c1 = 1 - a1 * a1;
    const x0 = a0 * 3.9, z0 = -c0 * 0.95;
    const x1 = a1 * 3.9, z1 = -c1 * 0.95;
    // Double-curvature thick profile: crest, overhanging lip, curved belly, broad toe
    const p = (x, z, o, y) => [x, y, z + o];
    const fTop0 = p(x0, z0, 0.24, damH), bTop0 = p(x0, z0, -0.24, damH);
    const fMid0 = p(x0, z0, 0.42 + 0.12 * c0, damH * 0.55), bMid0 = p(x0, z0, -0.32, damH * 0.55);
    const fBot0 = p(x0, z0, 0.95, 0), bBot0 = p(x0, z0, -0.36, 0);

    const fTop1 = p(x1, z1, 0.24, damH), bTop1 = p(x1, z1, -0.24, damH);
    const fMid1 = p(x1, z1, 0.42 + 0.12 * c1, damH * 0.55), bMid1 = p(x1, z1, -0.32, damH * 0.55);
    const fBot1 = p(x1, z1, 0.95, 0), bBot1 = p(x1, z1, -0.36, 0);

    damConc.addQuad(bTop0, bTop1, fTop1, fTop0); // crest roadway
    damConc.addQuad(fTop0, fTop1, fMid1, fMid0); // upper downstream face
    damConc.addQuad(fMid0, fMid1, fBot1, fBot0); // lower downstream face
    damConc.addQuad(bMid0, bMid1, bTop1, bTop0); // upper upstream face
    damConc.addQuad(bBot0, bBot1, bMid1, bMid0); // lower upstream face
  }
  // Spillway dividing piers, chute walls, crest roadway parapet railings
  [-1.35, -0.45, 0.45, 1.35].forEach((px) => {
    const c = 1 - (px / 3.9) ** 2;
    damConc.addBox(px, damH + 0.18, -c * 0.95 + 0.04, 0.16, 0.36, 0.62);
    damConc.addBox(px, damH * 0.52, -c * 0.95 + 0.56, 0.11, damH * 0.94, 0.48, 0.16, 0, 0);
  });
  // Crest roadway parapet blocks
  for (let i = -8; i <= 8; i++) {
    const px = i * 0.42;
    if (Math.abs(px) < 1.45) continue;
    const c = 1 - (px / 3.9) ** 2;
    damConc.addBox(px, damH + 0.11, -c * 0.95 + 0.24, 0.36, 0.18, 0.08);
    damConc.addBox(px, damH + 0.11, -c * 0.95 - 0.24, 0.36, 0.18, 0.08);
  }
}
const damTrim = new Geo();
// Spillway dark radial gates & intake structure
[-0.9, 0.9].forEach((px) => {
  const c = 1 - (px / 3.9) ** 2;
  damTrim.addBox(px, damH - 0.12, -c * 0.95 + 0.22, 0.72, 0.28, 0.14);
});
// Service gallery bridge along crest
damTrim.addBox(0, damH + 0.34, -0.95 + 0.04, 3.0, 0.06, 0.28);

console.log('Building Meshopt-compressed .glb models...');
let totalBytes = 0;
totalBytes += await saveGlb('pine', [
  { name: 'crown', geo: pineCrown, color: [1, 1, 1], roughness: 0.86, doubleSided: true },
  { name: 'trunk', geo: pineTrunk, color: [0.30, 0.21, 0.14], roughness: 0.95 },
]);
totalBytes += await saveGlb('oak', [
  { name: 'crown', geo: oakCrown, color: [1, 1, 1], roughness: 0.84 },
  { name: 'trunk', geo: oakTrunk, color: [0.33, 0.24, 0.16], roughness: 0.95 },
]);
totalBytes += await saveGlb('house_a', makeHouse(false));
totalBytes += await saveGlb('house_b', makeHouse(true));
totalBytes += await saveGlb('farm', [
  { name: 'wall', geo: farmWall, color: [0.58, 0.16, 0.12], roughness: 0.82 },
  { name: 'roof', geo: farmRoof, color: [0.22, 0.18, 0.16], roughness: 0.76 },
  { name: 'trim', geo: farmTrim, color: [0.85, 0.82, 0.76], roughness: 0.8 },
  { name: 'silo', geo: farmSilo, color: [0.76, 0.79, 0.82], metalness: 0.65, roughness: 0.34 },
]);
totalBytes += await saveGlb('turbine', [
  { name: 'tower', geo: turbTower, color: [0.94, 0.95, 0.96], roughness: 0.42, metalness: 0.1 },
  { name: 'rotor', geo: turbRotor, color: [0.96, 0.97, 0.98], roughness: 0.38, metalness: 0.05, translation: [0, 3.22, 0.30] },
]);
totalBytes += await saveGlb('dam', [
  { name: 'concrete', geo: damConc, color: [0.64, 0.61, 0.56], roughness: 0.88, doubleSided: true },
  { name: 'trim', geo: damTrim, color: [0.24, 0.27, 0.30], roughness: 0.55, metalness: 0.45 },
]);
console.log(`Total .glb payload: ${(totalBytes / 1024).toFixed(1)} KiB`);
