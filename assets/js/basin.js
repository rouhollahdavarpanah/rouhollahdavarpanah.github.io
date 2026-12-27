/* Upgraded 3D river basin diorama (Phase 3: photoreal miniature diorama).
   - ES modules with local import map (Three.js 0.187.0, zero CDN, no build step)
   - Pre-baked heightfield, 16-dir horizon AO, splat map & compact placements
   - CC0 1k HDRI (Poly Haven) + AgX tone mapping + 5-material KTX2 PBR terrain splat
   - Meshopt-compressed .glb hero & instanced models (pine, oak, cottages, farm, turbine, dam)
   - 100% GPU-animated particles, clouds, CO2 molecules, crops, reeds & birds
   - pmndrs/postprocessing + N8AO + SMAA + tilt-shift DOF + selective bloom (High tier)
   - Progressive staged mount, 3-tier adaptive quality, dynamic DPR, render-on-demand */
import * as THREE from 'three';
import { GLTFLoader, KTX2Loader, RGBELoader, mergeGeometries } from 'three-addons';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.module.js';

const yieldFrame = () => new Promise((r) => requestAnimationFrame(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, u) => a + (b - a) * u;

/* ---------------- Adaptive quality tier detection ---------------- */
function detectTier(renderer, viewW) {
  const gl = renderer.getContext();
  let gpuStr = '';
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpuStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  } catch {}
  const forced = new URLSearchParams(location.search).get('tier');
  if (forced && TIER_CFG[forced]) return { name: forced, gpuStr };
  const isSoftware = /swiftshader|llvmpipe|software|warp/i.test(gpuStr);
  /* integrated and mobile GPUs: full post-processing costs more than it gives */
  const isIntegrated = /intel|uhd|iris|mali|adreno|powervr|apple gpu|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics/i.test(gpuStr) && !/arc\b|apple m\d/i.test(gpuStr);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const isPhone = viewW < 768;
  const isTablet = viewW >= 768 && viewW < 900;
  if (isSoftware || isPhone) return { name: 'low', gpuStr };
  if (isTablet || matchMedia('(pointer: coarse)').matches) return { name: 'medium', gpuStr };
  if (isIntegrated) return { name: 'medium', gpuStr };
  if (cores >= 4 && mem >= 4) return { name: 'high', gpuStr };
  return { name: 'medium', gpuStr };
}

const TIER_CFG = {
  high: {
    terrainStep: 1,
    shadowSize: 1024,
    maxConifers: 1261,
    maxBroadleaf: 498,
    maxCrops: 852,
    maxReeds: 520,
    cloudPuffs: 84,
    rainCount: 420,
    dprStart: 1.25,
    dprFloor: 0.8,
    targetMs: 18,
    postfx: true,
    useKtx2: true,
    maxPx: 1920,
  },
  medium: {
    terrainStep: 1,
    shadowSize: 1024,
    maxConifers: 920,
    maxBroadleaf: 340,
    maxCrops: 580,
    maxReeds: 320,
    cloudPuffs: 54,
    rainCount: 300,
    dprStart: 1.25,
    dprFloor: 0.75,
    targetMs: 22,
    postfx: false,
    useKtx2: true,
    maxPx: 1600,
  },
  low: {
    terrainStep: 2,
    shadowSize: 512,
    maxConifers: 360,
    maxBroadleaf: 160,
    maxCrops: 280,
    maxReeds: 140,
    cloudPuffs: 24,
    rainCount: 160,
    dprStart: 1.0,
    dprFloor: 0.75,
    targetMs: 32,
    postfx: false,
    useKtx2: false,
    maxPx: 1100,
  },
};
/* never render more than cfg.maxPx pixels across, whatever the screen and zoom */
const dprCap = (cfg, w) => Math.max(0.6, Math.min(devicePixelRatio || 1, cfg.dprStart, cfg.maxPx / Math.max(1, w)));

/* ---------------- Geometry helpers ---------------- */
function prepForMerge(g) {
  const out = g.index ? g.toNonIndexed() : g.clone();
  if (!out.attributes.normal) out.computeVertexNormals();
  if (out.attributes.uv) out.deleteAttribute('uv');
  return out;
}

function makeRibbonGeo(pts, widthAt, yOffset = 0) {
  const n = pts.length;
  const P = new Float32Array(n * 2 * 3);
  const U = new Float32Array(n * 2 * 2);
  const I = new Uint32Array(Math.max(0, n - 1) * 6);
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[Math.min(n - 1, i + 1)];
    const o = pts[Math.max(0, i - 1)];
    if (i > 0) dist += Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]);
    let tx = q[0] - o[0], tz = q[2] - o[2];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const w = widthAt(i / Math.max(1, n - 1), p);
    const y = p[1] + yOffset;
    const vi = i * 6;
    P[vi] = p[0] - tz * w; P[vi + 1] = y; P[vi + 2] = p[2] + tx * w;
    P[vi + 3] = p[0] + tz * w; P[vi + 4] = y; P[vi + 5] = p[2] - tx * w;
    const ui = i * 4;
    U[ui] = 0; U[ui + 1] = dist * 0.45;
    U[ui + 2] = 1; U[ui + 3] = dist * 0.45;
    if (i < n - 1) {
      const a = i * 2, ii = i * 6;
      I[ii] = a; I[ii + 1] = a + 2; I[ii + 2] = a + 1;
      I[ii + 3] = a + 1; I[ii + 4] = a + 2; I[ii + 5] = a + 3;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.computeVertexNormals();
  return g;
}

function toFloat32Attr(attr) {
  if (!attr || attr.array instanceof Float32Array) return attr;
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) {
    out[i * attr.itemSize] = attr.getX(i);
    if (attr.itemSize > 1) out[i * attr.itemSize + 1] = attr.getY(i);
    if (attr.itemSize > 2) out[i * attr.itemSize + 2] = attr.getZ(i);
    if (attr.itemSize > 3) out[i * attr.itemSize + 3] = attr.getW(i);
  }
  return new THREE.BufferAttribute(out, attr.itemSize);
}

function getMeshGeo(gltf, name) {
  gltf.scene.updateMatrixWorld(true);
  let found = null;
  gltf.scene.traverse((obj) => {
    if (!found && obj.isMesh && (obj.name === name || obj.parent?.name === name || obj.material?.name === name)) {
      const g = obj.geometry.clone();
      // Dequantize Int8/Int16 attributes to Float32 before applying node transforms!
      if (g.attributes.position) g.setAttribute('position', toFloat32Attr(g.attributes.position));
      if (g.attributes.normal) g.setAttribute('normal', toFloat32Attr(g.attributes.normal));
      g.applyMatrix4(obj.matrixWorld);
      g.computeBoundingSphere();
      found = g;
    }
  });
  return found;
}

