/* Upgraded 3D river basin diorama (Phase 2: ES modules, pre-baked terrain/AO,
   GPU-animated particles/CO2/crops, adaptive quality tiers, render-on-demand).
   Phase 3 layers CC0 HDRI, KTX2 PBR splat textures, glTF hero assets, and
   pmndrs/postprocessing + N8AO on top of this engine. */
import * as THREE from 'three';
import { mergeGeometries } from 'three-addons';

const yieldMain = () => new Promise((r) => setTimeout(r, 0));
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
  const isSoftware = /swiftshader|llvmpipe|software|warp/i.test(gpuStr);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const isMobile = viewW < 900 || matchMedia('(pointer: coarse)').matches;
  if (isSoftware) return { name: 'low', gpuStr };
  if (isMobile) return { name: cores >= 6 && mem >= 6 ? 'medium' : 'low', gpuStr };
  if (cores >= 4 && mem >= 4) return { name: 'high', gpuStr };
  return { name: 'medium', gpuStr };
}

const TIER_CFG = {
  high: {
    terrainStep: 1,       // 160x160 grid
    shadowSize: 1024,
    maxConifers: 1261,
    maxBroadleaf: 498,
    maxCrops: 852,
    maxReeds: 520,
    cloudPuffs: 72,
    rainCount: 420,
    dprStart: 1.5,
    dprFloor: 0.75,
    targetMs: 18,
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
  },
  low: {
    terrainStep: 2,       // 80x80 grid (4x fewer terrain tris!)
    shadowSize: 512,
    maxConifers: 620,
    maxBroadleaf: 220,
    maxCrops: 360,
    maxReeds: 190,
    cloudPuffs: 36,
    rainCount: 200,
    dprStart: 1.0,
    dprFloor: 0.75,
    targetMs: 32,
  },
};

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

