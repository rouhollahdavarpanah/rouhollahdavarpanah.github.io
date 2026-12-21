/* The 3D river basin: a lit block model of a catchment.
   Climate (clouds, rain, snow, CO2) -> water (river, reservoir, aquifer) -> food (fields)
   -> energy (hydropower, wind, solar, grid) -> ecosystem (forest, wetland, birds).
   Scrolling through #story moves the camera through the chapters. */
(function () {
  const canvas = document.getElementById('scene'), story = document.getElementById('story');
  const tagBox = document.getElementById('tags'), dotsBox = document.getElementById('dots');
  const chapters = [...document.querySelectorAll('#story .ch')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  dotsBox.innerHTML = chapters.map((c, i) => `<button type="button" data-i="${i}" aria-current="${i === 0}"><span>${c.dataset.l}</span><i></i></button>`).join('');
  dotsBox.addEventListener('click', e => { const b = e.target.closest('button'); if (b) scrollTo({ top: story.offsetTop + b.dataset.i * innerHeight, behavior: reduce ? 'auto' : 'smooth' }); });
  const dots = [...dotsBox.children];
  let chapter = 0;
  function setChapter(i) { if (i === chapter) return; chapter = i; dots.forEach((d, j) => d.setAttribute('aria-current', j === i)); }
  const progress = () => Math.min(chapters.length - 1, Math.max(0, (scrollY - story.offsetTop) / innerHeight));

  if (!window.THREE) { addEventListener('scroll', () => setChapter(Math.round(progress())), { passive: true }); return; }
  try { build(); } catch (err) { console.error(err); }

  function build() {
    const T = THREE;
    const small = innerWidth < 900;
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2));
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25;
    renderer.localClippingEnabled = true; renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    const scene = new T.Scene();
    const cam = new T.PerspectiveCamera(38, 1, 0.5, 400);

    /* light: a warm low sun and a cool sky */
    scene.add(new T.HemisphereLight(0xcfe8ff, 0x4a3b28, 0.3));
    { /* image based light from a small procedural sky with a sun */
      const envS = new T.Scene();
      envS.add(new T.Mesh(new T.SphereGeometry(50, 32, 16), new T.ShaderMaterial({ side: T.BackSide,
        vertexShader: `varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec3 vP;void main(){vec3 d=normalize(vP);float h=d.y;vec3 c=mix(vec3(.80,.86,.92),vec3(.22,.46,.88),smoothstep(0.,.75,h));c=mix(vec3(.26,.23,.19),c,smoothstep(-.12,.04,h));float s=max(dot(d,normalize(vec3(20.,26.,6.))),0.);c+=vec3(1.,.9,.72)*(pow(s,400.)*40.+pow(s,10.)*.5);gl_FragColor=vec4(c,1.);}` })));
      scene.environment = new T.PMREMGenerator(renderer).fromScene(envS, 0.02).texture; }
    const sun = new T.DirectionalLight(0xfff0d2, 3.1);
    sun.position.set(20, 26, 6); sun.castShadow = true;
    sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 90 });
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05;
    scene.add(sun);

    /* ---------- terrain ---------- */
    const HALF = 18, SEG = small ? 150 : 280;
    const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
    const vn = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
    const fbm = (x, y) => { let s = 0, a = .5, f = 1; for (let i = 0; i < 5; i++) { s += a * vn(x * f, y * f); f *= 2.03; a *= .5; } return s; };
    const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const lerp = (a, b, u) => a + (b - a) * u;
    /* tileable procedural textures: surface grain, surface relief and water ripples */
    const pn = (x, y, p) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), hh = (a, b) => hash(((a % p) + p) % p, ((b % p) + p) % p);
      const a = hh(xi, yi), b = hh(xi + 1, yi), c = hh(xi, yi + 1), d = hh(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
    const pf = (x, y, p, o) => { let sm = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { sm += a * pn(x * f, y * f, p * f); f *= 2; a *= .5; } return sm; };
    function makeTex(size, base, oct, mode, strength) { const hgt = new Float32Array(size * size); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) hgt[y * size + x] = pf(x / size * base, y / size * base, base, oct);
      const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'), im = g.createImageData(size, size), d = im.data;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = (y * size + x) * 4;
        if (mode === 'gray') { const v = 150 + (hgt[y * size + x] - .5) * 230; d[i] = d[i + 1] = d[i + 2] = Math.max(0, Math.min(255, v)); }
        else { const xl = hgt[y * size + (x + size - 1) % size], xr = hgt[y * size + (x + 1) % size], yu = hgt[((y + size - 1) % size) * size + x], yd = hgt[((y + 1) % size) * size + x]; let nx = (xl - xr) * strength, ny = (yu - yd) * strength; const l = Math.hypot(nx, ny, 1); d[i] = (nx / l * .5 + .5) * 255; d[i + 1] = (ny / l * .5 + .5) * 255; d[i + 2] = (1 / l * .5 + .5) * 255; }
        d[i + 3] = 255; }
      g.putImageData(im, 0, 0); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; if (mode === 'gray') t.colorSpace = T.SRGBColorSpace; return t; }
    const TS = small ? 128 : 256;
    const grainTex = makeTex(TS, 16, 4, 'gray'), reliefTex = makeTex(TS, 12, 4, 'n', 9), rippleTex = makeTex(TS, 7, 3, 'n', 6);
    grainTex.repeat.set(18, 18); reliefTex.repeat.set(18, 18);

    const river = new T.CatmullRomCurve3([[-16.5, -15.5], [-12.5, -12], [-9.5, -9.3], [-7, -7], [-4.4, -4.5], [-1.5, -1.6], [1.5, .6], [4.5, 3], [7.5, 6], [10.3, 9.4], [12.6, 12.2], [15.5, 14.6], [19, 17]].map(([x, z]) => new T.Vector3(x, 0, z)));
    const RP = 320, rpts = river.getSpacedPoints(RP);
    const RC = { x: -7.3, z: -7.3 }, RR = 3.5, WL = 4.7;            /* reservoir */
    const WC = { x: 12.4, z: 12.1 }, WR = 3.1;                        /* wetland */
    let iDam = 0; { let b = 1e9; rpts.forEach((p, i) => { const d = Math.hypot(p.x + 4.5, p.z + 4.6); if (d < b) { b = d; iDam = i; } }); }
    const uDam = iDam / RP;
    const bed = u => u < uDam ? Math.max(WL - 1.5, lerp(9.2, WL - 1.5, u / uDam)) : lerp(2.3, .45, (u - uDam) / (1 - uDam));
    function near(x, z) { let dmin = 1e9, k = 0; for (let i = 0; i <= RP; i += 2) { const dx = x - rpts[i].x, dz = z - rpts[i].z, d = dx * dx + dz * dz; if (d < dmin) { dmin = d; k = i; } } return [Math.sqrt(dmin), k / RP]; }
    const mtn = (x, z) => sstep(-2, 12, (-x - z) / 2);
    const WLV = bed(near(WC.x, WC.z)[1]) + .28;                       /* wetland water level */
    function H(x, z) {
      const s = mtn(x, z), [d, u] = near(x, z);
      const ridged = 1 - Math.abs(fbm(x * .16 + 9, z * .16 + 4) * 2 - 1);
      let h = 1.45 + ((-x - z) / 2 + 18) * .012 + (fbm(x * .25, z * .25) - .5) * .5 + s * (2.5 + 10.5 * (.35 + .9 * ridged * ridged) * (.6 + .6 * fbm(x * .09 + 2, z * .09)));
      const vw = lerp(.45, .85, u);
      h = lerp(bed(u) - .18, h, sstep(vw, vw + lerp(3.6, 2.4, sstep(.2, .6, u)), d));
      const dl = Math.hypot(x - RC.x, z - RC.z);
      if (dl < RR + 2) h = Math.min(h, WL - 1.7 + sstep(RR - 1.2, RR + 2, dl) * 6);
      const dw = Math.hypot(x - WC.x, z - WC.z);
      if (dw < WR + 1.2) h = Math.min(h, WLV - .45 + sstep(WR - 1.4, WR + 1.2, dw) * 1.6);
      return h;
    }

    /* land-use zones */
    const VIL = { x: 11, z: -9.5, r: 3.3 }, PIV = { x: -2.5, z: 11.5, r: 2.3 }, SOL = { x: -11.5, z: 12, w: 3.4, d: 2.6 };
    const FA = .32, fc = Math.cos(FA), fs = Math.sin(FA);
    function field(x, z) {                                             /* -> null or {type, edge} */
      if (Math.abs(x) > 17.3 || Math.abs(z) > 17.3 || mtn(x, z) > .045) return null;
      if (near(x, z)[0] < 1.9 || Math.hypot(x - WC.x, z - WC.z) < WR + 1.6 || Math.hypot(x - VIL.x, z - VIL.z) < VIL.r) return null;
      if (Math.abs(x - SOL.x) < SOL.w + .6 && Math.abs(z - SOL.z) < SOL.d + .6) return null;
      if (Math.hypot(x - PIV.x, z - PIV.z) < PIV.r + .3) return null;
      const a = (x * fc + z * fs) / 3.3, b = (-x * fs + z * fc) / 2.5, ca = Math.floor(a), cb = Math.floor(b);
      const e = Math.min(a - ca, 1 - (a - ca)) * 3.3, e2 = Math.min(b - cb, 1 - (b - cb)) * 2.5;
      return { type: Math.floor(hash(ca * 3.1 + 7, cb * 1.7) * 5), edge: Math.min(e, e2), row: (((b * 2.5) % .5) + .5) % .5 };
    }

    const geo = new T.PlaneGeometry(HALF * 2, HALF * 2, SEG, SEG); geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, NV = pos.count;
    for (let i = 0; i < NV; i++) pos.setY(i, H(pos.getX(i), pos.getZ(i)));
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal, colA = new Float32Array(NV * 3), baseC = new Float32Array(NV * 3), meta = new Float32Array(NV * 2); /* snow height, isField */
    const C = h => new T.Color(h);
    const pal = { snow: C(0xf2f5f8), rock: C(0x6d6862), rock2: C(0x857e73), forest: C(0x33492a), alpine: C(0x6a7648), grass: C(0x70823f), dry: C(0x958f56), sand: C(0xb9a67c),
      wheat: C(0xc4a554), green: C(0x577d34), fallow: C(0x77604a), young: C(0x7f9c50), canola: C(0xcdbb3c), hedge: C(0x33512b), lush: C(0x456f39), town: C(0x8f8e82), pivot: C(0x4f8f3a) };
    const fieldCols = [pal.wheat, pal.green, pal.fallow, pal.young, pal.canola];
    const tmp = new T.Color();
    for (let i = 0; i < NV; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), slope = 1 - nrm.getY(i), s = mtn(x, z), [d] = near(x, z), n1 = fbm(x * .7, z * .7);
      let isF = 0;
      if (slope > .42) tmp.copy(pal.rock).lerp(pal.rock2, n1);
      else if (s > .07) tmp.copy(pal.forest).lerp(pal.alpine, sstep(6.5, 9.5, y) * .9).lerp(pal.rock2, sstep(9, 11.5, y) * .8);
      else tmp.copy(pal.grass).lerp(pal.dry, n1 * .7);
      const f = field(x, z);
      if (f && slope < .2) { tmp.copy(fieldCols[f.type]).multiplyScalar(.86 + .2 * (f.row < .25 ? 1 : 0) + n1 * .08); if (f.edge < .16) tmp.copy(pal.hedge); isF = f.type === 2 ? 0 : 1; }
      const dp = Math.hypot(x - PIV.x, z - PIV.z);
      if (dp < PIV.r) { tmp.copy(pal.pivot).multiplyScalar(.85 + .25 * ((Math.atan2(z - PIV.z, x - PIV.x) + 7) % .5 < .25 ? 1 : 0)); isF = 1; }
      if (Math.hypot(x - VIL.x, z - VIL.z) < VIL.r - .4) tmp.lerp(pal.town, .55);
      if (Math.abs(x - SOL.x) < SOL.w && Math.abs(z - SOL.z) < SOL.d) tmp.copy(pal.dry).multiplyScalar(.9);
      const dw = Math.hypot(x - WC.x, z - WC.z);
      if (dw < WR + 1.6) tmp.lerp(pal.lush, .8);
      const vw = .9 + (1 - s) * .3; if (d < vw + .5) tmp.lerp(pal.sand, sstep(vw + .5, vw - .1, d) * .85);
      tmp.multiplyScalar(.92 + .16 * hash(x * 3, z * 3));
      baseC[i * 3] = tmp.r; baseC[i * 3 + 1] = tmp.g; baseC[i * 3 + 2] = tmp.b;
      meta[i * 2] = slope < .62 ? y + (n1 - .5) * 2.2 : -99; meta[i * 2 + 1] = isF;
    }
    geo.setAttribute('color', new T.BufferAttribute(colA, 3));
    const terrain = new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, roughness: .95, metalness: 0, map: grainTex, normalMap: reliefTex, normalScale: new T.Vector2(.9, .9), envMapIntensity: .55 }));
    terrain.receiveShadow = true; terrain.castShadow = true; scene.add(terrain);
    function paint(ppm) {
      const snowline = 9.6 + (ppm - 425) / 375 * 2.8, rich = (ppm - 280) / 520;
      for (let i = 0; i < NV; i++) {
        let r = baseC[i * 3], g = baseC[i * 3 + 1], b = baseC[i * 3 + 2];
        const k = sstep(snowline - .4, snowline + .5, meta[i * 2]);
        if (meta[i * 2 + 1]) { r *= 1 - rich * .18; g *= 1 + rich * .1; }
        colA[i * 3] = lerp(r, pal.snow.r, k); colA[i * 3 + 1] = lerp(g, pal.snow.g, k); colA[i * 3 + 2] = lerp(b, pal.snow.b, k);
      }
      geo.attributes.color.needsUpdate = true;
    }

    /* cut sides of the block: soil, aquifer and bedrock */
    const BOT = -5.2;
    const sideMat = new T.ShaderMaterial({ uniforms: { uT: { value: 0 } }, side: T.DoubleSide,
      vertexShader: `attribute float aTop;attribute float aS;attribute float aShade;varying float vTop,vY,vS,vSh;void main(){vTop=aTop;vY=position.y;vS=aS;vSh=aShade;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying float vTop,vY,vS,vSh;uniform float uT;
        float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        void main(){float dep=vTop-vY;float wt=min(vTop-.9,-.1+.35*sin(vS*.35));
          vec3 soil=vec3(.30,.20,.13),sub=vec3(.50,.39,.27),rock=vec3(.34,.33,.35),aq=vec3(.16,.47,.72);
          vec3 c=mix(soil,sub,smoothstep(.25,.9,dep));
          c*=.9+.2*h(floor(vec2(vS*9.,vY*9.)));
          float inAq=smoothstep(wt+.05,wt-.1,vY)*smoothstep(wt-2.4,wt-2.1,vY);
          vec2 g=vec2(vS*5.+uT*.15,vY*5.);float dots=smoothstep(.32,.18,length(fract(g)-.5));
          c=mix(c,mix(aq*.75,aq*1.35,dots),inAq*.9);
          float rk=smoothstep(wt-2.1,wt-2.5,vY);
          vec3 r=rock*(.8+.25*sin(vY*7.+sin(vS*.8)*2.))*(.9+.2*h(floor(vec2(vS*3.,vY*6.))));
          c=mix(c,r,rk);
          gl_FragColor=vec4(pow(c*vSh,vec3(2.2)),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    { const P = [], top = [], sv = [], sh = [], idx = []; let base = 0;
      const sides = [[-HALF, -HALF, 1, 0, .62], [HALF, -HALF, 0, 1, 1.0], [HALF, HALF, -1, 0, .9], [-HALF, HALF, 0, -1, .55]];
      sides.forEach(([x0, z0, dx, dz, shade], si) => { for (let i = 0; i <= SEG; i++) { const x = x0 + dx * i * 2 * HALF / SEG, z = z0 + dz * i * 2 * HALF / SEG, h = H(x, z), s = si * 36 + i * 36 / SEG;
          P.push(x, h, z, x, BOT, z); top.push(h, h); sv.push(s, s); sh.push(shade, shade); if (i < SEG) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } } base += (SEG + 1) * 2; });
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('aTop', new T.Float32BufferAttribute(top, 1)); g.setAttribute('aS', new T.Float32BufferAttribute(sv, 1)); g.setAttribute('aShade', new T.Float32BufferAttribute(sh, 1)); g.setIndex(idx);
      scene.add(new T.Mesh(g, sideMat)); }

    /* ---------- water ---------- */
    const dP = rpts[iDam], dT = river.getTangentAt(uDam).normalize(), dN = new T.Vector3(-dT.z, 0, dT.x);
    const mats = [];
    const mkWater = (col, rx, ry, vx, vy) => { const n = rippleTex.clone(); n.needsUpdate = true; n.repeat.set(rx, ry); const m = new T.MeshStandardMaterial({ color: col, roughness: .06, metalness: .3, normalMap: n, normalScale: new T.Vector2(.5, .5), transparent: true, opacity: .95, envMapIntensity: 1.5 }); mats.push([n, vx, vy]); return m; };
    const lakeMat = mkWater(0x0e3d4f, 6, 6, .012, .02);
    lakeMat.clippingPlanes = [new T.Plane(new T.Vector3(-dT.x, 0, -dT.z), dT.x * dP.x + dT.z * dP.z - .15)];
    const lake = new T.Mesh(new T.CircleGeometry(RR + 3.2, 64).rotateX(-Math.PI / 2).translate(RC.x, WL, RC.z), lakeMat); lake.receiveShadow = true; scene.add(lake);
    const wet = new T.Mesh(new T.CircleGeometry(WR + 1.3, 48).rotateX(-Math.PI / 2).translate(WC.x, WLV, WC.z), mkWater(0x1b4a42, 5, 5, .01, .014)); wet.receiveShadow = true; scene.add(wet);
    function ribbon(points, widthAt, yAt, mat) { const P = [], U = [], I = []; const n = points.length;
      for (let i = 0; i < n; i++) { const p = points[i], q = points[Math.min(n - 1, i + 1)], o = points[Math.max(0, i - 1)]; let tx = q.x - o.x, tz = q.z - o.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l; const w = widthAt(i / (n - 1)), y = yAt(p, i / (n - 1));
        P.push(p.x - tz * w, y, p.z + tx * w, p.x + tz * w, y, p.z - tx * w); U.push(0, i / (n - 1), 1, i / (n - 1)); if (i < n - 1) { const a = i * 2; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals(); const m = new T.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m; }
    const upN = iDam - 8;
    ribbon(rpts.slice(0, upN), u => lerp(.22, .5, u), (p, u) => bed(u * (upN - 1) / RP) + .16, mkWater(0x2a6a78, 1, 22, 0, -.5));
    const dn0 = iDam + 3, dnN = RP + 1 - dn0;
    ribbon(rpts.slice(dn0), u => lerp(.5, .85, u), (p, u) => bed((dn0 + u * (dnN - 1)) / RP) + .16, mkWater(0x1d5a6a, 1, 26, 0, -.35));
    /* irrigation canal from the river to the pivot field */
    const cA = rpts[Math.round(RP * .56)], canal = []; for (let i = 0; i <= 40; i++) { const u = i / 40, x = lerp(cA.x, PIV.x + 1.2, u) + Math.sin(u * 3.14) * -1.2, z = lerp(cA.z, PIV.z - 1.8, u); canal.push(new T.Vector3(x, 0, z)); }
    ribbon(canal, () => .13, p => H(p.x, p.z) + .07, mkWater(0x2a6a78, 1, 30, 0, -.4));

    /* ---------- dam and hydropower ---------- */
    const concrete = new T.MeshStandardMaterial({ color: 0xcfcbc2, roughness: .85 });
    const shadow = m => { m.castShadow = true; m.receiveShadow = true; return m; };
    const damBase = bed(uDam + .01) - .4, damTop = WL + .55, damH = damTop - damBase, ang = Math.atan2(dN.x, dN.z);
        { const N = 48, P = [], I = []; for (let i = 0; i <= N; i++) { const a = i / N * 2 - 1, c = 1 - a * a, cx = dP.x + dN.x * a * 3.8 - dT.x * c * .9, cz = dP.z + dN.z * a * 3.8 - dT.z * c * .9;
        [[-.2, damTop], [.2, damTop], [.85, damBase], [-.3, damBase]].forEach(([o, y]) => P.push(cx + dT.x * o, y, cz + dT.z * o));
        if (i < N) { const b = i * 4; [[0, 1], [1, 2], [3, 0]].forEach(([m, n]) => I.push(b + m, b + 4 + m, b + n, b + n, b + 4 + m, b + 4 + n)); } }
      let g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setIndex(I); g = g.toNonIndexed(); g.computeVertexNormals();
      const cm = new T.MeshStandardMaterial({ color: 0x8d887f, roughness: .92, side: T.DoubleSide, envMapIntensity: .35 }); scene.add(shadow(new T.Mesh(g, cm))); }
    const spillMat = new T.ShaderMaterial({ transparent: true, side: T.DoubleSide, uniforms: { uT: { value: 0 } }, vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 vUv;uniform float uT;void main(){float s=sin(vUv.y*26.+uT*9.+sin(vUv.x*20.)*1.5)*.5+.5;float e=smoothstep(0.,.2,vUv.x)*smoothstep(1.,.8,vUv.x);gl_FragColor=vec4(pow(mix(vec3(.62,.8,.88),vec3(.92),s),vec3(2.2)),e*(.7+.25*s));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
    [-.9, .9].forEach(o => { const c = 1 - (o / 3.6) ** 2, m = new T.Mesh(new T.PlaneGeometry(.55, damH * .92), spillMat); m.position.set(dP.x + dN.x * o + dT.x * (.66 - c * .9), damBase + damH * .5, dP.z + dN.z * o + dT.z * (.66 - c * .9)); m.rotation.y = Math.atan2(dT.x, dT.z); scene.add(m); });
    const phX = dP.x + dT.x * 1.7 + dN.x * 2.1, phZ = dP.z + dT.z * 1.7 + dN.z * 2.1, phY = H(phX, phZ);
    const ph = shadow(new T.Mesh(new T.BoxGeometry(1.5, .8, .8), new T.MeshStandardMaterial({ color: 0xe4dfd2, roughness: .8 }))); ph.position.set(phX, phY + .35, phZ); ph.rotation.y = ang; scene.add(ph);
    const phRoof = shadow(new T.Mesh(new T.BoxGeometry(1.6, .1, .9), new T.MeshStandardMaterial({ color: 0x2f6f8f, roughness: .5 }))); phRoof.position.set(phX, phY + .8, phZ); phRoof.rotation.y = ang; scene.add(phRoof);

    /* ---------- instancing helper ---------- */
    const dummy = new T.Object3D();
    function inst(g, mat, items, cast = true) { const m = new T.InstancedMesh(g, mat, items.length); items.forEach((it, i) => { dummy.position.set(it.x, it.y, it.z); dummy.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0); dummy.scale.set(it.sx || it.s || 1, it.sy || it.s || 1, it.sz || it.s || 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); if (it.c) m.setColorAt(i, it.c); });
      m.castShadow = cast; m.receiveShadow = true; scene.add(m); return m; }
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

    const tSites = [[-14, 3.2], [-15.6, 6], [-13.2, 8.6]];
    const clear = (x, z) => tSites.some(([a, b]) => Math.hypot(x - a, z - b) < 1.3) || Math.hypot(x - phX, z - phZ) < 1.4 || Math.hypot(x - dP.x, z - dP.z) < 1.2;

    /* ---------- forest ---------- */
    const con = [], broad = [];
    for (let i = 0; i < (small ? 9000 : 26000); i++) { const x = (rnd() - .5) * 35, z = (rnd() - .5) * 35, s = mtn(x, z); if (s < .06 || clear(x, z)) continue; const h = H(x, z); if (h > 9.3 || rnd() < sstep(6.5, 9.3, h)) continue;
      if (Math.hypot(x - RC.x, z - RC.z) < RR + 3 && h < WL + .25) continue; const [d] = near(x, z); if (d < .9) continue;
      const e = .3, sl = Math.abs(H(x + e, z) - h) + Math.abs(H(x, z + e) - h); if (sl > .42) continue;
      con.push({ x, y: h - .03, z, s: .3 + rnd() * .3, ry: rnd() * 6, c: new T.Color().setHSL(.29 + rnd() * .06, .34, .1 + rnd() * .07) }); }
    for (let i = 0; i < 6500; i++) { const x = (rnd() - .5) * 35, z = (rnd() - .5) * 35; if (mtn(x, z) > .1) continue; const [d] = near(x, z), dw = Math.hypot(x - WC.x, z - WC.z), f = field(x, z), dv = Math.hypot(x - VIL.x, z - VIL.z);
      const ok = (d > 1.15 && d < 2.1 && rnd() < .5) || (dw > WR + .5 && dw < WR + 2.2 && rnd() < .8) || (f && f.edge < .13 && rnd() < .5) || (dv < VIL.r && rnd() < .25) || (!f && d > 2 && dv > VIL.r && rnd() < .12);
      if (!ok || Math.hypot(x - PIV.x, z - PIV.z) < PIV.r + .2 || (Math.abs(x - SOL.x) < SOL.w + .3 && Math.abs(z - SOL.z) < SOL.d + .3)) continue; const h = H(x, z); if (h < WLV + .12) continue;
      broad.push({ x, y: h + .3, z, s: .17 + rnd() * .16, sy: .2 + rnd() * .17, ry: rnd() * 6, c: new T.Color().setHSL(.24 + rnd() * .07, .4, .17 + rnd() * .1) }); }
    const leaf = new T.MeshStandardMaterial({ roughness: .88, envMapIntensity: .5 });
    inst(new T.ConeGeometry(.33, .75, 9).translate(0, .52, 0), leaf, con);
    inst(new T.ConeGeometry(.25, .62, 9).translate(0, .92, 0), leaf, con);
    inst(new T.ConeGeometry(.15, .5, 9).translate(0, 1.3, 0), leaf, con);
    inst(new T.CylinderGeometry(.04, .06, .3, 5).translate(0, .12, 0), new T.MeshStandardMaterial({ color: 0x3f2f22 }), con, false);
    const crown = new T.IcosahedronGeometry(1, 2); { const q = crown.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i), z = q.getZ(i), k = .78 + .5 * fbm(x * 1.7 + 5, y * 1.7 + z * 1.7); q.setXYZ(i, x * k, y * k, z * k); } crown.computeVertexNormals(); }
    inst(crown, leaf, broad);
    inst(crown, leaf, broad.map(b => ({ x: b.x + b.s * .7, y: b.y - b.sy * .25, z: b.z + b.s * .3, s: b.s * .7, sy: b.sy * .7, ry: b.ry + 2, c: b.c })));
    inst(new T.CylinderGeometry(.025, .04, .32, 5), new T.MeshStandardMaterial({ color: 0x4a382a }), broad.map(b => ({ x: b.x, y: b.y - .2, z: b.z })), false);

    /* ---------- crops ---------- */
    const wheat = []; for (let x = -17; x <= 17; x += .17) for (let z = -17; z <= 17; z += .17) { const jx = x + (hash(x, z) - .5) * .08, jz = z + (hash(z, x) - .5) * .08, f = field(jx, jz); if (!f || f.edge < .22 || (f.type !== 0 && f.type !== 4)) continue; wheat.push({ x: jx, y: H(jx, jz), z: jz, s: .8 + hash(z, x) * .4, t: f.type }); }
    const wheatM = new T.InstancedMesh(new T.ConeGeometry(.045, .2, 4).translate(0, .1, 0), new T.MeshStandardMaterial({ roughness: .85, envMapIntensity: .4 }), Math.max(1, wheat.length)); wheatM.receiveShadow = true; scene.add(wheatM);
    const cW = new T.Color(0xcfae58), cCan = new T.Color(0xd8c640), cG = new T.Color(0x8fae48);
    function grow(ppm) { const g = 1 + .3 * (1 - Math.exp(-(ppm - 280) / 300)), rich = (ppm - 280) / 520;
      wheat.forEach((w, i) => { dummy.position.set(w.x, w.y, w.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(w.s, w.s * g, w.s); dummy.updateMatrix(); wheatM.setMatrixAt(i, dummy.matrix); wheatM.setColorAt(i, tmp.copy(w.t ? cCan : cW).lerp(cG, rich * .45)); });
      wheatM.instanceMatrix.needsUpdate = true; if (wheatM.instanceColor) wheatM.instanceColor.needsUpdate = true; }
    const steel = new T.MeshStandardMaterial({ color: 0xd9dee2, metalness: .6, roughness: .35 });
    const pivot = new T.Group(); pivot.position.set(PIV.x, H(PIV.x, PIV.z) + .32, PIV.z); scene.add(pivot);
    const arm = new T.Mesh(new T.BoxGeometry(PIV.r, .04, .05), steel); arm.position.x = PIV.r / 2; pivot.add(arm);
    for (let i = 1; i <= 3; i++) { const tw = new T.Mesh(new T.BoxGeometry(.04, .3, .2), steel); tw.position.set(PIV.r * i / 3, -.15, 0); pivot.add(tw); }
    const fx = PIV.x + 3.6, fz = PIV.z - .6, fy = H(fx, fz);
    const barn = shadow(new T.Mesh(new T.BoxGeometry(.9, .5, .6), new T.MeshStandardMaterial({ color: 0x9a3b2c, roughness: .8 }))); barn.position.set(fx, fy + .25, fz); scene.add(barn);
    const broof = shadow(new T.Mesh(new T.ConeGeometry(.62, .3, 4).rotateY(Math.PI / 4), new T.MeshStandardMaterial({ color: 0x4a3a34, flatShading: true }))); broof.scale.set(1.05, 1, .72); broof.position.set(fx, fy + .65, fz); scene.add(broof);
    const silo = shadow(new T.Mesh(new T.CylinderGeometry(.2, .2, .9, 12), steel)); silo.position.set(fx + .75, fy + .45, fz + .1); scene.add(silo);
    const siloTop = shadow(new T.Mesh(new T.SphereGeometry(.2, 12, 6, 0, 6.3, 0, 1.57), steel)); siloTop.position.set(fx + .75, fy + .9, fz + .1); scene.add(siloTop);

    /* ---------- village ---------- */
    const houses = [], roofs = []; const wallC = [0xf0e6d2, 0xe6d3b8, 0xf5efe6, 0xd9c7ad], roofC = [0xb5533a, 0x8c3f2e, 0x5b5f66, 0xa64b35];
    for (let i = 0; i < 130; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * (VIL.r - .6), x = VIL.x + Math.cos(a) * r, z = VIL.z + Math.sin(a) * r; if (houses.some(h => Math.hypot(h.x - x, h.z - z) < .42)) continue; const y = H(x, z), ry = Math.round(rnd() * 3) * .5 + .3, w = .26 + rnd() * .12, hh = .17 + rnd() * .13;
      houses.push({ x, y: y + hh / 2, z, sx: w, sy: hh, sz: .26, ry, c: C(wallC[i % 4]) }); roofs.push({ x, y: y + hh + .065, z, sx: w * .82, sy: .14, sz: .24, ry: ry + Math.PI / 4, c: C(roofC[i % 4]) }); }
    inst(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ roughness: .85 }), houses);
    inst(new T.ConeGeometry(1, 1, 4), new T.MeshStandardMaterial({ roughness: .8, flatShading: true }), roofs);
    const twY = H(VIL.x + .3, VIL.z + .2);
    const tower = shadow(new T.Mesh(new T.CylinderGeometry(.2, .14, .45, 10), steel)); tower.position.set(VIL.x + .3, twY + 1.15, VIL.z + .2); scene.add(tower);
    const tleg = shadow(new T.Mesh(new T.CylinderGeometry(.05, .09, 1, 6), concrete)); tleg.position.set(VIL.x + .3, twY + .5, VIL.z + .2); scene.add(tleg);

    /* ---------- energy: wind, solar, grid ---------- */
    const white = new T.MeshStandardMaterial({ color: 0xf2f4f5, roughness: .5 });
    const rotors = tSites.map(([x, z]) => { const g = new T.Group(); g.position.set(x, H(x, z) - .1, z); g.rotation.y = .9;
      const mast = shadow(new T.Mesh(new T.CylinderGeometry(.045, .1, 3.2, 8), white)); mast.position.y = 1.6; g.add(mast);
      const nac = shadow(new T.Mesh(new T.BoxGeometry(.16, .16, .42), white)); nac.position.set(0, 3.22, .05); g.add(nac);
      const hub = new T.Group(); hub.position.set(0, 3.22, .3); g.add(hub);
      for (let k = 0; k < 3; k++) { const b = shadow(new T.Mesh(new T.BoxGeometry(.09, 1.45, .025), white)); b.position.y = .75; const p = new T.Group(); p.rotation.z = k * 2.094; p.add(b); hub.add(p); }
      scene.add(g); return hub; });
    const panels = []; for (let i = 0; i < 9; i++) for (let j = 0; j < 6; j++) { const x = SOL.x - SOL.w + .5 + i * (SOL.w * 2 - 1) / 8, z = SOL.z - SOL.d + .4 + j * (SOL.d * 2 - .8) / 5; panels.push({ x, y: H(x, z) + .24, z, rx: .5, sx: .62, sy: .03, sz: .5 }); }
    inst(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ color: 0x0c1830, metalness: .35, roughness: .3, envMapIntensity: .6 }), panels);
    inst(new T.BoxGeometry(.04, .26, .04), steel, panels.map(p => ({ x: p.x, y: p.y - .12, z: p.z })), false);
    const pyl = []; for (let i = 0; i <= 6; i++) { const u = i / 6, x = lerp(phX + .6, VIL.x - 1.6, u), z = lerp(phZ - .5, VIL.z + 1.2, u) - Math.sin(u * 3.14) * 1.5; pyl.push(new T.Vector3(x, H(x, z), z)); }
    const pdir = Math.atan2(pyl[6].x - pyl[0].x, pyl[6].z - pyl[0].z);
    const dark = new T.MeshStandardMaterial({ color: 0x5b6670, metalness: .5, roughness: .5 });
    pyl.forEach(p => { const g = new T.Group(); g.position.copy(p); g.rotation.y = pdir;
      const m = shadow(new T.Mesh(new T.CylinderGeometry(.03, .13, 2.3, 4), dark)); m.position.y = 1.15; g.add(m);
      [[2.0, .9], [1.65, .7]].forEach(([y, w]) => { const a = new T.Mesh(new T.BoxGeometry(w, .035, .035), dark); a.position.y = y; g.add(a); }); scene.add(g); });
    const wirePts = [], ox = Math.cos(pdir) * .42, oz = -Math.sin(pdir) * .42;
    [1, -1].forEach(sgn => { const line = []; for (let i = 0; i < pyl.length - 1; i++) for (let k = 0; k <= 10; k++) { const u = k / 10, a = pyl[i], b = pyl[i + 1]; line.push(new T.Vector3(lerp(a.x, b.x, u) + ox * sgn, lerp(a.y, b.y, u) + 2.0 - Math.sin(u * 3.14) * .28, lerp(a.z, b.z, u) + oz * sgn)); }
      scene.add(new T.Line(new T.BufferGeometry().setFromPoints(line), new T.LineBasicMaterial({ color: 0x1d2328, transparent: true, opacity: .8 }))); wirePts.push(line); });

    /* ---------- particles ---------- */
    const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.4, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); })();
    const pmat = (col, size, op, add) => new T.PointsMaterial({ color: col, size, map: dotTex, transparent: true, opacity: op, depthWrite: false, blending: add ? T.AdditiveBlending : T.NormalBlending });
    const cloudPts = (n, mat) => { const g = new T.BufferGeometry(), a = new Float32Array(n * 3); g.setAttribute('position', new T.BufferAttribute(a, 3)); const p = new T.Points(g, mat); p.frustumCulled = false; scene.add(p); return { g, a, p, n }; };
    const pulse = cloudPts(36, pmat(0xffb057, .5, 1, true));
    const vapSrc = []; for (let i = 0; i < 70; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * RR * .8, x = RC.x + Math.cos(a) * r - 1, z = RC.z + Math.sin(a) * r - 1; if (H(x, z) < WL) vapSrc.push([x, WL, z]); }
    for (let i = 0; i < 40; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * WR; vapSrc.push([WC.x + Math.cos(a) * r, WLV, WC.z + Math.sin(a) * r]); }
    for (let i = 0; i < 170; i++) { const w = wheat[Math.floor(rnd() * wheat.length)]; if (w) vapSrc.push([w.x, w.y + .3, w.z]); }
    const vap = cloudPts(vapSrc.length, pmat(0xffffff, .34, .34, false)), vU = vapSrc.map(() => rnd());
    const mist = cloudPts(40, pmat(0xffffff, .5, .5, false)), mU = [...Array(40)].map(() => rnd());

    /* ---------- climate: clouds, rain, CO2 ---------- */
    const puffTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); for (let k = 0; k < 26; k++) { const x = 64 + (rnd() - .5) * 56, y = 64 + (rnd() - .5) * 44, r = 16 + rnd() * 26, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,.34)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); } return new T.CanvasTexture(c); })();
    const clouds = [[-11, 16.5, -12, 1.5, 1], [-5.5, 15.5, -13.5, 1.1, 1], [-13.5, 15.8, -5, 1.2, 1], [3, 14.5, -11, .9, 0], [-1, 13.6, 9, .8, 0], [11, 13.2, 3, .9, 0]].map(([x, y, z, s, wet]) => {
      const g = new T.Group(); g.position.set(x, y, z);
      for (let i = 0; i < 30; i++) { const py = rnd() * rnd() * 1.3 * s, v = (wet ? .42 : .6) + .25 * py / (1.3 * s); const sp = new T.Sprite(new T.SpriteMaterial({ map: puffTex, color: new T.Color(v, v, v * 1.03), transparent: true, opacity: .55, depthWrite: false })); sp.position.set((rnd() - .5) * 5 * s, py, (rnd() - .5) * 2.4 * s); sp.scale.setScalar(s * (1.5 + rnd() * 1.6)); g.add(sp); }
      g.userData = { x, z, ph: rnd() * 6, wet, s }; scene.add(g); return g; });
    const RAIN = 420, rainG = new T.BufferGeometry(), rainA = new Float32Array(RAIN * 6), rainD = [];
    const wetClouds = clouds.filter(c => c.userData.wet);
    for (let i = 0; i < RAIN; i++) { const c = wetClouds[i % wetClouds.length]; rainD.push({ c, ox: (rnd() - .5) * 5 * c.userData.s, oz: (rnd() - .5) * 2.4 * c.userData.s, u: rnd(), sp: .5 + rnd() * .5 }); }
    rainG.setAttribute('position', new T.BufferAttribute(rainA, 3));
    const rain = new T.LineSegments(rainG, new T.LineBasicMaterial({ color: 0xcfe6f7, transparent: true, opacity: .3 })); rain.frustumCulled = false; scene.add(rain);
    const co2 = [], cMat = new T.MeshStandardMaterial({ color: 0x3b4252, roughness: .25 }), oMat = new T.MeshStandardMaterial({ color: 0xc9453d, roughness: .25 });
    const sC = new T.SphereGeometry(.12, 14, 10), sO = new T.SphereGeometry(.1, 14, 10);
    for (let i = 0; i < 60; i++) { const g = new T.Group(); g.add(new T.Mesh(sC, cMat)); const o1 = new T.Mesh(sO, oMat); o1.position.x = .19; g.add(o1); const o2 = new T.Mesh(sO, oMat); o2.position.x = -.19; g.add(o2);
      g.position.set((rnd() - .5) * 34, 8 + rnd() * 10, (rnd() - .5) * 34); g.rotation.set(rnd() * 6, rnd() * 6, 0); g.userData.s = .15 + rnd() * .3; scene.add(g); co2.push(g); }

    /* ---------- ecosystem: reeds and birds ---------- */
    const reeds = []; for (let i = 0; i < 1600; i++) { const a = rnd() * 6.28, r = WR - .5 + rnd() * 1.5, x = WC.x + Math.cos(a) * r, z = WC.z + Math.sin(a) * r, h = H(x, z); if (h < WLV - .25 || h > WLV + .35 || near(x, z)[0] < .7) continue; reeds.push({ x, y: Math.max(h, WLV), z, s: .35 + rnd() * .35, c: new T.Color().setHSL(.22 + rnd() * .07, .4, .2 + rnd() * .1) }); }
    if (reeds.length) inst(new T.ConeGeometry(.035, .5, 4).translate(0, .25, 0), new T.MeshStandardMaterial({ roughness: .9 }), reeds, false);
    const wingG = new T.BufferGeometry(); wingG.setAttribute('position', new T.Float32BufferAttribute([0, 0, -.07, .34, 0, 0, 0, 0, .09], 3)); wingG.computeVertexNormals();
    const birdMat = new T.MeshBasicMaterial({ color: 0xf7f7f2, side: T.DoubleSide });
    const birds = [...Array(11)].map((_, i) => { const g = new T.Group(), l = new T.Mesh(wingG, birdMat), r = new T.Mesh(wingG, birdMat); r.scale.x = -1; g.add(l, r); g.scale.setScalar(.55); g.userData = { l, r, a: i * .55 + rnd(), rad: 2 + rnd() * 2.4, y: WLV + 2 + rnd() * 1.6, sp: .35 + rnd() * .15, ph: rnd() * 6 }; scene.add(g); return g; });

    /* ---------- labels ---------- */
    const mkTag = (t, c) => { const el = document.createElement('div'); el.className = 'tag'; el.textContent = t; el.style.color = c; tagBox.appendChild(el); return el; };
    const at = (x, z, up) => new T.Vector3(x, H(x, z) + up, z);
    const tags = [
      ['Rain and snow', new T.Vector3(-11, 18.2, -12), '#cfe8ff', [0, 1]], ['Snowpack', at(-14.5, -14.5, 1.2), '#ffffff', [1]], ['CO₂', null, '#f08a80', [1]],
      ['Reservoir', new T.Vector3(RC.x - .5, WL + 1.3, RC.z - .5), '#7cc4f5', [0, 2]], ['Dam and hydropower', new T.Vector3(dP.x, damTop + .9, dP.z), '#f3a15f', [2, 4]], ['Aquifer', new T.Vector3(7, -1.2, 18), '#7cc4f5', [0, 2]],
      ['Irrigated fields', at(5.5, -3, 1.2), '#e8c95a', [0, 3]], ['Centre pivot', at(PIV.x, PIV.z, 1.3), '#9fd66a', [3]], ['Village', at(VIL.x, VIL.z, 1.9), '#f0e6d2', [0, 3, 4]],
      ['Wind', at(-14, 3.2, 4.2), '#f3a15f', [0, 4]], ['Solar', at(SOL.x, SOL.z, 1.1), '#f3a15f', [4]], ['Grid', pyl[3].clone().add(new T.Vector3(0, 2.9, 0)), '#ffb057', [4]],
      ['Wetland', new T.Vector3(WC.x, WLV + 1.5, WC.z), '#8fd6a0', [0, 5]], ['Forest', at(-3, -12.5, 2), '#8fd6a0', [5]]
    ].map(([t, p, c, ch]) => ({ el: mkTag(t, c), p, ch }));

    /* ---------- camera ---------- */
    const KF = [
      { az: .62, el: .50, d: 70, t: [0, 1.5, 0] },
      { az: .5, el: .2, d: 38, t: [-8, 9, -9.5] },
      { az: .55, el: .42, d: 17, t: [-5.6, 3.6, -5.6] },
      { az: -.25, el: .42, d: 17, t: [4, 1.6, 5] },
      { az: .3, el: .36, d: 23, t: [-12.8, 5.6, 7.5] },
      { az: 1.05, el: .4, d: 15, t: [12, 1.2, 11.5] }
    ];
    let dragAz = 0, dragEl = 0, drag = null, W = 1, Hh = 1;
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, az: dragAz, el: dragEl }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => { if (!drag) return; dragAz = drag.az - (e.clientX - drag.x) * .006; dragEl = Math.max(-.2, Math.min(.5, drag.el + (e.clientY - drag.y) * .003)); poke(); });
    const end = () => drag = null; canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    function resize() { W = canvas.clientWidth; Hh = canvas.clientHeight; renderer.setSize(W, Hh, false); cam.aspect = W / Hh;
      if (W >= 900) cam.setViewOffset(W, Hh, -W * .23, 0, W, Hh); else cam.setViewOffset(W, Hh, 0, Hh * .17, W, Hh); cam.updateProjectionMatrix();
      if (post) { const pr = renderer.getPixelRatio(); rt.setSize(Math.max(2, W * pr), Math.max(2, Hh * pr)); pMat.uniforms.uPx.value.set(1 / (W * pr), 1 / (Hh * pr)); pMat.uniforms.uR.value = 5 * pr * Math.max(.6, W / 1440); }
      poke(); }
    new ResizeObserver(resize).observe(canvas);

    const post = !small && renderer.capabilities.isWebGL2;
    let rt, pScene, pCam, pMat;
    if (post) { rt = new T.WebGLRenderTarget(2, 2, { type: T.HalfFloatType, samples: 4, depthTexture: new T.DepthTexture(2, 2) });
      pMat = new T.ShaderMaterial({ depthTest: false, depthWrite: false, blending: T.NoBlending, uniforms: { tC: { value: rt.texture }, tD: { value: rt.depthTexture }, uPx: { value: new T.Vector2() }, uFocus: { value: 30 }, uNear: { value: cam.near }, uFar: { value: cam.far }, uR: { value: 6 } },
        vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `#include <packing>
          varying vec2 vUv;uniform sampler2D tC,tD;uniform vec2 uPx;uniform float uFocus,uNear,uFar,uR;
          float coc(vec2 uv){float z=-perspectiveDepthToViewZ(texture2D(tD,uv).x,uNear,uFar);return clamp((abs(z-uFocus)-uFocus*.2)/(uFocus*1.1),0.,1.);}
          void main(){float r0=coc(vUv)*uR;vec4 acc=texture2D(tC,vUv);float tot=1.;
            for(int i=0;i<22;i++){float fi=float(i);float r=sqrt((fi+.5)/22.)*r0;float a=fi*2.39996;vec2 uv=vUv+vec2(cos(a),sin(a))*r*uPx;float w=.2+coc(uv);acc+=texture2D(tC,uv)*w;tot+=w;}
            vec4 c=acc/tot;vec2 q=vUv-.5;c.rgb*=1.-.35*dot(q,q)*1.6;gl_FragColor=c;
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }` });
      pScene = new T.Scene(); pCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1); const quad = new T.Mesh(new T.PlaneGeometry(2, 2), pMat); quad.frustumCulled = false; pScene.add(quad); }
    const wp = new T.Vector3(), look = new T.Vector3();
    let t = 0, last = performance.now(), visible = true, raf = 0, ppmNow = -1;

    function frame(now) {
      raf = 0;
      const dt = Math.max(0, Math.min(.05, (now - last) / 1000)); last = now; if (!reduce) t += dt;
      const ppm = window.__ppm || 425;
      if (ppm !== ppmNow) { ppmNow = ppm; paint(ppm); grow(ppm); }
      const gs = Math.max(.2, 1.4 - .4 * ppm / 330), rich = (ppm - 280) / 520;

      const f = progress(), i = Math.min(KF.length - 2, Math.floor(f)), fr = f - i, u = fr * fr * (3 - 2 * fr), A = KF[i], B = KF[i + 1];
      const far = W < 900 ? 1.3 : 1;
      const az = lerp(A.az, B.az, u) + dragAz + (reduce ? 0 : Math.sin(t * .11) * .07), el = Math.max(.1, lerp(A.el, B.el, u) + dragEl), d = lerp(A.d, B.d, u) * far;
      look.set(lerp(A.t[0], B.t[0], u), lerp(A.t[1], B.t[1], u), lerp(A.t[2], B.t[2], u));
      cam.position.set(look.x + Math.sin(az) * Math.cos(el) * d, look.y + Math.sin(el) * d, look.z + Math.cos(az) * Math.cos(el) * d); cam.lookAt(look);
      const ci = Math.round(f); setChapter(ci);

      mats.forEach(([n, vx, vy]) => { n.offset.x += vx * dt; n.offset.y += vy * dt; }); spillMat.uniforms.uT.value = t; sideMat.uniforms.uT.value = t;
      rotors.forEach((h, j) => h.rotation.z -= dt * (2 + j * .35));
      pivot.rotation.y = t * .12;

      clouds.forEach(c => { const ud = c.userData; c.position.x = ud.x + Math.sin(t * .05 + ud.ph) * 2.2; c.position.z = ud.z + Math.cos(t * .04 + ud.ph) * 1.2; });
      for (let j = 0; j < RAIN; j++) { const r = rainD[j], c = r.c, uu = (r.u + t * r.sp * .9) % 1, x = c.position.x + r.ox, z = c.position.z + r.oz, top = c.position.y - .5, y = top - uu * (top - 5.5);
        rainA[j * 6] = x; rainA[j * 6 + 1] = y; rainA[j * 6 + 2] = z; rainA[j * 6 + 3] = x - .04; rainA[j * 6 + 4] = y - .45; rainA[j * 6 + 5] = z; }
      rainG.attributes.position.needsUpdate = true;
      const shown = 8 + rich * 52; co2.forEach((g, j) => { g.visible = j < shown; g.position.y += g.userData.s * dt * .6; g.rotation.y += dt * .4; g.rotation.x += dt * .25; if (g.position.y > 19) g.position.y = 8; });

      for (let j = 0; j < vap.n; j++) { const s = vapSrc[j], uu = (vU[j] + t * .12) % 1; vap.a[j * 3] = s[0] + Math.sin(uu * 5 + j) * .3; vap.a[j * 3 + 1] = s[1] + uu * 3.6; vap.a[j * 3 + 2] = s[2] + Math.cos(uu * 4 + j) * .2; }
      vap.g.attributes.position.needsUpdate = true; vap.p.material.opacity = .16 + .22 * Math.min(1, gs);
      for (let j = 0; j < 40; j++) { const uu = (mU[j] + t * .5) % 1, o = (j % 2 ? .9 : -.9); mist.a[j * 3] = dP.x + dN.x * o + dT.x * (.9 + uu * .9) + Math.sin(j) * .25; mist.a[j * 3 + 1] = damBase + .5 + Math.sin(uu * 3.14) * .7; mist.a[j * 3 + 2] = dP.z + dN.z * o + dT.z * (.9 + uu * .9) + Math.cos(j) * .25; }
      mist.g.attributes.position.needsUpdate = true;
      for (let j = 0; j < 36; j++) { const line = wirePts[j % 2], uu = ((j / 36) + t * .08) % 1, p = line[Math.floor(uu * (line.length - 1))]; pulse.a[j * 3] = p.x; pulse.a[j * 3 + 1] = p.y; pulse.a[j * 3 + 2] = p.z; }
      pulse.g.attributes.position.needsUpdate = true;

      birds.forEach(b => { const q = b.userData, a = q.a + t * q.sp; b.position.set(WC.x + Math.cos(a) * q.rad, q.y + Math.sin(t * .7 + q.ph) * .3, WC.z + Math.sin(a) * q.rad * .8); b.rotation.y = -a; const fl = Math.sin(t * 9 + q.ph) * .6; q.l.rotation.z = fl; q.r.rotation.z = -fl; });

      if (post) { pMat.uniforms.uFocus.value = d; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(null); renderer.render(pScene, pCam); }
      else renderer.render(scene, cam);

      const co2Pos = co2[2].position;
      tags.forEach(o => { wp.copy(o.p || co2Pos).project(cam); const sy = (1 - wp.y) / 2 * Hh, on = wp.z < 1 && o.ch.includes(ci) && Math.abs(f - ci) < .32 && Math.abs(wp.x) < .95 && sy > 92 && sy < Hh - 30;
        o.el.style.left = Math.min(W - 70, Math.max(70, (wp.x + 1) / 2 * W)) + 'px'; o.el.style.top = ((1 - wp.y) / 2 * Hh) + 'px'; o.el.style.opacity = on ? 1 : 0; });

      if (visible && !reduce) raf = requestAnimationFrame(frame);
    }
    function poke() { if (!raf) raf = requestAnimationFrame(frame); }
    window.__basinPoke = poke;
    addEventListener('scroll', poke, { passive: true });
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { last = performance.now(); poke(); } }).observe(story);
    resize();
  }
})();