function makeDummyTex(r, g, b) {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/* ---------------- Main async initializer ---------------- */
export async function initBasin({ canvas, story, tagBox, progress, setChapter, reduce }) {
  let stage = 'loading-data';
  let readyResolve;
  window.__basinReady = new Promise((r) => { readyResolve = r; });

  // Shared shader uniforms
  const uTime = { value: 0 };
  const uSnowline = { value: 9.6 };
  const uRich = { value: (425 - 280) / 520 };
  const uCropGrowth = { value: 1 + 0.3 * (1 - Math.exp(-(425 - 280) / 300)) };
  const uGs = { value: Math.max(0.2, 1.4 - (0.4 * 425) / 330) };
  const uTexReady = { value: 0.0 };
  const uRawLinear = { value: 0.0 }; // 1.0 when EffectComposer handles AgX + sRGB

  // Helper chunk appended to custom ShaderMaterials so they never double-tonemap
  const OUTPUT_CHUNK = `
    if (uRawLinear < 0.5) {
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;

  // Stage 1: fetch pre-baked terrain & compact placement buffer
  const [meta, buf] = await Promise.all([
    fetch('./assets/data/basin-meta.json?v=20261224').then((r) => r.json()),
    fetch('./assets/data/basin-data.bin?v=20261224').then((r) => r.arrayBuffer()),
  ]);

  const L = meta.layout;
  const heightsI16 = new Int16Array(buf, L.heightsI16.offset, L.heightsI16.length);
  const aoU8 = new Uint8Array(buf, L.aoU8.offset, L.aoU8.length);
  const splatU8 = new Uint8Array(buf, L.splatU8.offset, L.splatU8.length);
  const colorU8 = new Uint8Array(buf, L.colorU8.offset, L.colorU8.length);
  const metaU8 = new Uint8Array(buf, L.metaU8.offset, L.metaU8.length);
  const sideHeightsI16 = new Int16Array(buf, L.sideHeightsI16.offset, L.sideHeightsI16.length);
  const conPosI16 = new Int16Array(buf, L.conPosI16.offset, L.conPosI16.length);
  const conDataU8 = new Uint8Array(buf, L.conDataU8.offset, L.conDataU8.length);
  const broadPosI16 = new Int16Array(buf, L.broadPosI16.offset, L.broadPosI16.length);
  const broadDataU8 = new Uint8Array(buf, L.broadDataU8.offset, L.broadDataU8.length);
  const cropPosI16 = new Int16Array(buf, L.cropPosI16.offset, L.cropPosI16.length);
  const cropDataU8 = new Uint8Array(buf, L.cropDataU8.offset, L.cropDataU8.length);
  const housePosI16 = new Int16Array(buf, L.housePosI16.offset, L.housePosI16.length);
  const houseDataU8 = new Uint8Array(buf, L.houseDataU8.offset, L.houseDataU8.length);
  const reedPosI16 = new Int16Array(buf, L.reedPosI16.offset, L.reedPosI16.length);
  const reedDataU8 = new Uint8Array(buf, L.reedDataU8.offset, L.reedDataU8.length);
  const vapPosI16 = new Int16Array(buf, L.vapPosI16.offset, L.vapPosI16.length);
  const vapDataU8 = new Uint8Array(buf, L.vapDataU8.offset, L.vapDataU8.length);

  // Renderer, scene, camera & quality tier
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  let W = Math.max(1, canvas.clientWidth);
  let Hh = Math.max(1, canvas.clientHeight);
  const detected = detectTier(renderer, W);
  let tierName = detected.name;
  let cfg = TIER_CFG[tierName];
  let currentDpr = dprCap(cfg, W);

  /* start downloading the later assets now, in parallel with building the terrain */
  {
    const v = '?v=20261224', list = ['pine', 'oak', 'house_a', 'house_b', 'farm', 'turbine', 'dam'].map((n) => `./assets/models/${n}.glb${v}`);
    list.push(`./assets/env/kloppenheim_06_puresky_512.hdr${v}`);
    if (cfg.useKtx2) ['grass_diff', 'grass_nor', 'rock_diff', 'rock_nor', 'soil_diff', 'soil_nor', 'snow_diff', 'sand_diff'].forEach((n) => list.push(`./assets/textures/terrain/${n}.ktx2${v}`));
    list.forEach((href) => { const l = document.createElement('link'); l.rel = 'preload'; l.as = 'fetch'; l.crossOrigin = 'anonymous'; l.href = href; document.head.appendChild(l); });
  }

  renderer.setPixelRatio(currentDpr);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = tierName === 'low' ? THREE.PCFShadowMap : THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x133846, 0.0034);
  const cam = new THREE.PerspectiveCamera(38, W / Hh, 0.5, 360);

  // Subtle matching backdrop sphere (visible only when opaque EffectComposer runs)
  const bgDome = new THREE.Mesh(
    new THREE.SphereGeometry(220, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uRawLinear },
      vertexShader: `varying vec3 vD; void main() { vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uRawLinear; varying vec3 vD;
        void main() {
          vec3 deep = vec3(0.004, 0.014, 0.020);
          vec3 mid = vec3(0.014, 0.056, 0.082);
          vec3 hi = vec3(0.036, 0.145, 0.205);
          float h = clamp(vD.y * 0.8 + 0.32, 0.0, 1.0);
          float glow = pow(max(0.0, dot(vD, normalize(vec3(0.35, 0.45, -0.82)))), 2.5);
          vec3 col = mix(deep, mid, smoothstep(0.0, 0.72, h));
          col = mix(col, hi, glow * 0.65);
          gl_FragColor = vec4(col, 1.0);
          ${OUTPUT_CHUNK}
        }`,
    }),
  );
  bgDome.visible = false;
  scene.add(bgDome);

  // Soft daylight lighting (upgraded asynchronously with CC0 1k HDRI!)
  const hemi = new THREE.HemisphereLight(0xd2ebff, 0x544838, 0.48);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d4, 2.85);
  sun.position.set(22, 29, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 4, far: 80 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.045;
  scene.add(sun);

  // Deterministic RNG
  let seed = 17;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  // Fallback 1x1 textures for instant Stage-1 terrain render (swapped to KTX2 in Stage 5!)
  const tGrassDiff = { value: makeDummyTex(128, 128, 128) };
  const tGrassNor = { value: makeDummyTex(128, 128, 255) };
  const tRockDiff = { value: makeDummyTex(128, 128, 128) };
  const tRockNor = { value: makeDummyTex(128, 128, 255) };
  const tSoilDiff = { value: makeDummyTex(128, 128, 128) };
  const tSoilNor = { value: makeDummyTex(128, 128, 255) };
  const tSnowDiff = { value: makeDummyTex(235, 240, 246) };
  const tSandDiff = { value: makeDummyTex(180, 165, 130) };

  // Stage 1: Terrain mesh with pre-baked AO, splat weights, GPU snowline & KTX2 PBR splatting
  const HALF = meta.half;
  const G0 = meta.grid;
  const step = cfg.terrainStep;
  const G = Math.floor((G0 - 1) / step) + 1;
  const NV = G * G;
  const posArr = new Float32Array(NV * 3);
  const colArr = new Float32Array(NV * 3);
  const aoArr = new Float32Array(NV);
  const splatArr = new Float32Array(NV * 4);
  const metaArr = new Float32Array(NV * 2);
  const cell = (HALF * 2) / (G - 1);
  const cTmp = new THREE.Color();

  for (let iz = 0; iz < G; iz++) {
    const srcZ = iz * step;
    const z = -HALF + iz * cell;
    for (let ix = 0; ix < G; ix++) {
      const srcX = ix * step;
      const x = -HALF + ix * cell;
      const si = srcZ * G0 + srcX;
      const di = iz * G + ix;
      posArr[di * 3] = x;
      posArr[di * 3 + 1] = heightsI16[si] * 0.001;
      posArr[di * 3 + 2] = z;

      cTmp.setRGB(colorU8[si * 3] / 255, colorU8[si * 3 + 1] / 255, colorU8[si * 3 + 2] / 255, THREE.SRGBColorSpace);
      colArr[di * 3] = cTmp.r;
      colArr[di * 3 + 1] = cTmp.g;
      colArr[di * 3 + 2] = cTmp.b;

      aoArr[di] = aoU8[si] / 255;
      splatArr[di * 4] = splatU8[si * 4] / 255;       // rock
      splatArr[di * 4 + 1] = splatU8[si * 4 + 1] / 255; // grass
      splatArr[di * 4 + 2] = splatU8[si * 4 + 2] / 255; // soil
      splatArr[di * 4 + 3] = splatU8[si * 4 + 3] / 255; // sand
      metaArr[di * 2] = (metaU8[si * 2] / 255) * 18 - 2;
      metaArr[di * 2 + 1] = (metaU8[si * 2 + 1] & 1) ? 1 : 0;
    }
  }
  const idxArr = new Uint32Array((G - 1) * (G - 1) * 6);
  let ip = 0;
  for (let iz = 0; iz < G - 1; iz++) {
    for (let ix = 0; ix < G - 1; ix++) {
      const a = iz * G + ix, b = a + 1, c = a + G, d = c + 1;
      idxArr[ip++] = a; idxArr[ip++] = c; idxArr[ip++] = b;
      idxArr[ip++] = b; idxArr[ip++] = c; idxArr[ip++] = d;
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  terrainGeo.setAttribute('aAo', new THREE.BufferAttribute(aoArr, 1));
  terrainGeo.setAttribute('aSplat', new THREE.BufferAttribute(splatArr, 4));
  terrainGeo.setAttribute('aMeta', new THREE.BufferAttribute(metaArr, 2));
  terrainGeo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.55,
  });
  terrainMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uSnowline, uRich, uTexReady,
      tGrassDiff, tGrassNor, tRockDiff, tRockNor,
      tSoilDiff, tSoilNor, tSnowDiff, tSandDiff,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aAo;
        attribute vec4 aSplat;
        attribute vec2 aMeta;
        varying float vAo;
        varying vec4 vSplat;
        varying vec2 vMeta;
        varying vec3 vWP;
        varying vec3 vWN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vAo = aAo;
        vSplat = aSplat;
        vMeta = aMeta;
        vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uSnowline, uRich, uTexReady;
        uniform sampler2D tGrassDiff, tGrassNor, tRockDiff, tRockNor, tSoilDiff, tSoilNor, tSnowDiff, tSandDiff;
        varying float vAo;
        varying vec4 vSplat;
        varying vec2 vMeta;
        varying vec3 vWP;
        varying vec3 vWN;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vMeta.y > 0.5) {
          diffuseColor.r *= 1.0 - uRich * 0.16;
          diffuseColor.g *= 1.0 + uRich * 0.10;
        }
        float snowK = smoothstep(uSnowline - 0.5, uSnowline + 0.65, vMeta.x);
        if (uTexReady > 0.01) {
          vec2 uv1 = vWP.xz * 0.34;
          vec2 uv2 = (vWP.xz + vec2(vWP.y * 0.25, -vWP.y * 0.18)) * 0.22;
          vec3 tri = abs(normalize(vWN));
          vec3 gTex = texture2D(tGrassDiff, uv1).rgb;
          vec3 rTex = mix(texture2D(tRockDiff, uv2).rgb, texture2D(tRockDiff, vWP.zy * 0.24 + vWP.xy * 0.24).rgb, clamp(1.0 - tri.y, 0.0, 0.7));
          vec3 sTex = texture2D(tSoilDiff, uv1 * 1.15).rgb;
          vec3 saTex = texture2D(tSandDiff, uv1 * 1.3).rgb;
          vec3 snTex = texture2D(tSnowDiff, uv1 * 0.9).rgb;
          vec3 w = vSplat.rgb + vec3(0.001);
          vec4 sw = vSplat / (w.r + w.g + w.b + vSplat.a + 0.001);
          vec3 pbrDet = rTex * sw.r + gTex * sw.g + sTex * sw.b + saTex * sw.a;
          // Blend micro-detail luminance + slight tint into readable land-use base color
          float detLum = dot(pbrDet, vec3(0.299, 0.587, 0.114));
          vec3 modCol = diffuseColor.rgb * mix(1.0, 0.68 + detLum * 0.92, uTexReady * 0.72);
          // Slightly richer rock & sand realism where slopes or shorelines dominate
          modCol = mix(modCol, pbrDet * 0.92, (sw.r * 0.42 + sw.a * 0.35) * uTexReady);
          vec3 snowCol = mix(vec3(0.86, 0.90, 0.95), snTex * 1.04, uTexReady * 0.55);
          diffuseColor.rgb = mix(modCol, snowCol, snowK);
        } else {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.95), snowK);
        }
        // Subtle damp bank darkening along river/wetland sand & baked horizon AO
        float damp = smoothstep(0.18, 0.75, vSplat.a) * (1.0 - snowK);
        diffuseColor.rgb *= mix(1.0, 0.78, damp * 0.55);
        diffuseColor.rgb *= mix(0.42, 1.0, vAo);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uTexReady > 0.01) {
          vec2 uv1 = vWP.xz * 0.34;
          vec2 uv2 = (vWP.xz + vec2(vWP.y * 0.25, -vWP.y * 0.18)) * 0.22;
          vec3 nR = texture2D(tRockNor, uv2).xyz * 2.0 - 1.0;
          vec3 nG = texture2D(tGrassNor, uv1).xyz * 2.0 - 1.0;
          vec3 nS = texture2D(tSoilNor, uv1 * 1.15).xyz * 2.0 - 1.0;
          float sumW = vSplat.r + vSplat.g + vSplat.b + 0.001;
          vec3 nMix = (nR * vSplat.r * 1.35 + nG * vSplat.g * 0.65 + nS * vSplat.b * 0.85) / sumW;
          float strength = 0.55 * uTexReady * (1.0 - smoothstep(uSnowline - 0.3, uSnowline + 0.6, vMeta.x) * 0.75);
          normal = normalize(normal + vec3(nMix.x, nMix.y * 0.4, nMix.x * 0.35 + nMix.y * 0.65) * strength);
        }`);
  };
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  terrain.castShadow = true;
  scene.add(terrain);

  // Cutaway block sides (stratified soil, flowing aquifer, bedrock) + dark museum plinth base
  const BOT = meta.bot;
  const sideMat = new THREE.ShaderMaterial({
    uniforms: { uTime, uRawLinear },
    side: THREE.DoubleSide,
    vertexShader: `attribute float aTop; attribute float aS; attribute float aShade;
      varying float vTop, vY, vS, vSh;
      void main() { vTop = aTop; vY = position.y; vS = aS; vSh = aShade; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying float vTop, vY, vS, vSh; uniform float uTime, uRawLinear;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        float dep = vTop - vY;
        float wt = min(vTop - 0.95, -0.1 + 0.32 * sin(vS * 0.32));
        float n = vnoise(vec2(vS * 1.4, vY * 2.2)) * 0.6 + vnoise(vec2(vS * 5.0, vY * 7.0)) * 0.4;
        vec3 soil = vec3(0.28, 0.19, 0.12) * (0.85 + 0.3 * n);
        vec3 sub = vec3(0.47, 0.36, 0.25) * (0.88 + 0.24 * n);
        vec3 c = mix(soil, sub, smoothstep(0.22, 0.85, dep));
        float inAq = smoothstep(wt + 0.08, wt - 0.12, vY) * smoothstep(wt - 2.35, wt - 2.05, vY);
        float flow = vnoise(vec2(vS * 2.6 - uTime * 0.22, vY * 4.5));
        float pore = smoothstep(0.42, 0.72, vnoise(vec2(vS * 6.5 - uTime * 0.12, vY * 8.0)));
        vec3 aq = mix(vec3(0.11, 0.34, 0.56), vec3(0.26, 0.64, 0.88), flow * 0.65 + pore * 0.35);
        c = mix(c, aq, inAq * 0.92);
        float rk = smoothstep(wt - 2.05, wt - 2.45, vY);
        float strata = 0.8 + 0.22 * sin(vY * 6.5 + sin(vS * 0.55) * 1.8 + n * 1.2);
        vec3 rock = vec3(0.27, 0.27, 0.29) * strata * (0.86 + 0.28 * n);
        c = mix(c, rock, rk);
        c *= smoothstep(0.0, 0.65, vY - ${BOT.toFixed(1)}) * 0.22 + 0.78;
        gl_FragColor = vec4(pow(c * vSh, vec3(2.2)), 1.0);
        ${OUTPUT_CHUNK}
      }`,
  });
  {
    const sides = [
      [-HALF, -HALF, 1, 0, 0.64],
      [HALF, -HALF, 0, 1, 1.0],
      [HALF, HALF, -1, 0, 0.88],
      [-HALF, HALF, 0, -1, 0.56],
    ];
    const P = [], top = [], sv = [], sh = [], idx = [];
    let base = 0;
    sides.forEach(([x0, z0, dx, dz, shade], si) => {
      for (let i = 0; i < G; i++) {
        const si0 = si * G0 + i * step;
        const x = x0 + dx * (i * cell);
        const z = z0 + dz * (i * cell);
        const h = sideHeightsI16[si0] * 0.001;
        const s = si * 36 + i * cell;
        P.push(x, h, z, x, BOT, z);
        top.push(h, h);
        sv.push(s, s);
        sh.push(shade, shade);
        if (i < G - 1) {
          const a = base + i * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      base += G * 2;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aTop', new THREE.Float32BufferAttribute(top, 1));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(sv, 1));
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(sh, 1));
    g.setIndex(idx);
    scene.add(new THREE.Mesh(g, sideMat));
  }

  // Museum diorama plinth trim (dark brushed slate base beneath cutaway block)
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(HALF * 2 + 0.55, 0.65, HALF * 2 + 0.55).translate(0, BOT - 0.32, 0),
    new THREE.MeshStandardMaterial({ color: 0x182226, roughness: 0.42, metalness: 0.25, envMapIntensity: 0.5 }),
  );
  scene.add(plinth);

  // Water shader (Fresnel reflection, dual-layer flow normals, shoreline foam, explicit dam clip!)
  const mkWaterMat = (shallow, deep, speed, freq, clipPlane = null) => new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uTime,
      uRawLinear,
      uShallow: { value: new THREE.Color(shallow) },
      uDeep: { value: new THREE.Color(deep) },
      uSpeed: { value: speed },
      uFreq: { value: freq },
      uHasClip: { value: clipPlane ? 1.0 : 0.0 },
      uClipP: { value: clipPlane ? new THREE.Vector2(clipPlane.x, clipPlane.z) : new THREE.Vector2() },
      uClipDir: { value: clipPlane ? new THREE.Vector2(clipPlane.tx, clipPlane.tz) : new THREE.Vector2() },
    },
    vertexShader: `varying vec2 vUv; varying vec3 vW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `uniform float uTime, uSpeed, uFreq, uHasClip, uRawLinear;
      uniform vec2 uClipP, uClipDir;
      uniform vec3 uShallow, uDeep;
      varying vec2 vUv; varying vec3 vW;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        if (uHasClip > 0.5 && dot(vW.xz - uClipP, uClipDir) > -0.15) discard;
        vec2 p1 = vW.xz * uFreq + vec2(uTime * uSpeed * 0.25, -uTime * uSpeed * 0.9);
        vec2 p2 = vUv * (uFreq * 4.5) + vec2(-uTime * uSpeed * 0.14, -uTime * uSpeed * 2.1);
        float w1 = vn(p1), w2 = vn(p2);
        float w = w1 * 0.55 + w2 * 0.45;
        vec3 n = normalize(vec3((vn(p1 + vec2(0.08, 0.0)) - w1) * 1.5 + (vn(p2 + vec2(0.08, 0.0)) - w2) * 0.9, 1.0, (vn(p1 + vec2(0.0, 0.08)) - w1) * 1.5 + (vn(p2 + vec2(0.0, 0.08)) - w2) * 0.9));
        vec3 V = normalize(cameraPosition - vW);
        vec3 L = normalize(vec3(22.0, 29.0, 9.0));
        float fres = 0.05 + 0.95 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
        vec3 R = reflect(-V, n);
        vec3 skyRef = mix(vec3(0.50, 0.68, 0.82), vec3(0.18, 0.42, 0.72), max(R.y, 0.0));
        vec3 base = mix(uDeep, uShallow, smoothstep(0.25, 0.85, w));
        vec3 col = mix(base, skyRef, fres * 0.72);
        float edgeFoam = uHasClip < 0.5 ? smoothstep(0.14, 0.0, min(vUv.x, 1.0 - vUv.x)) * smoothstep(0.35, 0.8, w2) * 0.28 : 0.0;
        col = mix(col, vec3(0.90, 0.95, 0.98), edgeFoam);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(n, H), 0.0), 120.0) * 1.4;
        col += vec3(1.0, 0.95, 0.86) * spec;
        gl_FragColor = vec4(col, 0.92);
        ${OUTPUT_CHUNK}
      }`,
  });

  const { reservoir: RC, wetland: WC, dam } = meta;
  const dT = new THREE.Vector3(dam.tx, 0, dam.tz);
  const dN = new THREE.Vector3(dam.nx, 0, dam.nz);
  const damAng = Math.atan2(dN.x, dN.z);
  const damH = dam.top - dam.base;

  // Reservoir strictly clipped behind the arch dam curve (zero poke-through!)
  const lakeMat = mkWaterMat(0x28708a, 0x093040, 0.16, 0.78, { x: dam.x, z: dam.z, tx: dam.tx, tz: dam.tz });
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(RC.r + 3.0, 48).rotateX(-Math.PI / 2).translate(RC.x, RC.waterLevel, RC.z),
    lakeMat,
  );
  scene.add(lake);

  const wetMat = mkWaterMat(0x2c6e60, 0x123934, 0.12, 0.88, null);
  scene.add(new THREE.Mesh(
    new THREE.CircleGeometry(WC.r + 1.0, 40).rotateX(-Math.PI / 2).translate(WC.x, WC.waterLevel, WC.z),
    wetMat,
  ));

  const riverMat = mkWaterMat(0x3a899e, 0x164c5f, 0.65, 0.95, null);
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.upRiver, (u) => lerp(0.22, 0.52, u)), riverMat));
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.dnRiverA, (u) => lerp(0.52, 0.78, u)), riverMat));
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.dnRiverB, (u) => lerp(0.75, 0.86, u)), riverMat));
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.canal, () => 0.13), riverMat));

  // Aerated spillway waterfalls + plunge-pool foam ring
  const spillMat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: { uTime, uRawLinear },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform float uTime, uRawLinear;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      void main() {
        float streak = vn(vec2(vUv.x * 14.0, vUv.y * 4.5 + uTime * 4.0));
        float foam = smoothstep(0.32, 0.88, vn(vec2(vUv.x * 20.0, vUv.y * 9.0 + uTime * 5.4)));
        float baseFoam = smoothstep(0.32, 0.0, vUv.y);
        float edge = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
        vec3 col = mix(vec3(0.45, 0.72, 0.85), vec3(0.95, 0.98, 1.0), clamp(streak * 0.6 + foam * 0.4 + baseFoam, 0.0, 1.0));
        gl_FragColor = vec4(col, edge * (0.68 + 0.30 * max(streak, baseFoam)));
        ${OUTPUT_CHUNK}
      }`,
  });
  [-0.9, 0.9].forEach((o) => {
    const c = 1 - (o / 3.9) ** 2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.62, damH * 0.93), spillMat);
    m.position.set(dam.x + dN.x * o + dT.x * (0.76 - c * 0.95), dam.base + damH * 0.48, dam.z + dN.z * o + dT.z * (0.76 - c * 0.95));
    m.rotation.y = Math.atan2(dT.x, dT.z);
    m.rotation.x = -0.11;
    scene.add(m);
  });

  // Labels (clear of header and chapter dots)
  tagBox.innerHTML = '';
  const tags = meta.labels.map((l) => {
    const el = document.createElement('div');
    el.className = 'tag';
    el.textContent = l.text;
    el.style.color = l.color;
    tagBox.appendChild(el);
    return { el, p: l.pos ? new THREE.Vector3(l.pos[0], l.pos[1], l.pos[2]) : null, ch: l.ch, lx: -1, ly: -1, on: -1 };
  });

  // Camera keyframes & pointer drag
  const KF = [
    { az: 0.62, el: 0.50, d: 78, t: [0, 1.5, 0] },
    { az: 0.5, el: 0.2, d: 38, t: [-8, 9, -9.5] },
    { az: 0.55, el: 0.42, d: 17, t: [-5.6, 3.6, -5.6] },
    { az: -0.25, el: 0.42, d: 17, t: [4, 1.6, 5] },
    { az: 0.3, el: 0.36, d: 23, t: [-12.8, 5.6, 7.5] },
    { az: 1.05, el: 0.4, d: 15, t: [12, 1.2, 11.5] },
  ];
  let dragAz = 0, dragEl = 0, drag = null;
  let visible = true;
  let pageActive = document.visibilityState !== 'hidden';
  let raf = 0;
  let last = performance.now();
  let t = 0;
  let ppmNow = -1;
  let emaDt = cfg.targetMs;
  let framesSinceScale = 0;
  let composer = null;
  let dofEffect = null;
  let useComposer = false;
  const wp = new THREE.Vector3();
  const look = new THREE.Vector3();
  const co2LabelPos = new THREE.Vector3(4, 13.5, -2);
  const rotors = [];
  let pivot = null;
  let co2C = null, co2O = null;
  const MAX_CO2 = 60;

  function poke() { if (!raf && visible && pageActive) raf = requestAnimationFrame(frame); }
  let revealed = false, stage1At = Infinity;
  function reveal() { revealed = true; story.classList.add('live'); }

  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, az: dragAz, el: dragEl };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    dragAz = drag.az - (e.clientX - drag.x) * 0.006;
    dragEl = clamp(drag.el + (e.clientY - drag.y) * 0.003, -0.2, 0.5);
    poke();
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  function resize() {
    W = Math.max(1, canvas.clientWidth);
    Hh = Math.max(1, canvas.clientHeight);
    const cap = dprCap(cfg, W);
    if (currentDpr > cap) { currentDpr = cap; renderer.setPixelRatio(currentDpr); }
    renderer.setSize(W, Hh, false);
    cam.aspect = W / Hh;
    if (W >= 900) cam.setViewOffset(W, Hh, -W * 0.21, 0, W, Hh);
    else cam.setViewOffset(W, Hh, 0, Hh * 0.17, W, Hh);
    cam.updateProjectionMatrix();
    if (composer) composer.setSize(W, Hh);
    poke();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function frame(now) {
    raf = 0;
    const rawDt = now - last;
    const dt = Math.max(0, Math.min(0.05, rawDt / 1000));
    last = now;
    if (!reduce) t += dt;

    // Adaptive DPR & post-processing guardrail driven by measured frame time
    if (!reduce && rawDt > 1 && rawDt < 250) {
      emaDt = emaDt * 0.92 + rawDt * 0.08;
      if (++framesSinceScale >= 45) {
        framesSinceScale = 0;
        const maxDpr = dprCap(cfg, W);
        if (emaDt > cfg.targetMs * 1.25) {
          if (currentDpr > cfg.dprFloor) {
            currentDpr = Math.max(cfg.dprFloor, +(currentDpr - 0.15).toFixed(2));
            renderer.setPixelRatio(currentDpr);
            renderer.setSize(W, Hh, false);
            if (composer) composer.setSize(W, Hh);
          } else if (useComposer && emaDt > 24) {
            // Fall back cleanly to direct AgX rendering if GPU struggles
            useComposer = false;
            bgDome.visible = false;
            uRawLinear.value = 0.0;
            renderer.toneMapping = THREE.AgXToneMapping;
          }
        } else if (emaDt < cfg.targetMs * 0.7 && currentDpr < maxDpr) {
          currentDpr = Math.min(maxDpr, +(currentDpr + 0.1).toFixed(2));
          renderer.setPixelRatio(currentDpr);
          renderer.setSize(W, Hh, false);
          if (composer) composer.setSize(W, Hh);
        }
      }
    }

    // CO2 slider updates purely via GPU uniforms + instance count
    const ppm = window.__ppm || 425;
    if (ppm !== ppmNow) {
      ppmNow = ppm;
      const rich = (ppm - 280) / 520;
      uSnowline.value = 9.6 + ((ppm - 425) / 375) * 2.8;
      uRich.value = rich;
      uCropGrowth.value = 1 + 0.3 * (1 - Math.exp(-(ppm - 280) / 300));
      uGs.value = Math.max(0.2, 1.4 - (0.4 * ppm) / 330);
      if (co2C && co2O) {
        const shown = Math.round(8 + rich * (MAX_CO2 - 8));
        co2C.count = shown;
        co2O.count = shown * 2;
      }
    }

    const f = progress();
    if (!revealed && (stage === 'ready' || f > 0.12 || now - stage1At > 7000)) reveal();
    const i = Math.min(KF.length - 2, Math.floor(f));
    const fr = f - i;
    const u = fr * fr * (3 - 2 * fr);
    const A = KF[i], B = KF[i + 1];
    /* narrow portrait screens need the camera further back so the whole block fits */
    const MF = [2.05, 1.45, 1.3, 1.3, 1.35, 1.3];
    const far = W < 900 ? lerp(MF[i], MF[i + 1], u) * clamp(0.62 / (W / Hh), 0.8, 1.15) : 1;
    const az = lerp(A.az, B.az, u) + dragAz + (reduce ? 0 : Math.sin(t * 0.11) * 0.07);
    const el = Math.max(0.1, lerp(A.el, B.el, u) + dragEl);
    const d = lerp(A.d, B.d, u) * far;
    look.set(lerp(A.t[0], B.t[0], u), lerp(A.t[1], B.t[1], u), lerp(A.t[2], B.t[2], u));
    cam.position.set(
      look.x + Math.sin(az) * Math.cos(el) * d,
      look.y + Math.sin(el) * d,
      look.z + Math.cos(az) * Math.cos(el) * d,
    );
    cam.lookAt(look);
    const ci = Math.round(f);
    setChapter(ci);

    uTime.value = t;
    for (let j = 0; j < rotors.length; j++) rotors[j].rotation.z -= dt * (2 + j * 0.35);
    if (pivot) pivot.rotation.y = t * 0.12;
    co2LabelPos.y = 8.0 + ((5.5 + t * 0.15) % 9.5);

    if (useComposer && composer) {
      if (dofEffect) {
        dofEffect.circleOfConfusionMaterial.worldFocusDistance = d;
        dofEffect.circleOfConfusionMaterial.worldFocusRange = Math.max(14, d * 0.65);
      }
      composer.render(dt);
    } else {
      renderer.render(scene, cam);
    }

    const maxX = W >= 900 ? W - 110 : W - 70;
    for (let j = 0; j < tags.length; j++) {
      const o = tags[j];
      wp.copy(o.p || co2LabelPos).project(cam);
      const sy = ((1 - wp.y) / 2) * Hh;
      const sx = clamp(((wp.x + 1) / 2) * W, 72, maxX);
      const on = wp.z < 1 && o.ch.includes(ci) && Math.abs(f - ci) < 0.32 && Math.abs(wp.x) < 0.95 && sy > 96 && sy < Hh - 32 ? 1 : 0;
      const rx = Math.round(sx), ry = Math.round(sy);
      if (on !== o.on) { o.on = on; o.el.style.opacity = on; }
      if (on && (rx !== o.lx || ry !== o.ly)) {
        o.lx = rx; o.ly = ry;
        o.el.style.left = rx + 'px';
        o.el.style.top = ry + 'px';
      }
    }

    if (visible && pageActive && !reduce) raf = requestAnimationFrame(frame);
  }

  window.__basinPoke = poke;
  window.__basinDebug = () => ({
    stage,
    tier: tierName,
    dpr: currentDpr,
    useComposer,
    gpu: detected.gpuStr,
    info: {
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      lines: renderer.info.render.lines,
      points: renderer.info.render.points,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs ? renderer.info.programs.length : 0,
    },
  });

  addEventListener('scroll', poke, { passive: true });
  document.addEventListener('visibilitychange', () => {
    pageActive = document.visibilityState !== 'hidden';
    if (pageActive) { last = performance.now(); poke(); }
  });
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) { last = performance.now(); poke(); }
  }).observe(story);

  // Render First 3D Frame immediately!
  stage = 'stage1-terrain';
  stage1At = performance.now();
  poke();

  /* ---------------- Progressive Background Stages (zero main-thread stall) ---------------- */
  const shadow = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
  const dummy = new THREE.Object3D();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xd8dee4, metalness: 0.62, roughness: 0.32 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x56616c, metalness: 0.55, roughness: 0.48 });

  // Stage 2: Load Meshopt .glb hero & instanced models in parallel
  await yieldFrame();
  stage = 'loading-models';
  await MeshoptDecoder.ready;
  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  const loadGlb = (n) => gltfLoader.loadAsync(`./assets/models/${n}.glb?v=20261224`);
  const [gPine, gOak, gHouseA, gHouseB, gFarm, gTurb, gDam] = await Promise.all([
    loadGlb('pine'), loadGlb('oak'), loadGlb('house_a'), loadGlb('house_b'),
    loadGlb('farm'), loadGlb('turbine'), loadGlb('dam'),
  ]);

  // Mount architectural double-curvature arch dam (weathered stone-concrete tint)
  gDam.scene.position.set(dam.x, dam.base, dam.z);
  gDam.scene.rotation.y = Math.atan2(dT.x, dT.z);
  gDam.scene.traverse((o) => {
    if (o.isMesh) {
      shadow(o);
      if (o.name === 'concrete' && o.material) { o.material.color.setHex(0x8e877c); o.material.roughness = 0.9; }
    }
  });
  scene.add(gDam.scene);

  // Powerhouse (standing-seam roof + penstocks)
  const { farm, village, powerhouse: ph } = meta;
  const phGroup = new THREE.Group();
  phGroup.position.set(ph.x, ph.y, ph.z);
  phGroup.rotation.y = damAng;
  phGroup.add(shadow(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.78, 0.82).translate(0, 0.39, 0), new THREE.MeshStandardMaterial({ color: 0xe6e0d3, roughness: 0.82 }))));
  phGroup.add(shadow(new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.14, 0.94).translate(0, 0.82, 0), new THREE.MeshStandardMaterial({ color: 0x2a6686, roughness: 0.4, metalness: 0.3 }))));
  // Recessed turbine-hall windows
  const winMat = new THREE.MeshStandardMaterial({ color: 0x162933, roughness: 0.2, metalness: 0.65 });
  [-0.4, 0, 0.4].forEach((wx) => phGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 0.04).translate(wx, 0.46, 0.42), winMat)));
  scene.add(phGroup);

  // Mount farm complex (barn + silo) & water tower
  gFarm.scene.position.set(farm.x, farm.y, farm.z);
  gFarm.scene.traverse((o) => { if (o.isMesh) shadow(o); });
  scene.add(gFarm.scene);

  const waterTower = new THREE.Group();
  waterTower.position.set(village.x + 0.3, village.towerY, village.z + 0.2);
  waterTower.add(shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.0, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xc9c4b8, roughness: 0.85 }))));
  waterTower.add(shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.14, 0.46, 12).translate(0, 1.15, 0), steelMat)));
  scene.add(waterTower);

  // Centre pivot
  pivot = new THREE.Group();
  pivot.position.set(meta.pivot.x, meta.pivot.y + 0.32, meta.pivot.z);
  const pivGeos = [prepForMerge(new THREE.BoxGeometry(meta.pivot.r, 0.04, 0.05).translate(meta.pivot.r / 2, 0, 0))];
  for (let i = 1; i <= 3; i++) pivGeos.push(prepForMerge(new THREE.BoxGeometry(0.04, 0.3, 0.2).translate((meta.pivot.r * i) / 3, -0.15, 0)));
  pivot.add(new THREE.Mesh(mergeGeometries(pivGeos, false), steelMat));
  scene.add(pivot);

  // Wind turbines (from turbine.glb)
  meta.turbines.forEach(([x, y, z]) => {
    const tObj = gTurb.scene.clone(true);
    tObj.position.set(x, y, z);
    tObj.rotation.y = 0.9;
    tObj.traverse((o) => {
      if (o.isMesh) shadow(o);
      if (o.name === 'rotor') rotors.push(o);
    });
    scene.add(tObj);
  });

  // Solar farm (framed photovoltaic panels + steel posts)
  const solN = meta.solar.length;
  const solMat = new THREE.MeshStandardMaterial({ color: 0x0d1e3b, metalness: 0.55, roughness: 0.22, envMapIntensity: 1.0 });
  const solM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.035, 0.5), solMat, solN);
  const solPostM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.26, 0.04), steelMat, solN);
  meta.solar.forEach(([x, y, z], i) => {
    dummy.position.set(x, y + 0.24, z); dummy.rotation.set(0.5, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
    solM.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x, y + 0.12, z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
    solPostM.setMatrixAt(i, dummy.matrix);
  });
  solM.receiveShadow = true;
  scene.add(solM, solPostM);

  // Merged pylons + catenary power lines
  const pylonGeos = [];
  meta.pylons.forEach(([x, y, z]) => {
    const g = mergeGeometries([
      prepForMerge(new THREE.CylinderGeometry(0.03, 0.13, 2.3, 4).translate(0, 1.15, 0)),
      prepForMerge(new THREE.BoxGeometry(0.9, 0.035, 0.035).translate(0, 2.0, 0)),
      prepForMerge(new THREE.BoxGeometry(0.7, 0.035, 0.035).translate(0, 1.65, 0)),
    ], false);
    g.rotateY(meta.pdir);
    g.translate(x, y, z);
    pylonGeos.push(g);
  });
  scene.add(shadow(new THREE.Mesh(mergeGeometries(pylonGeos, false), darkMetalMat)));
  const wireMat = new THREE.LineBasicMaterial({ color: 0x1a2026, transparent: true, opacity: 0.78 });
  meta.wires.forEach((line) => scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line.map(([x, y, z]) => new THREE.Vector3(x, y, z))), wireMat)));

  // Village cottages (2 variants from house_a.glb / house_b.glb, instanced by variant)
  const wallCols = [0xf0e6d2, 0xe6d3b8, 0xf5efe6, 0xd9c7ad];
  const roofCols = [0xb25138, 0x8a3d2d, 0x565c64, 0xa24833];
  const nH = meta.counts.houses;
  const hGroups = [[], []];
  for (let i = 0; i < nH; i++) hGroups[i % 2].push(i);
  [gHouseA, gHouseB].forEach((gltf, gi) => {
    const list = hGroups[gi];
    if (!list.length) return;
    const wg = getMeshGeo(gltf, 'wall'), rg = getMeshGeo(gltf, 'roof'), dg = getMeshGeo(gltf, 'detail');
    const wM = new THREE.InstancedMesh(wg, new THREE.MeshStandardMaterial({ roughness: 0.86 }), list.length);
    const rM = new THREE.InstancedMesh(rg, new THREE.MeshStandardMaterial({ roughness: 0.72 }), list.length);
    const dM = new THREE.InstancedMesh(dg, winMat, list.length);
    list.forEach((hi, idx) => {
      const po = hi * 3, do_ = hi * 5;
      dummy.position.set(housePosI16[po] * 0.005, housePosI16[po + 1] * 0.005, housePosI16[po + 2] * 0.005);
      dummy.rotation.set(0, (houseDataU8[do_ + 3] / 255) * Math.PI * 2, 0);
      dummy.scale.set(houseDataU8[do_] / 255, houseDataU8[do_ + 1] / 255, houseDataU8[do_ + 2] / 255);
      dummy.updateMatrix();
      wM.setMatrixAt(idx, dummy.matrix); rM.setMatrixAt(idx, dummy.matrix); dM.setMatrixAt(idx, dummy.matrix);
      const vi = houseDataU8[do_ + 4] % 4;
      wM.setColorAt(idx, cTmp.setHex(wallCols[vi]));
      rM.setColorAt(idx, cTmp.setHex(roofCols[vi]));
    });
    wM.castShadow = true; wM.receiveShadow = true;
    rM.castShadow = true; rM.receiveShadow = true;
    scene.add(wM, rM, dM);
  });

  // Stage 3: Instanced GLB forests, GPU-animated crops & swaying reeds
  await yieldFrame();
  stage = 'loading-foliage';

  const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.86, envMapIntensity: 0.48, side: THREE.DoubleSide });
  const barkMat = new THREE.MeshStandardMaterial({ color: 0x453224, roughness: 0.95 });

  // Alpine spruce forest (pine.glb)
  const nCon = Math.min(cfg.maxConifers, meta.counts.conifers);
  const conCrownM = new THREE.InstancedMesh(getMeshGeo(gPine, 'crown'), leafMat, nCon);
  const conTrunkM = new THREE.InstancedMesh(getMeshGeo(gPine, 'trunk'), barkMat, nCon);
  for (let i = 0; i < nCon; i++) {
    const po = i * 3, do_ = i * 5;
    dummy.position.set(conPosI16[po] * 0.005, conPosI16[po + 1] * 0.005, conPosI16[po + 2] * 0.005);
    dummy.rotation.set(0, (conDataU8[do_ + 1] / 255) * Math.PI * 2, 0);
    dummy.scale.setScalar((conDataU8[do_] / 255) * 1.5);
    dummy.updateMatrix();
    conCrownM.setMatrixAt(i, dummy.matrix);
    conTrunkM.setMatrixAt(i, dummy.matrix);
    cTmp.setRGB(conDataU8[do_ + 2] / 255, conDataU8[do_ + 3] / 255, conDataU8[do_ + 4] / 255, THREE.SRGBColorSpace);
    conCrownM.setColorAt(i, cTmp);
  }
  conCrownM.castShadow = tierName !== 'low'; conCrownM.receiveShadow = true;
  scene.add(conCrownM, conTrunkM);

  // Broadleaf oak/riparian trees (oak.glb)
  const nBroad = Math.min(cfg.maxBroadleaf, meta.counts.broadleaf);
  const broadCrownM = new THREE.InstancedMesh(getMeshGeo(gOak, 'crown'), leafMat, nBroad);
  const broadTrunkM = new THREE.InstancedMesh(getMeshGeo(gOak, 'trunk'), barkMat, nBroad);
  for (let i = 0; i < nBroad; i++) {
    const po = i * 3, do_ = i * 6;
    dummy.position.set(broadPosI16[po] * 0.005, broadPosI16[po + 1] * 0.005, broadPosI16[po + 2] * 0.005);
    dummy.rotation.set(0, (broadDataU8[do_ + 2] / 255) * Math.PI * 2, 0);
    const sx = (broadDataU8[do_] / 255) * 1.2, sy = (broadDataU8[do_ + 1] / 255) * 1.2;
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    broadCrownM.setMatrixAt(i, dummy.matrix);
    broadTrunkM.setMatrixAt(i, dummy.matrix);
    cTmp.setRGB(broadDataU8[do_ + 3] / 255, broadDataU8[do_ + 4] / 255, broadDataU8[do_ + 5] / 255, THREE.SRGBColorSpace);
    broadCrownM.setColorAt(i, cTmp);
  }
  broadCrownM.castShadow = tierName !== 'low'; broadCrownM.receiveShadow = true;
  scene.add(broadCrownM, broadTrunkM);

  // Crops (GPU-animated height & CO2 tint)
  const nCrop = Math.min(cfg.maxCrops, meta.counts.crops);
  const cropGeo = mergeGeometries([
    prepForMerge(new THREE.ConeGeometry(0.055, 0.25, 4).translate(-0.04, 0.125, 0)),
    prepForMerge(new THREE.ConeGeometry(0.05, 0.23, 4).translate(0.05, 0.115, 0.03)),
    prepForMerge(new THREE.ConeGeometry(0.045, 0.21, 4).translate(0.0, 0.105, -0.05)),
  ], false);
  const cropTypeArr = new Float32Array(nCrop);
  const cropMat = new THREE.MeshStandardMaterial({ roughness: 0.86, envMapIntensity: 0.35 });
  cropMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCropGrowth = uCropGrowth;
    shader.uniforms.uRich = uRich;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aCropType;\nuniform float uCropGrowth;\nuniform float uRich;\nvarying float vCropType;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed.y *= uCropGrowth;\nvCropType = aCropType;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uRich;\nvarying float vCropType;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 baseCrop = mix(vec3(0.58, 0.41, 0.09), vec3(0.68, 0.56, 0.05), vCropType);
        diffuseColor.rgb = mix(baseCrop, vec3(0.28, 0.42, 0.07), uRich * 0.42);`);
  };
  const cropM = new THREE.InstancedMesh(cropGeo, cropMat, nCrop);
  for (let i = 0; i < nCrop; i++) {
    const po = i * 3, do_ = i * 2;
    dummy.position.set(cropPosI16[po] * 0.005, cropPosI16[po + 1] * 0.005, cropPosI16[po + 2] * 0.005);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.scale.setScalar((cropDataU8[do_] / 255) * 2.0);
    dummy.updateMatrix();
    cropM.setMatrixAt(i, dummy.matrix);
    cropTypeArr[i] = cropDataU8[do_ + 1] > 127 ? 1 : 0;
  }
  cropGeo.setAttribute('aCropType', new THREE.InstancedBufferAttribute(cropTypeArr, 1));
  cropM.receiveShadow = true;
  scene.add(cropM);

  // Wetland reeds (GPU wind sway)
  const nReed = Math.min(cfg.maxReeds, meta.counts.reeds);
  const reedMat = new THREE.MeshStandardMaterial({ roughness: 0.88 });
  reedMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float phase = instanceMatrix[3][0] * 1.7 + instanceMatrix[3][2] * 1.3;
          transformed.x += sin(uTime * 1.6 + phase) * transformed.y * 0.14;
        #endif`);
  };
  const reedM = new THREE.InstancedMesh(new THREE.ConeGeometry(0.032, 0.54, 4).translate(0, 0.27, 0), reedMat, nReed);
  for (let i = 0; i < nReed; i++) {
    const po = i * 3, do_ = i * 5;
    dummy.position.set(reedPosI16[po] * 0.005, reedPosI16[po + 1] * 0.005, reedPosI16[po + 2] * 0.005);
    dummy.rotation.set(0, (reedDataU8[do_ + 1] / 255) * Math.PI * 2, 0);
    dummy.scale.setScalar((reedDataU8[do_] / 255) * 1.5);
    dummy.updateMatrix();
    reedM.setMatrixAt(i, dummy.matrix);
    cTmp.setRGB(reedDataU8[do_ + 2] / 255, reedDataU8[do_ + 3] / 255, reedDataU8[do_ + 4] / 255, THREE.SRGBColorSpace);
    reedM.setColorAt(i, cTmp);
  }
  scene.add(reedM);

  // Stage 4: Soft volumetric-lit clouds, rain, vapour, mist, energy pulses, CO2 & birds
  await yieldFrame();
  stage = 'loading-atmosphere';

  const cloudCenters = [
    [-11, 16.6, -12, 1.5, 1], [-5.5, 15.6, -13.5, 1.1, 1], [-13.5, 15.9, -5, 1.2, 1],
    [3, 14.6, -11, 0.9, 0], [-1, 13.7, 9, 0.8, 0], [11, 13.3, 3, 0.9, 0],
  ];
  const puffsPerCloud = Math.max(4, Math.floor(cfg.cloudPuffs / cloudCenters.length));
  const totalPuffs = puffsPerCloud * cloudCenters.length;
  const puffGeo = new THREE.PlaneGeometry(1, 1);
  const pCenter = new Float32Array(totalPuffs * 3);
  const pMeta = new Float32Array(totalPuffs * 4);
  const wetCenters = [];
  cloudCenters.forEach(([cx, cy, cz, s, wet], ci) => {
    const ph = rnd() * 6.28;
    if (wet) wetCenters.push({ cx, cy, cz, s, ph });
    for (let j = 0; j < puffsPerCloud; j++) {
      const idx = ci * puffsPerCloud + j;
      const py = rnd() * rnd() * 1.25 * s;
      pCenter[idx * 3] = cx + (rnd() - 0.5) * 4.8 * s;
      pCenter[idx * 3 + 1] = cy + py;
      pCenter[idx * 3 + 2] = cz + (rnd() - 0.5) * 2.4 * s;
      pMeta[idx * 4] = s * (2.0 + rnd() * 2.1);
      pMeta[idx * 4 + 1] = ph;
      pMeta[idx * 4 + 2] = (wet ? 0.60 : 0.82) + (0.20 * py) / (1.25 * s);
      pMeta[idx * 4 + 3] = wet ? 0.46 : 0.36;
    }
  });
  puffGeo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(pCenter, 3));
  puffGeo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(pMeta, 4));
  const clouds = new THREE.InstancedMesh(puffGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime, uRawLinear },
    vertexShader: `attribute vec3 aCenter; attribute vec4 aMeta; uniform float uTime;
      varying vec2 vUv; varying vec2 vShadeOp; varying float vSeed;
      void main() {
        vUv = uv; vShadeOp = aMeta.zw; vSeed = aMeta.y + aCenter.x * 0.37;
        vec3 c = aCenter;
        c.x += sin(uTime * 0.05 + aMeta.y) * 1.9;
        c.z += cos(uTime * 0.04 + aMeta.y) * 1.0;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = c + (right * position.x + up * position.y) * aMeta.x;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `uniform float uRawLinear; varying vec2 vUv; varying vec2 vShadeOp; varying float vSeed;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      void main() {
        vec2 d = vUv - 0.5;
        float billow = vn(vUv * 4.5 + vSeed) * 0.55 + vn(vUv * 9.0 - vSeed) * 0.45;
        float r = length(d) * 2.0 + (billow - 0.5) * 0.32;
        float alpha = smoothstep(0.98, 0.28, r);
        alpha = alpha * alpha * vShadeOp.y;
        if (alpha < 0.01) discard;
        // Soft sunlit warm top, cool self-shadowed blue-grey underside
        float top = smoothstep(-0.35, 0.42, d.y + (billow - 0.5) * 0.2);
        vec3 shadowCol = vec3(0.46, 0.53, 0.62) * vShadeOp.x;
        vec3 litCol = vec3(0.98, 0.96, 0.92) * min(1.0, vShadeOp.x + 0.14);
        vec3 col = mix(shadowCol, litCol, top);
        gl_FragColor = vec4(col, alpha);
        ${OUTPUT_CHUNK}
      }`,
  }), totalPuffs);
  clouds.frustumCulled = false;
  scene.add(clouds);

  // Rain streaks (GPU-animated)
  const RAIN = cfg.rainCount;
  const rainPos = new Float32Array(RAIN * 6);
  const rainMeta = new Float32Array(RAIN * 8);
  const rainCloud = new Float32Array(RAIN * 8);
  for (let i = 0; i < RAIN; i++) {
    const wc = wetCenters[i % wetCenters.length];
    const ox = wc.cx + (rnd() - 0.5) * 4.8 * wc.s;
    const oz = wc.cz + (rnd() - 0.5) * 2.4 * wc.s;
    const sp = 0.48 + rnd() * 0.48, su = rnd();
    for (let v = 0; v < 2; v++) {
      const vi = (i * 2 + v) * 3, mi = (i * 2 + v) * 4;
      rainPos[vi] = ox; rainPos[vi + 1] = 0; rainPos[vi + 2] = oz;
      rainMeta[mi] = sp; rainMeta[mi + 1] = su; rainMeta[mi + 2] = v;
      rainCloud[mi] = wc.cy - 0.4; rainCloud[mi + 1] = 5.4; rainCloud[mi + 2] = wc.ph;
    }
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  rainGeo.setAttribute('aMeta', new THREE.BufferAttribute(rainMeta, 4));
  rainGeo.setAttribute('aCloud', new THREE.BufferAttribute(rainCloud, 4));
  const rain = new THREE.LineSegments(rainGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime },
    vertexShader: `attribute vec4 aMeta; attribute vec4 aCloud; uniform float uTime; varying float vFade;
      void main() {
        float u = fract(aMeta.y + uTime * aMeta.x * 0.9);
        vec3 p = position;
        p.x += sin(uTime * 0.05 + aCloud.z) * 1.9 - aMeta.z * 0.05;
        p.y = mix(aCloud.x, aCloud.y, u) - aMeta.z * 0.56;
        p.z += cos(uTime * 0.04 + aCloud.z) * 1.0;
        vFade = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.72, u);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `varying float vFade; void main() { gl_FragColor = vec4(vec3(0.78, 0.89, 0.96), 0.28 * vFade); }`,
  }));
  rain.frustumCulled = false;
  scene.add(rain);

  // ET vapour (reservoir, wetland, crops — GPU-animated)
  const vGeo = new THREE.BufferGeometry();
  const nVap = meta.counts.vapour;
  const vPos = new Float32Array(nVap * 3);
  const vSeed = new Float32Array(nVap * 2);
  for (let i = 0; i < nVap; i++) {
    vPos[i * 3] = vapPosI16[i * 3] * 0.005;
    vPos[i * 3 + 1] = vapPosI16[i * 3 + 1] * 0.005;
    vPos[i * 3 + 2] = vapPosI16[i * 3 + 2] * 0.005;
    vSeed[i * 2] = vapDataU8[i] / 255;
    vSeed[i * 2 + 1] = i;
  }
  vGeo.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
  vGeo.setAttribute('aSeed', new THREE.BufferAttribute(vSeed, 2));
  const vapPts = new THREE.Points(vGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime, uGs },
    vertexShader: `attribute vec2 aSeed; uniform float uTime; varying float vAlpha;
      void main() {
        float u = fract(aSeed.x + uTime * 0.12);
        vec3 p = position + vec3(sin(u * 5.0 + aSeed.y) * 0.3, u * 3.5, cos(u * 4.0 + aSeed.y) * 0.2);
        vAlpha = smoothstep(0.0, 0.22, u) * smoothstep(1.0, 0.65, u);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(240.0 / -mv.z, 2.0, 14.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform float uGs; varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(1.0, 1.0, 1.0, (1.0 - d * d) * vAlpha * (0.14 + 0.20 * min(1.0, uGs)));
      }`,
  }));
  vapPts.frustumCulled = false;
  scene.add(vapPts);

  // Spillway plunge-pool mist
  const MIST = 52;
  const mPos = new Float32Array(MIST * 3);
  const mSeed = new Float32Array(MIST * 2);
  for (let i = 0; i < MIST; i++) {
    const o = i % 2 ? 0.9 : -0.9;
    mPos[i * 3] = dam.x + dN.x * o + Math.sin(i * 1.3) * 0.35;
    mPos[i * 3 + 1] = dam.base + 0.48;
    mPos[i * 3 + 2] = dam.z + dN.z * o + Math.cos(i * 1.3) * 0.35;
    mSeed[i * 2] = rnd(); mSeed[i * 2 + 1] = i;
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  mGeo.setAttribute('aSeed', new THREE.BufferAttribute(mSeed, 2));
  const mistPts = new THREE.Points(mGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime, uDir: { value: new THREE.Vector2(dT.x, dT.z) } },
    vertexShader: `attribute vec2 aSeed; uniform float uTime; uniform vec2 uDir; varying float vAlpha;
      void main() {
        float u = fract(aSeed.x + uTime * 0.52);
        vec3 p = position + vec3(uDir.x * (0.95 + u * 1.25), sin(u * 3.14159) * 0.78, uDir.y * (0.95 + u * 1.25));
        vAlpha = smoothstep(0.0, 0.16, u) * smoothstep(1.0, 0.2, u);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(360.0 / -mv.z, 3.0, 26.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(0.92, 0.96, 1.0, (1.0 - d * d) * vAlpha * 0.45);
      }`,
  }));
  mistPts.frustumCulled = false;
  scene.add(mistPts);

  // Power-line glowing energy pulses (triggers selective bloom!)
  const wireLen = meta.wires[0].length;
  const wireTexData = new Float32Array(wireLen * 2 * 4);
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < wireLen; i++) {
      const idx = (row * wireLen + i) * 4, p = meta.wires[row][i];
      wireTexData[idx] = p[0]; wireTexData[idx + 1] = p[1]; wireTexData[idx + 2] = p[2]; wireTexData[idx + 3] = 1;
    }
  }
  const wireTex = new THREE.DataTexture(wireTexData, wireLen, 2, THREE.RGBAFormat, THREE.FloatType);
  wireTex.minFilter = wireTex.magFilter = THREE.LinearFilter;
  wireTex.needsUpdate = true;
  const PULSE = 36;
  const pulseIdx = new Float32Array(PULSE * 2);
  for (let i = 0; i < PULSE; i++) { pulseIdx[i * 2] = i / PULSE; pulseIdx[i * 2 + 1] = i % 2; }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PULSE * 3), 3));
  pGeo.setAttribute('aPulse', new THREE.BufferAttribute(pulseIdx, 2));
  const pulsePts = new THREE.Points(pGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime, uWireTex: { value: wireTex } },
    vertexShader: `attribute vec2 aPulse; uniform float uTime; uniform sampler2D uWireTex;
      void main() {
        float u = fract(aPulse.x + uTime * 0.09);
        vec3 p = texture2D(uWireTex, vec2(u, (aPulse.y + 0.5) * 0.5)).xyz;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(290.0 / -mv.z, 3.0, 16.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(1.35, 0.85, 0.36, pow(1.0 - d, 1.8));
      }`,
  }));
  pulsePts.frustumCulled = false;
  scene.add(pulsePts);

  // CO2 molecules (2 InstancedMeshes with glossy specular highlight)
  const co2Base = new Float32Array(MAX_CO2 * 4);
  const co2Rot = new Float32Array(MAX_CO2 * 2);
  for (let i = 0; i < MAX_CO2; i++) {
    co2Base[i * 4] = (rnd() - 0.5) * 32;
    co2Base[i * 4 + 1] = 8.2 + rnd() * 9.5;
    co2Base[i * 4 + 2] = (rnd() - 0.5) * 32;
    co2Base[i * 4 + 3] = 0.16 + rnd() * 0.28;
    co2Rot[i * 2] = rnd() * 6.28;
    co2Rot[i * 2 + 1] = rnd() * 6.28;
  }
  co2LabelPos.set(co2Base[8], 13.5, co2Base[10]);
  const makeCo2Mat = (color, isOxygen) => new THREE.ShaderMaterial({
    uniforms: { uTime, uRawLinear, uCol: { value: new THREE.Color(color) } },
    vertexShader: `attribute vec4 aBase; attribute vec2 aRot; ${isOxygen ? 'attribute float aSide;' : ''}
      uniform float uTime; varying vec3 vN, vW;
      void main() {
        float y = 8.0 + mod(aBase.y - 8.0 + uTime * aBase.w * 0.6, 11.0);
        float ay = aRot.y + uTime * 0.42, ax = aRot.x + uTime * 0.25;
        vec3 local = position ${isOxygen ? '+ vec3(aSide * 0.19, 0.0, 0.0)' : ''};
        float cy = cos(ay), sy = sin(ay), cx = cos(ax), sx = sin(ax);
        vec3 p = vec3(local.x, local.y * cx - local.z * sx, local.y * sx + local.z * cx);
        p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
        vec3 rn = vec3(normal.x, normal.y * cx - normal.z * sx, normal.y * sx + normal.z * cx);
        vN = normalize(vec3(rn.x * cy + rn.z * sy, rn.y, -rn.x * sy + rn.z * cy));
        vec3 wp = vec3(aBase.x, y, aBase.z) + p;
        vW = wp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `uniform vec3 uCol; uniform float uRawLinear; varying vec3 vN, vW;
      void main() {
        vec3 N = normalize(vN), L = normalize(vec3(22.0, 29.0, 9.0)), V = normalize(cameraPosition - vW);
        float diff = max(dot(N, L), 0.0) * 0.8 + 0.28;
        float spec = pow(max(dot(N, normalize(L + V)), 0.0), 48.0) * 0.65;
        gl_FragColor = vec4(uCol * diff + vec3(spec), 1.0);
        ${OUTPUT_CHUNK}
      }`,
  });
  const cGeo = new THREE.SphereGeometry(0.12, 10, 8);
  cGeo.setAttribute('aBase', new THREE.InstancedBufferAttribute(co2Base, 4));
  cGeo.setAttribute('aRot', new THREE.InstancedBufferAttribute(co2Rot, 2));
  co2C = new THREE.InstancedMesh(cGeo, makeCo2Mat(0x3a4252, false), MAX_CO2);
  co2C.frustumCulled = false;

  const oBase = new Float32Array(MAX_CO2 * 2 * 4);
  const oRot = new Float32Array(MAX_CO2 * 2 * 2);
  const oSide = new Float32Array(MAX_CO2 * 2);
  for (let i = 0; i < MAX_CO2; i++) {
    for (let s = 0; s < 2; s++) {
      const k = i * 2 + s;
      oBase.set(co2Base.subarray(i * 4, i * 4 + 4), k * 4);
      oRot.set(co2Rot.subarray(i * 2, i * 2 + 2), k * 2);
      oSide[k] = s === 0 ? -1 : 1;
    }
  }
  const oGeo = new THREE.SphereGeometry(0.1, 10, 8);
  oGeo.setAttribute('aBase', new THREE.InstancedBufferAttribute(oBase, 4));
  oGeo.setAttribute('aRot', new THREE.InstancedBufferAttribute(oRot, 2));
  oGeo.setAttribute('aSide', new THREE.InstancedBufferAttribute(oSide, 1));
  co2O = new THREE.InstancedMesh(oGeo, makeCo2Mat(0xc9453d, true), MAX_CO2 * 2);
  co2O.frustumCulled = false;
  const initRich = ((window.__ppm || 425) - 280) / 520;
  co2C.count = Math.round(8 + initRich * (MAX_CO2 - 8));
  co2O.count = co2C.count * 2;
  scene.add(co2C, co2O);

  // Circling birds over wetland (1 InstancedMesh)
  const NB = 11;
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, -0.04, 0.22, 0, 0, 0, 0, 0.05,
    0, 0, -0.04, 0, 0, 0.05, -0.22, 0, 0,
  ], 3));
  const bData = new Float32Array(NB * 4), bPhase = new Float32Array(NB);
  for (let i = 0; i < NB; i++) {
    bData[i * 4] = i * 0.55 + rnd(); bData[i * 4 + 1] = 2.0 + rnd() * 2.4;
    bData[i * 4 + 2] = WC.waterLevel + 2.0 + rnd() * 1.6; bData[i * 4 + 3] = 0.35 + rnd() * 0.15;
    bPhase[i] = rnd() * 6.28;
  }
  birdGeo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(bData, 4));
  birdGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(bPhase, 1));
  const birds = new THREE.InstancedMesh(birdGeo, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime, uWC: { value: new THREE.Vector2(WC.x, WC.z) } },
    vertexShader: `attribute vec4 aOrbit; attribute float aPhase; uniform float uTime; uniform vec2 uWC;
      void main() {
        float a = aOrbit.x + uTime * aOrbit.w;
        vec3 p = position; p.y += abs(p.x) * sin(uTime * 9.0 + aPhase) * 0.65;
        float ca = cos(-a), sa = sin(-a);
        vec3 rp = vec3(p.x * ca + p.z * sa, p.y, -p.x * sa + p.z * ca);
        vec3 wp = vec3(uWC.x + cos(a) * aOrbit.y, aOrbit.z + sin(uTime * 0.7 + aPhase) * 0.3, uWC.y + sin(a) * aOrbit.y * 0.8) + rp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `void main() { gl_FragColor = vec4(0.96, 0.96, 0.93, 1.0); }`,
  }), NB);
  birds.frustumCulled = false;
  scene.add(birds);

  // Stage 5: Async CC0 HDRI (Poly Haven) + 8 CC0 KTX2 PBR terrain textures
  await yieldFrame();
  stage = 'loading-hdri-ktx2';
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rgbeLoader = new RGBELoader();
  await rgbeLoader.loadAsync('./assets/env/kloppenheim_06_puresky_512.hdr?v=20261224')
    .then((hdr) => {
      const envMap = pmrem.fromEquirectangular(hdr).texture;
      scene.environment = envMap;
      if ('environmentIntensity' in scene) scene.environmentIntensity = 0.78;
      hdr.dispose();
      pmrem.dispose();
    })
    .catch((e) => console.warn('HDRI load skipped:', e));

  if (cfg.useKtx2) {
    
    const ktx2 = new KTX2Loader();
    ktx2.setTranscoderPath('./assets/vendor/basis/');
    ktx2.detectSupport(renderer);
    const loadK = (name, isSRGB) => ktx2.loadAsync(`./assets/textures/terrain/${name}.ktx2?v=20261224`).then((tx) => {
      tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
      tx.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      tx.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return tx;
    });
    await Promise.all([
      loadK('grass_diff', true), loadK('grass_nor', false),
      loadK('rock_diff', true), loadK('rock_nor', false),
      loadK('soil_diff', true), loadK('soil_nor', false),
      loadK('snow_diff', true), loadK('sand_diff', true),
    ]).then(([gd, gn, rd, rn, sd, sn, snd, sad]) => {
      tGrassDiff.value = gd; tGrassNor.value = gn;
      tRockDiff.value = rd; tRockNor.value = rn;
      tSoilDiff.value = sd; tSoilNor.value = sn;
      tSnowDiff.value = snd; tSandDiff.value = sad;
      uTexReady.value = 1.0;
      ktx2.dispose();
    }).catch((e) => console.warn('KTX2 load skipped:', e));
  }

  // Stage 6 (High tier only): pmndrs/postprocessing + N8AO + SMAA + tilt-shift DOF + Bloom + AgX
  if (cfg.postfx && renderer.capabilities.isWebGL2) {
    await yieldFrame();
    stage = 'loading-postfx';
    try {
      const fx = await import('postfx');
      const comp = new fx.EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
      comp.addPass(new fx.RenderPass(scene, cam));
      const n8ao = new fx.N8AOPostPass(scene, cam, W, Hh);
      n8ao.configuration.halfRes = true;
      n8ao.configuration.aoSamples = 4;
      n8ao.configuration.denoiseSamples = 1;
      n8ao.configuration.aoRadius = 1.35;
      n8ao.configuration.intensity = 1.45;
      n8ao.configuration.color = new THREE.Color(0x132228);
      comp.addPass(n8ao);

      const smaa = new fx.SMAAEffect({ preset: fx.SMAAPreset.MEDIUM });
      dofEffect = new fx.DepthOfFieldEffect(cam, {
        worldFocusDistance: 70,
        worldFocusRange: 45,
        bokehScale: 1.5,
        resolutionScale: 0.35,
      });
      const bloom = new fx.BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.05, intensity: 0.22 });
      const vignette = new fx.VignetteEffect({ offset: 0.36, darkness: 0.28 });
      const toneMap = new fx.ToneMappingEffect({ mode: fx.ToneMappingMode.AGX });

      comp.addPass(new fx.EffectPass(cam, smaa, dofEffect, bloom, vignette, toneMap));
      comp.setSize(W, Hh);
      composer = comp;
      useComposer = true;
      bgDome.visible = true;
      uRawLinear.value = 1.0;
      renderer.toneMapping = THREE.NoToneMapping; // EffectPass owns AgX tone mapping
    } catch (err) {
      console.warn('PostFX skipped, using direct AgX renderer:', err);
    }
  }

  try { if (renderer.compileAsync) await renderer.compileAsync(scene, cam); } catch (e) { /* compile lazily instead */ }
  stage = 'ready';
  poke();
  readyResolve();
}