/* ---------------- Main async initializer ---------------- */
export async function initBasin({ canvas, story, tagBox, progress, setChapter, reduce }) {
  // 1. Fetch pre-baked metadata and binary buffer in parallel
  const [meta, buf] = await Promise.all([
    fetch('./assets/data/basin-meta.json?v=20261222').then((r) => r.json()),
    fetch('./assets/data/basin-data.bin?v=20261222').then((r) => r.arrayBuffer()),
  ]);
  await yieldMain();

  // Typed array views into the aligned binary buffer
  const L = meta.layout;
  const heightsI16 = new Int16Array(buf, L.heightsI16.offset, L.heightsI16.length);
  const aoU8 = new Uint8Array(buf, L.aoU8.offset, L.aoU8.length);
  const colorU8 = new Uint8Array(buf, L.colorU8.offset, L.colorU8.length);
  const metaU8 = new Uint8Array(buf, L.metaU8.offset, L.metaU8.length);
  const sideHeightsI16 = new Int16Array(buf, L.sideHeightsI16.offset, L.sideHeightsI16.length);
  const conifersF32 = new Float32Array(buf, L.conifersF32.offset, L.conifersF32.length);
  const broadleafF32 = new Float32Array(buf, L.broadleafF32.offset, L.broadleafF32.length);
  const cropsF32 = new Float32Array(buf, L.cropsF32.offset, L.cropsF32.length);
  const housesF32 = new Float32Array(buf, L.housesF32.offset, L.housesF32.length);
  const reedsF32 = new Float32Array(buf, L.reedsF32.offset, L.reedsF32.length);
  const vapourF32 = new Float32Array(buf, L.vapourF32.offset, L.vapourF32.length);

  // 2. Renderer, camera, quality tier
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
  let currentDpr = Math.min(devicePixelRatio || 1, cfg.dprStart);

  renderer.setPixelRatio(currentDpr);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = tierName === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(38, W / Hh, 0.5, 360);

  // Lighting: warm key sun + cool hemisphere sky + lightweight procedural IBL
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x4d4332, 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.8);
  sun.position.set(22, 28, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 4, far: 78 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);

  {
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(
      new THREE.SphereGeometry(40, 24, 12),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 vP; void main(){
          vec3 d = normalize(vP);
          float h = d.y;
          vec3 sky = mix(vec3(0.84, 0.90, 0.96), vec3(0.26, 0.50, 0.88), smoothstep(0.0, 0.72, h));
          sky = mix(vec3(0.28, 0.25, 0.20), sky, smoothstep(-0.14, 0.04, h));
          float s = max(dot(d, normalize(vec3(22.0, 28.0, 8.0))), 0.0);
          sky += vec3(1.0, 0.92, 0.78) * (pow(s, 260.0) * 18.0 + pow(s, 8.0) * 0.45);
          gl_FragColor = vec4(sky, 1.0);
        }`,
      }),
    ));
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(envScene, 0.03).texture;
    pmrem.dispose();
  }
  await yieldMain();

  // Shared animation uniforms (updated once per frame, zero buffer rewrites!)
  const uTime = { value: 0 };
  const uSnowline = { value: 9.6 };
  const uRich = { value: (425 - 280) / 520 };
  const uCropGrowth = { value: 1 + 0.3 * (1 - Math.exp(-(425 - 280) / 300)) };
  const uGs = { value: Math.max(0.2, 1.4 - (0.4 * 425) / 330) };

  // Deterministic helper for shader attributes
  let seed = 13;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  // 3. Terrain mesh from pre-baked binary (with GPU snowline, crop tint & baked AO!)
  const HALF = meta.half;
  const G0 = meta.grid;
  const step = cfg.terrainStep;
  const G = Math.floor((G0 - 1) / step) + 1;
  const NV = G * G;
  const posArr = new Float32Array(NV * 3);
  const colArr = new Float32Array(NV * 3);
  const aoArr = new Float32Array(NV);
  const metaArr = new Float32Array(NV * 2); // snowHeight, isField
  const cell = (HALF * 2) / (G - 1);
  const tmpColor = new THREE.Color();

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

      // Convert stored sRGB byte to linear for accurate AgX lighting
      tmpColor.setRGB(colorU8[si * 3] / 255, colorU8[si * 3 + 1] / 255, colorU8[si * 3 + 2] / 255, THREE.SRGBColorSpace);
      colArr[di * 3] = tmpColor.r;
      colArr[di * 3 + 1] = tmpColor.g;
      colArr[di * 3 + 2] = tmpColor.b;

      aoArr[di] = aoU8[si] / 255;
      metaArr[di * 2] = (metaU8[si * 2] / 255) * 18 - 2; // snowHeight
      metaArr[di * 2 + 1] = (metaU8[si * 2 + 1] & 1) ? 1 : 0; // isField
    }
  }
  const idxArr = new Uint32Array((G - 1) * (G - 1) * 6);
  let ip = 0;
  for (let iz = 0; iz < G - 1; iz++) {
    for (let ix = 0; ix < G - 1; ix++) {
      const a = iz * G + ix;
      const b = a + 1;
      const c = a + G;
      const d = c + 1;
      idxArr[ip++] = a; idxArr[ip++] = c; idxArr[ip++] = b;
      idxArr[ip++] = b; idxArr[ip++] = c; idxArr[ip++] = d;
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  terrainGeo.setAttribute('aAo', new THREE.BufferAttribute(aoArr, 1));
  terrainGeo.setAttribute('aMeta', new THREE.BufferAttribute(metaArr, 2));
  terrainGeo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowline = uSnowline;
    shader.uniforms.uRich = uRich;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aAo;\nattribute vec2 aMeta;\nvarying float vAo;\nvarying vec2 vMeta;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvAo = aAo;\nvMeta = aMeta;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uSnowline;\nuniform float uRich;\nvarying float vAo;\nvarying vec2 vMeta;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vMeta.y > 0.5) {
          diffuseColor.r *= 1.0 - uRich * 0.16;
          diffuseColor.g *= 1.0 + uRich * 0.10;
        }
        float snowK = smoothstep(uSnowline - 0.45, uSnowline + 0.55, vMeta.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.94), snowK);
        diffuseColor.rgb *= mix(0.45, 1.0, vAo);`,
      );
  };
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  terrain.castShadow = true;
  scene.add(terrain);
  await yieldMain();

  // 4. Cutaway block sides (soil, subsoil, aquifer, stratified bedrock) + dark base rim
  const BOT = meta.bot;
  const sideMat = new THREE.ShaderMaterial({
    uniforms: { uTime },
    side: THREE.DoubleSide,
    vertexShader: `attribute float aTop; attribute float aS; attribute float aShade;
      varying float vTop, vY, vS, vSh;
      void main() { vTop = aTop; vY = position.y; vS = aS; vSh = aShade; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying float vTop, vY, vS, vSh; uniform float uTime;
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
        vec3 aq = mix(vec3(0.11, 0.34, 0.56), vec3(0.26, 0.62, 0.86), flow * 0.65 + pore * 0.35);
        c = mix(c, aq, inAq * 0.92);
        float rk = smoothstep(wt - 2.05, wt - 2.45, vY);
        float strata = 0.8 + 0.22 * sin(vY * 6.5 + sin(vS * 0.55) * 1.8 + n * 1.2);
        vec3 rock = vec3(0.27, 0.27, 0.29) * strata * (0.86 + 0.28 * n);
        c = mix(c, rock, rk);
        // Subtle museum block edge darkening at bottom
        c *= smoothstep(0.0, 0.65, vY - ${BOT.toFixed(1)}) * 0.22 + 0.78;
        gl_FragColor = vec4(pow(c * vSh, vec3(2.2)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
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

  // 5. Clean non-clipping water shader (animated ripples + Fresnel sky reflection)
  const mkWaterMat = (shallow, deep, speed, freq, clipPlane = null) => new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uTime,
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
    fragmentShader: `uniform float uTime, uSpeed, uFreq, uHasClip;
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
        vec2 p1 = vW.xz * uFreq + vec2(uTime * uSpeed * 0.25, -uTime * uSpeed);
        vec2 p2 = vUv * (uFreq * 4.5) + vec2(-uTime * uSpeed * 0.15, -uTime * uSpeed * 2.2);
        float w = vn(p1) * 0.55 + vn(p2) * 0.45;
        vec3 n = normalize(vec3((vn(p1 + vec2(0.08, 0.0)) - w) * 1.4, 1.0, (vn(p1 + vec2(0.0, 0.08)) - w) * 1.4));
        vec3 V = normalize(cameraPosition - vW);
        vec3 L = normalize(vec3(22.0, 28.0, 8.0));
        float fres = 0.06 + 0.94 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
        vec3 skyRef = mix(vec3(0.55, 0.72, 0.85), vec3(0.24, 0.46, 0.76), max(reflect(-V, n).y, 0.0));
        vec3 base = mix(uDeep, uShallow, w * 0.65);
        vec3 col = mix(base, skyRef, fres * 0.68);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(n, H), 0.0), 90.0) * 1.15;
        col += vec3(1.0, 0.95, 0.85) * spec;
        gl_FragColor = vec4(col, 0.90);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const { reservoir: RC, wetland: WC, dam } = meta;
  const dT = new THREE.Vector3(dam.tx, 0, dam.tz);
  const dN = new THREE.Vector3(dam.nx, 0, dam.nz);

  // Clip reservoir strictly behind the arch dam curve in the shader (zero poke-through!)
  const lakeMat = mkWaterMat(0x286f86, 0x0b3342, 0.18, 0.75, { x: dam.x, z: dam.z, tx: dam.tx, tz: dam.tz });
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(RC.r + 3.0, 48).rotateX(-Math.PI / 2).translate(RC.x, RC.waterLevel, RC.z),
    lakeMat,
  );
  scene.add(lake);

  const wetMat = mkWaterMat(0x2e6f63, 0x163d37, 0.14, 0.85);
  const wet = new THREE.Mesh(
    new THREE.CircleGeometry(WC.r + 1.0, 40).rotateX(-Math.PI / 2).translate(WC.x, WC.waterLevel, WC.z),
    wetMat,
  );
  scene.add(wet);

  const riverMat = mkWaterMat(0x3a8496, 0x194f62, 0.65, 0.95);
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.upRiver, (u) => lerp(0.22, 0.52, u)), riverMat));
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.dnRiverA, (u) => lerp(0.52, 0.78, u)), riverMat));
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.dnRiverB, (u) => lerp(0.75, 0.86, u)), riverMat));
  scene.add(new THREE.Mesh(makeRibbonGeo(meta.canal, () => 0.13), riverMat));
  await yieldMain();

  // 6. Dam, spillway, powerhouse, barn, water tower, pylons & wind turbines (merged statics!)
  const shadow = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
  const damH = dam.top - dam.base;
  const damAng = Math.atan2(dN.x, dN.z);
  {
    const N = 36, P = [], I = [];
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * 2 - 1;
      const c = 1 - a * a;
      const cx = dam.x + dN.x * a * 3.8 - dT.x * c * 0.9;
      const cz = dam.z + dN.z * a * 3.8 - dT.z * c * 0.9;
      [[-0.22, dam.top], [0.22, dam.top], [0.85, dam.base], [-0.32, dam.base]].forEach(([o, y]) => {
        P.push(cx + dT.x * o, y, cz + dT.z * o);
      });
      if (i < N) {
        const b = i * 4;
        [[0, 1], [1, 2], [3, 0]].forEach(([m, n]) => I.push(b + m, b + 4 + m, b + n, b + n, b + 4 + m, b + 4 + n));
      }
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(I);
    g = g.toNonIndexed();
    g.computeVertexNormals();
    scene.add(shadow(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x999287, roughness: 0.88, side: THREE.DoubleSide, envMapIntensity: 0.4 }))));
  }

  const spillMat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: { uTime },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform float uTime;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      void main() {
        float streak = vn(vec2(vUv.x * 12.0, vUv.y * 5.0 + uTime * 3.8));
        float foam = smoothstep(0.35, 0.9, vn(vec2(vUv.x * 18.0, vUv.y * 10.0 + uTime * 5.2)));
        float baseFoam = smoothstep(0.28, 0.0, vUv.y);
        float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
        vec3 col = mix(vec3(0.55, 0.78, 0.88), vec3(0.96, 0.98, 1.0), clamp(streak * 0.65 + foam * 0.35 + baseFoam, 0.0, 1.0));
        gl_FragColor = vec4(col, edge * (0.62 + 0.34 * max(streak, baseFoam)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  [-0.9, 0.9].forEach((o) => {
    const c = 1 - (o / 3.6) ** 2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.58, damH * 0.92), spillMat);
    m.position.set(dam.x + dN.x * o + dT.x * (0.66 - c * 0.9), dam.base + damH * 0.5, dam.z + dN.z * o + dT.z * (0.66 - c * 0.9));
    m.rotation.y = Math.atan2(dT.x, dT.z);
    scene.add(m);
  });

  // Merge steel parts (silo, water tower tank, pivot frame) & dark metal parts (pylons) into 1 draw each!
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xd9dee2, metalness: 0.6, roughness: 0.35 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xcfcbc2, roughness: 0.85 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f4f5, roughness: 0.45 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x5b6670, metalness: 0.55, roughness: 0.48 });

  const steelGeos = [];
  const { farm, village, powerhouse: ph } = meta;
  const phMesh = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.8, 0.8), new THREE.MeshStandardMaterial({ color: 0xe6e0d3, roughness: 0.8 })));
  phMesh.position.set(ph.x, ph.y + 0.35, ph.z); phMesh.rotation.y = damAng; scene.add(phMesh);
  const phRoof = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.12, 0.92), new THREE.MeshStandardMaterial({ color: 0x2c6a8a, roughness: 0.45 })));
  phRoof.position.set(ph.x, ph.y + 0.8, ph.z); phRoof.rotation.y = damAng; scene.add(phRoof);

  const barn = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6), new THREE.MeshStandardMaterial({ color: 0x9b3a2b, roughness: 0.8 })));
  barn.position.set(farm.x, farm.y + 0.25, farm.z); scene.add(barn);
  const broof = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.3, 4).rotateY(Math.PI / 4), new THREE.MeshStandardMaterial({ color: 0x453732, flatShading: true })));
  broof.scale.set(1.05, 1, 0.72); broof.position.set(farm.x, farm.y + 0.65, farm.z); scene.add(broof);

  steelGeos.push(prepForMerge(new THREE.CylinderGeometry(0.2, 0.2, 0.9, 12).translate(farm.x + 0.75, farm.y + 0.45, farm.z + 0.1)));
  steelGeos.push(prepForMerge(new THREE.SphereGeometry(0.2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(farm.x + 0.75, farm.y + 0.9, farm.z + 0.1)));
  steelGeos.push(prepForMerge(new THREE.CylinderGeometry(0.2, 0.14, 0.45, 10).translate(village.x + 0.3, village.towerY + 1.15, village.z + 0.2)));
  scene.add(shadow(new THREE.Mesh(mergeGeometries(steelGeos, false), steelMat)));

  const tleg = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1, 6), concreteMat));
  tleg.position.set(village.x + 0.3, village.towerY + 0.5, village.z + 0.2); scene.add(tleg);

  // Centre pivot (rotates smoothly)
  const pivot = new THREE.Group();
  pivot.position.set(meta.pivot.x, meta.pivot.y + 0.32, meta.pivot.z);
  const pivGeos = [prepForMerge(new THREE.BoxGeometry(meta.pivot.r, 0.04, 0.05).translate(meta.pivot.r / 2, 0, 0))];
  for (let i = 1; i <= 3; i++) pivGeos.push(prepForMerge(new THREE.BoxGeometry(0.04, 0.3, 0.2).translate((meta.pivot.r * i) / 3, -0.15, 0)));
  pivot.add(new THREE.Mesh(mergeGeometries(pivGeos, false), steelMat));
  scene.add(pivot);

  // Wind turbines (merged static towers + 3 spinning hubs)
  const towerGeos = [];
  const bladeGeo = mergeGeometries([0, 1, 2].map((k) => {
    const b = new THREE.BoxGeometry(0.08, 1.45, 0.025).translate(0, 0.74, 0);
    b.rotateZ(k * 2.094395);
    return prepForMerge(b);
  }), false);
  const rotors = meta.turbines.map(([x, y, z]) => {
    const m = new THREE.CylinderGeometry(0.045, 0.1, 3.2, 8).translate(0, 1.6, 0);
    const n = new THREE.BoxGeometry(0.16, 0.16, 0.42).translate(0, 3.22, 0.05);
    const g = mergeGeometries([prepForMerge(m), prepForMerge(n)], false);
    g.rotateY(0.9);
    g.translate(x, y, z);
    towerGeos.push(g);

    const hub = new THREE.Group();
    const ox = Math.sin(0.9) * 0.3, oz = Math.cos(0.9) * 0.3;
    hub.position.set(x + ox, y + 3.22, z + oz);
    hub.rotation.y = 0.9;
    hub.add(shadow(new THREE.Mesh(bladeGeo, whiteMat)));
    scene.add(hub);
    return hub;
  });
  scene.add(shadow(new THREE.Mesh(mergeGeometries(towerGeos, false), whiteMat)));

  // Pylons (merged into 1 draw call!)
  const pylonGeos = [];
  meta.pylons.forEach(([x, y, z]) => {
    const parts = [
      prepForMerge(new THREE.CylinderGeometry(0.03, 0.13, 2.3, 4).translate(0, 1.15, 0)),
      prepForMerge(new THREE.BoxGeometry(0.9, 0.035, 0.035).translate(0, 2.0, 0)),
      prepForMerge(new THREE.BoxGeometry(0.7, 0.035, 0.035).translate(0, 1.65, 0)),
    ];
    const g = mergeGeometries(parts, false);
    g.rotateY(meta.pdir);
    g.translate(x, y, z);
    pylonGeos.push(g);
  });
  scene.add(shadow(new THREE.Mesh(mergeGeometries(pylonGeos, false), darkMetalMat)));

  // Power-line wires
  const wireMat = new THREE.LineBasicMaterial({ color: 0x1d2328, transparent: true, opacity: 0.78 });
  meta.wires.forEach((line) => {
    const pts = line.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
  });
  await yieldMain();

  // 7. Instanced forest, crops, village, solar, reeds (drastically fewer draw calls & tris!)
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  // Conifers: 3-tier merged crown (1 draw!) + trunk (1 draw!)
  const nCon = Math.min(cfg.maxConifers, meta.counts.conifers);
  const conCrownGeo = mergeGeometries([
    prepForMerge(new THREE.ConeGeometry(0.36, 0.78, 7).translate(0, 0.54, 0)),
    prepForMerge(new THREE.ConeGeometry(0.27, 0.64, 7).translate(0, 0.94, 0)),
    prepForMerge(new THREE.ConeGeometry(0.16, 0.52, 7).translate(0, 1.32, 0)),
  ], false);
  const conTrunkGeo = new THREE.CylinderGeometry(0.04, 0.06, 0.34, 5).translate(0, 0.16, 0);
  const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.88, envMapIntensity: 0.42 });
  const conCrownM = new THREE.InstancedMesh(conCrownGeo, leafMat, nCon);
  const conTrunkM = new THREE.InstancedMesh(conTrunkGeo, new THREE.MeshStandardMaterial({ color: 0x423124, roughness: 0.95 }), nCon);
  for (let i = 0; i < nCon; i++) {
    const o = i * 8;
    const x = conifersF32[o], y = conifersF32[o + 1], z = conifersF32[o + 2], s = conifersF32[o + 3], ry = conifersF32[o + 4];
    dummy.position.set(x, y, z); dummy.rotation.set(0, ry, 0); dummy.scale.setScalar(s); dummy.updateMatrix();
    conCrownM.setMatrixAt(i, dummy.matrix);
    conTrunkM.setMatrixAt(i, dummy.matrix);
    cTmp.setRGB(conifersF32[o + 5], conifersF32[o + 6], conifersF32[o + 7], THREE.SRGBColorSpace);
    conCrownM.setColorAt(i, cTmp);
  }
  conCrownM.castShadow = true; conCrownM.receiveShadow = true;
  scene.add(conCrownM, conTrunkM);

  // Broadleaf: merged double low-poly crown (1 draw!) + trunk (1 draw!)
  const nBroad = Math.min(cfg.maxBroadleaf, meta.counts.broadleaf);
  const bCrownGeo = mergeGeometries([
    prepForMerge(new THREE.IcosahedronGeometry(0.95, 1).translate(0, 1.05, 0)),
    prepForMerge(new THREE.IcosahedronGeometry(0.68, 1).translate(0.55, 0.82, 0.25)),
  ], false);
  const bTrunkGeo = new THREE.CylinderGeometry(0.08, 0.14, 1.0, 5).translate(0, 0.5, 0);
  const broadCrownM = new THREE.InstancedMesh(bCrownGeo, leafMat, nBroad);
  const broadTrunkM = new THREE.InstancedMesh(bTrunkGeo, new THREE.MeshStandardMaterial({ color: 0x4b392b, roughness: 0.95 }), nBroad);
  for (let i = 0; i < nBroad; i++) {
    const o = i * 9;
    const x = broadleafF32[o], y = broadleafF32[o + 1], z = broadleafF32[o + 2], sx = broadleafF32[o + 3], sy = broadleafF32[o + 4], ry = broadleafF32[o + 5];
    dummy.position.set(x, y, z); dummy.rotation.set(0, ry, 0); dummy.scale.set(sx, sy, sx); dummy.updateMatrix();
    broadCrownM.setMatrixAt(i, dummy.matrix);
    broadTrunkM.setMatrixAt(i, dummy.matrix);
    cTmp.setRGB(broadleafF32[o + 6], broadleafF32[o + 7], broadleafF32[o + 8], THREE.SRGBColorSpace);
    broadCrownM.setColorAt(i, cTmp);
  }
  broadCrownM.castShadow = tierName !== 'low'; broadCrownM.receiveShadow = true;
  scene.add(broadCrownM, broadTrunkM);

  // Crops (wheat & canola tufts — 100% GPU growth & CO2 tint!)
  const nCrop = Math.min(cfg.maxCrops, meta.counts.crops);
  const cropGeo = mergeGeometries([
    prepForMerge(new THREE.ConeGeometry(0.06, 0.24, 4).translate(-0.04, 0.12, 0)),
    prepForMerge(new THREE.ConeGeometry(0.055, 0.22, 4).translate(0.05, 0.11, 0.03)),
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
        vec3 baseCrop = mix(vec3(0.60, 0.42, 0.09), vec3(0.69, 0.56, 0.05), vCropType);
        diffuseColor.rgb = mix(baseCrop, vec3(0.28, 0.42, 0.07), uRich * 0.42);`);
  };
  const cropM = new THREE.InstancedMesh(cropGeo, cropMat, nCrop);
  for (let i = 0; i < nCrop; i++) {
    const o = i * 5;
    dummy.position.set(cropsF32[o], cropsF32[o + 1], cropsF32[o + 2]);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.scale.setScalar(cropsF32[o + 3]);
    dummy.updateMatrix();
    cropM.setMatrixAt(i, dummy.matrix);
    cropTypeArr[i] = cropsF32[o + 4];
  }
  cropGeo.setAttribute('aCropType', new THREE.InstancedBufferAttribute(cropTypeArr, 1));
  cropM.receiveShadow = true;
  scene.add(cropM);

  // Village houses (walls + pitched roofs = 2 draw calls)
  const nH = meta.counts.houses;
  const wallCols = [0xf0e6d2, 0xe6d3b8, 0xf5efe6, 0xd9c7ad];
  const roofCols = [0xb5533a, 0x8c3f2e, 0x5b5f66, 0xa64b35];
  const wallM = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), nH);
  const roofM = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 4), new THREE.MeshStandardMaterial({ roughness: 0.78, flatShading: true }), nH);
  for (let i = 0; i < nH; i++) {
    const o = i * 8;
    const x = housesF32[o], y = housesF32[o + 1], z = housesF32[o + 2];
    const w = housesF32[o + 3], hh = housesF32[o + 4], d = housesF32[o + 5], ry = housesF32[o + 6], vi = housesF32[o + 7] | 0;
    dummy.position.set(x, y + hh / 2, z); dummy.rotation.set(0, ry, 0); dummy.scale.set(w, hh, d); dummy.updateMatrix();
    wallM.setMatrixAt(i, dummy.matrix); wallM.setColorAt(i, cTmp.setHex(wallCols[vi % 4]));
    dummy.position.set(x, y + hh + 0.065, z); dummy.rotation.set(0, ry + Math.PI / 4, 0); dummy.scale.set(w * 0.82, 0.15, d * 0.82); dummy.updateMatrix();
    roofM.setMatrixAt(i, dummy.matrix); roofM.setColorAt(i, cTmp.setHex(roofCols[vi % 4]));
  }
  wallM.castShadow = true; wallM.receiveShadow = true;
  roofM.castShadow = true; roofM.receiveShadow = true;
  scene.add(wallM, roofM);

  // Solar farm (panels + posts = 2 draw calls)
  const solN = meta.solar.length;
  const solM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.03, 0.5), new THREE.MeshStandardMaterial({ color: 0x0e1d3a, metalness: 0.45, roughness: 0.25, envMapIntensity: 0.85 }), solN);
  const solPostM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.26, 0.04), steelMat, solN);
  meta.solar.forEach(([x, y, z], i) => {
    dummy.position.set(x, y + 0.24, z); dummy.rotation.set(0.5, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
    solM.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x, y + 0.12, z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
    solPostM.setMatrixAt(i, dummy.matrix);
  });
  solM.receiveShadow = true;
  scene.add(solM, solPostM);

  // Wetland reeds with GPU wind sway
  const nReed = Math.min(cfg.maxReeds, meta.counts.reeds);
  const reedMat = new THREE.MeshStandardMaterial({ roughness: 0.9 });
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
  const reedM = new THREE.InstancedMesh(new THREE.ConeGeometry(0.035, 0.52, 4).translate(0, 0.26, 0), reedMat, nReed);
  for (let i = 0; i < nReed; i++) {
    const o = i * 8;
    dummy.position.set(reedsF32[o], reedsF32[o + 1], reedsF32[o + 2]);
    dummy.rotation.set(0, reedsF32[o + 4], 0);
    dummy.scale.setScalar(reedsF32[o + 3]);
    dummy.updateMatrix();
    reedM.setMatrixAt(i, dummy.matrix);
    cTmp.setRGB(reedsF32[o + 5], reedsF32[o + 6], reedsF32[o + 7], THREE.SRGBColorSpace);
    reedM.setColorAt(i, cTmp);
  }
  scene.add(reedM);
  await yieldMain();

  // 8. 100% GPU-animated clouds, rain, vapour, mist, energy pulses, CO2 & birds!
  // Clouds: 1 single InstancedMesh billboarded puff shader (replaces 180 Sprite draw calls!)
  const cloudCenters = [
    [-11, 16.5, -12, 1.5, 1], [-5.5, 15.5, -13.5, 1.1, 1], [-13.5, 15.8, -5, 1.2, 1],
    [3, 14.5, -11, 0.9, 0], [-1, 13.6, 9, 0.8, 0], [11, 13.2, 3, 0.9, 0],
  ];
  const puffsPerCloud = Math.max(4, Math.floor(cfg.cloudPuffs / cloudCenters.length));
  const totalPuffs = puffsPerCloud * cloudCenters.length;
  const puffGeo = new THREE.PlaneGeometry(1, 1);
  const pCenter = new Float32Array(totalPuffs * 3);
  const pMeta = new Float32Array(totalPuffs * 4); // scale, phase, shade, cloudY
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
      const v = (wet ? 0.58 : 0.78) + (0.24 * py) / (1.25 * s);
      pMeta[idx * 4] = s * (1.8 + rnd() * 1.9);
      pMeta[idx * 4 + 1] = ph;
      pMeta[idx * 4 + 2] = v;
      pMeta[idx * 4 + 3] = wet ? 0.5 : 0.42;
    }
  });
  puffGeo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(pCenter, 3));
  puffGeo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(pMeta, 4));
  const cloudMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime },
    vertexShader: `attribute vec3 aCenter; attribute vec4 aMeta; uniform float uTime;
      varying vec2 vUv; varying vec2 vShadeOp;
      void main() {
        vUv = uv;
        vShadeOp = aMeta.zw;
        vec3 c = aCenter;
        c.x += sin(uTime * 0.05 + aMeta.y) * 2.0;
        c.z += cos(uTime * 0.04 + aMeta.y) * 1.1;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = c + (right * position.x + up * position.y) * aMeta.x;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `varying vec2 vUv; varying vec2 vShadeOp;
      void main() {
        vec2 d = vUv - 0.5;
        float r = length(d) * 2.0;
        float alpha = smoothstep(1.0, 0.25, r);
        alpha = alpha * alpha * vShadeOp.y;
        if (alpha < 0.01) discard;
        float topLight = smoothstep(-0.35, 0.45, d.y) * 0.22 + 0.85;
        vec3 col = vec3(vShadeOp.x * topLight);
        col.b *= 1.03;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const clouds = new THREE.InstancedMesh(puffGeo, cloudMat, totalPuffs);
  clouds.frustumCulled = false;
  scene.add(clouds);

  // Rain: GPU-animated LineSegments (zero buffer rewrites!)
  const RAIN = cfg.rainCount;
  const rainPos = new Float32Array(RAIN * 6);
  const rainMeta = new Float32Array(RAIN * 4); // speed, seedU, phase, isTop
  const rainCloud = new Float32Array(RAIN * 4); // cloudY, bottomY, cloudPhase, 0
  for (let i = 0; i < RAIN; i++) {
    const wc = wetCenters[i % wetCenters.length];
    const ox = wc.cx + (rnd() - 0.5) * 4.8 * wc.s;
    const oz = wc.cz + (rnd() - 0.5) * 2.4 * wc.s;
    const sp = 0.48 + rnd() * 0.48;
    const su = rnd();
    for (let v = 0; v < 2; v++) {
      const vi = (i * 2 + v) * 3;
      rainPos[vi] = ox; rainPos[vi + 1] = 0; rainPos[vi + 2] = oz;
      const mi = (i * 2 + v) * 4;
      rainMeta[mi] = sp; rainMeta[mi + 1] = su; rainMeta[mi + 2] = v; rainMeta[mi + 3] = 0;
      rainCloud[mi] = wc.cy - 0.4; rainCloud[mi + 1] = 5.4; rainCloud[mi + 2] = wc.ph; rainCloud[mi + 3] = 0;
    }
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  rainGeo.setAttribute('aMeta', new THREE.BufferAttribute(rainMeta, 4));
  rainGeo.setAttribute('aCloud', new THREE.BufferAttribute(rainCloud, 4));
  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime },
    vertexShader: `attribute vec4 aMeta; attribute vec4 aCloud; uniform float uTime;
      varying float vFade;
      void main() {
        float u = fract(aMeta.y + uTime * aMeta.x * 0.9);
        float y = mix(aCloud.x, aCloud.y, u);
        vec3 p = position;
        p.x += sin(uTime * 0.05 + aCloud.z) * 2.0 - aMeta.z * 0.05;
        p.y = y - aMeta.z * 0.52;
        p.z += cos(uTime * 0.04 + aCloud.z) * 1.1;
        vFade = smoothstep(0.0, 0.1, u) * smoothstep(1.0, 0.85, u);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `varying float vFade;
      void main() { gl_FragColor = vec4(vec3(0.80, 0.90, 0.97), 0.30 * vFade); }`,
  });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.frustumCulled = false;
  scene.add(rain);

  // Vapour (ET from reservoir/wetland/crops) — GPU-animated Points!
  const vGeo = new THREE.BufferGeometry();
  const vPos = new Float32Array(meta.counts.vapour * 3);
  const vSeed = new Float32Array(meta.counts.vapour * 2);
  for (let i = 0; i < meta.counts.vapour; i++) {
    vPos[i * 3] = vapourF32[i * 4];
    vPos[i * 3 + 1] = vapourF32[i * 4 + 1];
    vPos[i * 3 + 2] = vapourF32[i * 4 + 2];
    vSeed[i * 2] = vapourF32[i * 4 + 3];
    vSeed[i * 2 + 1] = i;
  }
  vGeo.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
  vGeo.setAttribute('aSeed', new THREE.BufferAttribute(vSeed, 2));
  const vapMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime, uGs },
    vertexShader: `attribute vec2 aSeed; uniform float uTime; varying float vAlpha;
      void main() {
        float u = fract(aSeed.x + uTime * 0.12);
        vec3 p = position + vec3(sin(u * 5.0 + aSeed.y) * 0.3, u * 3.5, cos(u * 4.0 + aSeed.y) * 0.2);
        vAlpha = smoothstep(0.0, 0.2, u) * smoothstep(1.0, 0.65, u);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(240.0 / -mv.z, 2.0, 14.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform float uGs; varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float op = 0.16 + 0.22 * min(1.0, uGs);
        gl_FragColor = vec4(1.0, 1.0, 1.0, (1.0 - d * d) * vAlpha * op);
      }`,
  });
  const vapPts = new THREE.Points(vGeo, vapMat);
  vapPts.frustumCulled = false;
  scene.add(vapPts);

  // Spillway mist — GPU-animated Points!
  const MIST = 48;
  const mPos = new Float32Array(MIST * 3);
  const mSeed = new Float32Array(MIST * 2);
  for (let i = 0; i < MIST; i++) {
    const o = i % 2 ? 0.9 : -0.9;
    mPos[i * 3] = dam.x + dN.x * o + Math.sin(i) * 0.28;
    mPos[i * 3 + 1] = dam.base + 0.45;
    mPos[i * 3 + 2] = dam.z + dN.z * o + Math.cos(i) * 0.28;
    mSeed[i * 2] = rnd(); mSeed[i * 2 + 1] = i;
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  mGeo.setAttribute('aSeed', new THREE.BufferAttribute(mSeed, 2));
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime, uDir: { value: new THREE.Vector2(dT.x, dT.z) } },
    vertexShader: `attribute vec2 aSeed; uniform float uTime; uniform vec2 uDir; varying float vAlpha;
      void main() {
        float u = fract(aSeed.x + uTime * 0.55);
        vec3 p = position + vec3(uDir.x * (0.9 + u * 1.1), sin(u * 3.14159) * 0.72, uDir.y * (0.9 + u * 1.1));
        vAlpha = smoothstep(0.0, 0.15, u) * smoothstep(1.0, 0.2, u);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(320.0 / -mv.z, 3.0, 22.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(0.92, 0.96, 1.0, (1.0 - d * d) * vAlpha * 0.48);
      }`,
  });
  const mistPts = new THREE.Points(mGeo, mistMat);
  mistPts.frustumCulled = false;
  scene.add(mistPts);

  // Power-line energy pulses: sample pre-baked wire DataTexture inside vertex shader!
  const wireLen = meta.wires[0].length;
  const wireTexData = new Float32Array(wireLen * 2 * 4);
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < wireLen; i++) {
      const idx = (row * wireLen + i) * 4;
      const p = meta.wires[row][i];
      wireTexData[idx] = p[0]; wireTexData[idx + 1] = p[1]; wireTexData[idx + 2] = p[2]; wireTexData[idx + 3] = 1;
    }
  }
  const wireTex = new THREE.DataTexture(wireTexData, wireLen, 2, THREE.RGBAFormat, THREE.FloatType);
  wireTex.minFilter = THREE.LinearFilter;
  wireTex.magFilter = THREE.LinearFilter;
  wireTex.needsUpdate = true;
  const PULSE = 36;
  const pulseIdx = new Float32Array(PULSE * 2); // u0, row
  for (let i = 0; i < PULSE; i++) { pulseIdx[i * 2] = i / PULSE; pulseIdx[i * 2 + 1] = i % 2; }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PULSE * 3), 3));
  pGeo.setAttribute('aPulse', new THREE.BufferAttribute(pulseIdx, 2));
  const pulseMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime, uWireTex: { value: wireTex } },
    vertexShader: `attribute vec2 aPulse; uniform float uTime; uniform sampler2D uWireTex;
      void main() {
        float u = fract(aPulse.x + uTime * 0.09);
        vec3 p = texture2D(uWireTex, vec2(u, (aPulse.y + 0.5) * 0.5)).xyz;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(280.0 / -mv.z, 3.0, 16.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(1.0, 0.70, 0.34, pow(1.0 - d, 1.8));
      }`,
  });
  const pulsePts = new THREE.Points(pGeo, pulseMat);
  pulsePts.frustumCulled = false;
  scene.add(pulsePts);

  // CO2 molecules: 2 InstancedMeshes (Carbon + 2×Oxygen) animated on GPU! (replaces 180 Meshes!)
  const MAX_CO2 = 60;
  const co2Base = new Float32Array(MAX_CO2 * 4); // x, y0, z, speed
  const co2Rot = new Float32Array(MAX_CO2 * 2);  // rx, ry
  for (let i = 0; i < MAX_CO2; i++) {
    co2Base[i * 4] = (rnd() - 0.5) * 32;
    co2Base[i * 4 + 1] = 8.2 + rnd() * 9.5;
    co2Base[i * 4 + 2] = (rnd() - 0.5) * 32;
    co2Base[i * 4 + 3] = 0.16 + rnd() * 0.28;
    co2Rot[i * 2] = rnd() * 6.28;
    co2Rot[i * 2 + 1] = rnd() * 6.28;
  }
  const makeCo2Mat = (color, isOxygen) => new THREE.ShaderMaterial({
    uniforms: { uTime, uCol: { value: new THREE.Color(color) } },
    vertexShader: `attribute vec4 aBase; attribute vec2 aRot; ${isOxygen ? 'attribute float aSide;' : ''}
      uniform float uTime; varying vec3 vN;
      void main() {
        float y = 8.0 + mod(aBase.y - 8.0 + uTime * aBase.w * 0.6, 11.0);
        float ay = aRot.y + uTime * 0.42;
        float ax = aRot.x + uTime * 0.25;
        vec3 local = position ${isOxygen ? '+ vec3(aSide * 0.19, 0.0, 0.0)' : ''};
        float cy = cos(ay), sy = sin(ay), cx = cos(ax), sx = sin(ax);
        vec3 p = vec3(local.x, local.y * cx - local.z * sx, local.y * sx + local.z * cx);
        p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
        vec3 rn = vec3(normal.x, normal.y * cx - normal.z * sx, normal.y * sx + normal.z * cx);
        vN = normalize(vec3(rn.x * cy + rn.z * sy, rn.y, -rn.x * sy + rn.z * cy));
        vec3 wp = vec3(aBase.x, y, aBase.z) + p;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `uniform vec3 uCol; varying vec3 vN;
      void main() {
        vec3 L = normalize(vec3(22.0, 28.0, 8.0));
        float diff = max(dot(normalize(vN), L), 0.0) * 0.78 + 0.28;
        gl_FragColor = vec4(uCol * diff, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const cGeo = new THREE.SphereGeometry(0.12, 10, 8);
  cGeo.setAttribute('aBase', new THREE.InstancedBufferAttribute(co2Base, 4));
  cGeo.setAttribute('aRot', new THREE.InstancedBufferAttribute(co2Rot, 2));
  const co2C = new THREE.InstancedMesh(cGeo, makeCo2Mat(0x3b4252, false), MAX_CO2);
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
  const co2O = new THREE.InstancedMesh(oGeo, makeCo2Mat(0xc9453d, true), MAX_CO2 * 2);
  co2O.frustumCulled = false;
  scene.add(co2C, co2O);

  // Birds: 1 InstancedMesh circling the wetland with GPU wing flap!
  const NB = 11;
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, -0.04, 0.2, 0, 0, 0, 0, 0.05,
    0, 0, -0.04, 0, 0, 0.05, -0.2, 0, 0,
  ], 3));
  const bData = new Float32Array(NB * 4); // a0, rad, y, sp
  const bPhase = new Float32Array(NB);
  for (let i = 0; i < NB; i++) {
    bData[i * 4] = i * 0.55 + rnd();
    bData[i * 4 + 1] = 2.0 + rnd() * 2.4;
    bData[i * 4 + 2] = WC.waterLevel + 2.0 + rnd() * 1.6;
    bData[i * 4 + 3] = 0.35 + rnd() * 0.15;
    bPhase[i] = rnd() * 6.28;
  }
  birdGeo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(bData, 4));
  birdGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(bPhase, 1));
  const birdMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime, uWC: { value: new THREE.Vector2(WC.x, WC.z) } },
    vertexShader: `attribute vec4 aOrbit; attribute float aPhase; uniform float uTime; uniform vec2 uWC;
      void main() {
        float a = aOrbit.x + uTime * aOrbit.w;
        vec3 p = position;
        p.y += abs(p.x) * sin(uTime * 9.0 + aPhase) * 0.65;
        float ca = cos(-a), sa = sin(-a);
        vec3 rp = vec3(p.x * ca + p.z * sa, p.y, -p.x * sa + p.z * ca);
        vec3 wp = vec3(uWC.x + cos(a) * aOrbit.y, aOrbit.z + sin(uTime * 0.7 + aPhase) * 0.3, uWC.y + sin(a) * aOrbit.y * 0.8) + rp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `void main() { gl_FragColor = vec4(0.96, 0.96, 0.93, 1.0); }`,
  });
  const birds = new THREE.InstancedMesh(birdGeo, birdMat, NB);
  birds.frustumCulled = false;
  scene.add(birds);

  // 9. Labels (updated only when position/opacity changes; clear of header & chapter dots)
  tagBox.innerHTML = '';
  const tags = meta.labels.map((l) => {
    const el = document.createElement('div');
    el.className = 'tag';
    el.textContent = l.text;
    el.style.color = l.color;
    tagBox.appendChild(el);
    return { el, p: l.pos ? new THREE.Vector3(l.pos[0], l.pos[1], l.pos[2]) : null, ch: l.ch, lx: -1, ly: -1, on: -1 };
  });

  // 10. Camera keyframes & pointer drag-to-rotate
  const KF = [
    { az: 0.62, el: 0.50, d: 70, t: [0, 1.5, 0] },
    { az: 0.5, el: 0.2, d: 38, t: [-8, 9, -9.5] },
    { az: 0.55, el: 0.42, d: 17, t: [-5.6, 3.6, -5.6] },
    { az: -0.25, el: 0.42, d: 17, t: [4, 1.6, 5] },
    { az: 0.3, el: 0.36, d: 23, t: [-12.8, 5.6, 7.5] },
    { az: 1.05, el: 0.4, d: 15, t: [12, 1.2, 11.5] },
  ];
  let dragAz = 0, dragEl = 0, drag = null;
  let visible = true;
  let ready = false;
  let pageActive = document.visibilityState !== 'hidden';
  let raf = 0;
  let last = performance.now();
  function poke() { if (ready && !raf && visible && pageActive) raf = requestAnimationFrame(frame); }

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
    renderer.setSize(W, Hh, false);
    cam.aspect = W / Hh;
    if (W >= 900) cam.setViewOffset(W, Hh, -W * 0.23, 0, W, Hh);
    else cam.setViewOffset(W, Hh, 0, Hh * 0.17, W, Hh);
    cam.updateProjectionMatrix();
    poke();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  // Pre-compile WebGL shaders asynchronously to eliminate the main-thread compile spike
  if (typeof renderer.compileAsync === 'function') {
    await renderer.compileAsync(scene, cam);
  }
  await yieldMain();

  // 11. Render loop with dynamic DPR scaling & visibility pausing
  const wp = new THREE.Vector3();
  const look = new THREE.Vector3();
  const co2LabelPos = new THREE.Vector3(co2Base[8], 13.5, co2Base[10]);
  let t = 0;
  let ppmNow = -1;
  let emaDt = cfg.targetMs;
  let framesSinceScale = 0;

  function frame(now) {
    raf = 0;
    const rawDt = now - last;
    const dt = Math.max(0, Math.min(0.05, rawDt / 1000));
    last = now;
    if (!reduce) t += dt;

    // Adaptive pixel ratio control driven by measured frame time
    if (!reduce && rawDt > 1 && rawDt < 250) {
      emaDt = emaDt * 0.92 + rawDt * 0.08;
      if (++framesSinceScale >= 45) {
        framesSinceScale = 0;
        const maxDpr = Math.min(devicePixelRatio || 1, cfg.dprStart);
        if (emaDt > cfg.targetMs * 1.25 && currentDpr > cfg.dprFloor) {
          currentDpr = Math.max(cfg.dprFloor, +(currentDpr - 0.15).toFixed(2));
          renderer.setPixelRatio(currentDpr);
          renderer.setSize(W, Hh, false);
        } else if (emaDt < cfg.targetMs * 0.7 && currentDpr < maxDpr) {
          currentDpr = Math.min(maxDpr, +(currentDpr + 0.1).toFixed(2));
          renderer.setPixelRatio(currentDpr);
          renderer.setSize(W, Hh, false);
        }
      }
    }

    // CO2 slider updates purely via shader uniforms + instance counts (zero CPU geometry rebuild!)
    const ppm = window.__ppm || 425;
    if (ppm !== ppmNow) {
      ppmNow = ppm;
      const rich = (ppm - 280) / 520;
      uSnowline.value = 9.6 + ((ppm - 425) / 375) * 2.8;
      uRich.value = rich;
      uCropGrowth.value = 1 + 0.3 * (1 - Math.exp(-(ppm - 280) / 300));
      uGs.value = Math.max(0.2, 1.4 - (0.4 * ppm) / 330);
      const shown = Math.round(8 + rich * (MAX_CO2 - 8));
      co2C.count = shown;
      co2O.count = shown * 2;
    }

    // Scroll-driven camera keyframes
    const f = progress();
    const i = Math.min(KF.length - 2, Math.floor(f));
    const fr = f - i;
    const u = fr * fr * (3 - 2 * fr);
    const A = KF[i], B = KF[i + 1];
    const far = W < 900 ? 1.3 : 1;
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

    // Lightweight transform + uniform updates (zero buffer rewrites!)
    uTime.value = t;
    for (let j = 0; j < rotors.length; j++) rotors[j].rotation.z -= dt * (2 + j * 0.35);
    pivot.rotation.y = t * 0.12;
    co2LabelPos.y = 8.0 + ((5.5 + t * 0.15) % 9.5);

    renderer.render(scene, cam);

    // Labels: keep clear of header (top >= 92px) and chapter dots (right <= W - 110px on desktop)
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
    tier: tierName,
    dpr: currentDpr,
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

  // Trigger first frame cleanly
  ready = true;
  last = performance.now();
  poke();
}
