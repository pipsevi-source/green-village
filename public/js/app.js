'use strict';
/* GREEN VILLAGE — 3D world + UI (vanilla JS + Three.js r128, bundled) */
const $ = (s) => document.querySelector(s);
let STATE = { residents: [], thresholds: [], totalResidents: 0, totalPoints: 0, me: null };
let selectedId = null;

async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3400);
}
const LEVEL_NAMES = ['كوخ خشبي صغير','بيت ريفي صغير','بيت صغير محسّن','بيت بسقف كبير','بيت عصري صغير',
  'بيت ريفي متوسط','بيت عصري بحديقة','بيت دورين','بيت دورين عصري','بيت فاخر كبير',
  'بيت فاخر بحمّام سباحة','فيلا عصرية كبيرة','فيلا بجراج','فيلا فاخرة بحديقة جميلة','فيلا معمارية كبيرة',
  'فيلا فاخرة مميزة','فيلا قصر','قصر فاخر ضخم','قصر ملكي','القصر الملكي العظيم'];

/* ================= 3D WORLD ================= */
const container = $('#scene');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb);
scene.fog = new THREE.Fog(0xa8d8f0, 140, 320);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 600);

const sun = new THREE.DirectionalLight(0xfff2d8, 1.25);
sun.position.set(60, 90, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -90; sun.shadow.camera.right = 90;
sun.shadow.camera.top = 90; sun.shadow.camera.bottom = -90;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x5a8f4d, 0.55));

const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
function box(w, h, d, c, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cyl(rt, rb, h, c, x = 0, y = 0, z = 0, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(c));
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cone(r, h, c, x = 0, y = 0, z = 0, seg = 8) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat(c));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
const rand = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };

/* ground, hills, river */
const ground = new THREE.Mesh(new THREE.CircleGeometry(170, 48), mat(0x4caf50));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
{
  const r = rand(42);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + r() * 0.3;
    const dist = 120 + r() * 45;
    const hill = new THREE.Mesh(new THREE.SphereGeometry(26 + r() * 26, 18, 12), mat(i % 2 ? 0x4da653 : 0x57b45e));
    hill.scale.y = 0.32;
    hill.position.set(Math.cos(a) * dist, -2, Math.sin(a) * dist);
    hill.receiveShadow = true;
    scene.add(hill);
  }
}
const riverMat = new THREE.MeshPhongMaterial({ color: 0x3d9be9, shininess: 120, transparent: true, opacity: 0.88 });
const river = new THREE.Mesh(new THREE.PlaneGeometry(11, 300, 1, 60), riverMat);
river.rotation.x = -Math.PI / 2;
river.position.set(-46, 0.06, 0);
scene.add(river);
const riverFoam = [];
for (let i = 0; i < 26; i++) {
  const f = box(1.6 + Math.random() * 2.4, 0.05, 0.35, 0xdff3ff, -46 + (Math.random() - 0.5) * 7, 0.12, -140 + i * 11);
  f.castShadow = false;
  riverFoam.push(f); scene.add(f);
}
/* bridge over river */
{
  const bridge = new THREE.Group();
  for (let i = 0; i < 7; i++) bridge.add(box(2.2, 0.35, 4.6, 0x9a6b43, -52.5 + i * 2.2, 0.7 + Math.sin(i / 6 * Math.PI) * 0.9, 0));
  bridge.add(box(15, 0.18, 0.18, 0x7a5230, -46, 2.2, 2.2));
  bridge.add(box(15, 0.18, 0.18, 0x7a5230, -46, 2.2, -2.2));
  scene.add(bridge);
}

/* trees + flowers (instanced-ish groups, gentle sway) */
const swayers = [];
function tree(x, z, s, pine) {
  const g = new THREE.Group();
  g.add(cyl(0.22 * s, 0.3 * s, 1.6 * s, 0x7a5230, 0, 0.8 * s, 0));
  if (pine) {
    g.add(cone(1.5 * s, 3.4 * s, 0x2e7d46, 0, 3.1 * s, 0));
    g.add(cone(1.05 * s, 2.4 * s, 0x359154, 0, 4.6 * s, 0));
  } else {
    const top = new THREE.Group();
    const c1 = new THREE.Mesh(new THREE.SphereGeometry(1.55 * s, 12, 10), mat(0x3f9e4d));
    c1.position.y = 2.9 * s; c1.castShadow = true;
    const c2 = new THREE.Mesh(new THREE.SphereGeometry(1.05 * s, 12, 10), mat(0x4cb35c));
    c2.position.set(0.9 * s, 2.3 * s, 0.4 * s); c2.castShadow = true;
    top.add(c1, c2);
    g.add(top);
    swayers.push({ obj: top, phase: Math.random() * 6.28, amp: 0.035 });
  }
  g.position.set(x, 0, z);
  scene.add(g);
  return g;
}
{
  const r = rand(777);
  for (let i = 0; i < 130; i++) {
    const a = r() * Math.PI * 2, d = 34 + r() * 105;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(x + 46) < 9) continue;              // keep river clear
    if (Math.abs(x) < 62 && Math.abs(z) < 52 && d < 78) continue; // keep village plots clear
    tree(x, z, 0.8 + r() * 1.1, r() > 0.55);
  }
  // flowers
  const flowerColors = [0xff6b9d, 0xffd93d, 0xff8c42, 0xc084fc, 0xffffff];
  const geo = new THREE.SphereGeometry(0.16, 6, 5);
  flowerColors.forEach((c, ci) => {
    const inst = new THREE.InstancedMesh(geo, mat(c), 90);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < 90; i++) {
      const a = r() * Math.PI * 2, d = 8 + r() * 95;
      m4.makeTranslation(Math.cos(a) * d, 0.22, Math.sin(a) * d);
      inst.setMatrixAt(i, m4);
    }
    scene.add(inst);
  });
}
/* clouds */
const clouds = [];
for (let i = 0; i < 16; i++) {
  const g = new THREE.Group();
  const cm = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 });
  const n = 3 + Math.floor(Math.random() * 3);
  for (let j = 0; j < n; j++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(2.6 + Math.random() * 2.6, 12, 10), cm);
    s.scale.y = 0.55;
    s.position.set(j * 3.4 - n * 1.6, Math.random() * 0.8, Math.random() * 2 - 1);
    g.add(s);
  }
  g.position.set((Math.random() - 0.5) * 300, 42 + Math.random() * 22, (Math.random() - 0.5) * 300);
  clouds.push(g); scene.add(g);
}
/* village sign + well (from episode 1) */
{
  const sign = new THREE.Group();
  sign.add(cyl(0.14, 0.14, 3.4, 0x7a5230, -1.5, 1.7, 0));
  sign.add(cyl(0.14, 0.14, 3.4, 0x7a5230, 1.5, 1.7, 0));
  sign.add(box(4.6, 1.15, 0.22, 0x9a6b43, 0, 3.1, 0));
  const label = makeLabel('الضيعة', '#fff7e0', 44);
  label.scale.set(4.2, 1.05, 1); label.position.set(0, 3.1, 0.3);
  sign.add(label);
  sign.position.set(-33, 0, 9);
  sign.rotation.y = 0.5;
  scene.add(sign);
  const well = new THREE.Group();
  well.add(cyl(1.5, 1.65, 1.1, 0x9aa3ab, 0, 0.55, 0, 14));
  well.add(cyl(1.25, 1.25, 0.2, 0x2b6cb0, 0, 1.02, 0, 14));
  well.add(cyl(0.11, 0.11, 2.6, 0x7a5230, -1.35, 1.3, 0));
  well.add(cyl(0.11, 0.11, 2.6, 0x7a5230, 1.35, 1.3, 0));
  const roof = cone(2.2, 1.2, 0xb5542d, 0, 3.1, 0, 4);
  roof.rotation.y = Math.PI / 4;
  well.add(roof);
  well.position.set(-33, 0, -7);
  scene.add(well);
}
function makeLabel(text, color = '#ffffff', fontPx = 40) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.font = `bold ${fontPx}px Tahoma, Arial`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8;
  ctx.fillStyle = color;
  ctx.fillText(text, 256, 64, 500);
  const tex = new THREE.CanvasTexture(c);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(7, 1.75, 1);
  return sp;
}

/* ================= HOUSES — 20 procedural levels ================= */
function gableRoof(w, h, d, c) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, h); shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geo.translate(0, 0, -d / 2);
  const m = new THREE.Mesh(geo, mat(c));
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function buildHouse(level, wallColor, roofColor) {
  const g = new THREE.Group();
  const wall = new THREE.Color(wallColor).getHex();
  const roofC = new THREE.Color(roofColor).getHex();
  const wood = 0x9a6b43, darkWood = 0x7a5230, white = 0xffffff, gold = 0xf2c14e, glass = 0x9fd8ef;
  const L = level;
  // scale progression
  const w = 3 + L * 0.34, d = 3 + L * 0.3;
  const floors = L >= 17 ? 3 : L >= 8 ? 2 : 1;
  const floorH = L <= 2 ? 2.1 : 2.5;
  const bodyH = floors * floorH;
  const bodyMat = L === 1 ? wood : wall;
  // plot base / garden
  const base = box(w + 3.4, 0.22, d + 3.4, L >= 7 ? 0x69b96a : 0x8fbf6f, 0, 0.11, 0);
  base.castShadow = false;
  g.add(base);
  if (L >= 4) g.add(box(w + 1.6, 0.3, d + 1.6, 0xd8cfc0, 0, 0.15, 0)); // terrace slab
  // main body (wings appear at higher levels)
  g.add(box(w, bodyH, d, bodyMat, 0, bodyH / 2 + 0.2, 0));
  if (L >= 10) {
    g.add(box(w * 0.52, bodyH * 0.82, d * 0.8, bodyMat, -(w / 2 + w * 0.24), bodyH * 0.41 + 0.2, 0));
    g.add(box(w * 0.52, bodyH * 0.82, d * 0.8, bodyMat, (w / 2 + w * 0.24), bodyH * 0.41 + 0.2, 0));
  }
  if (L >= 15) g.add(box(w * 0.7, bodyH * 0.6, d * 0.55, bodyMat, 0, bodyH * 0.3 + 0.2, d / 2 + d * 0.26));
  // roof
  const roofY = bodyH + 0.2;
  if (L === 1 || L === 2) {
    const r = gableRoof(w + 0.7, 1.5, d + 0.7, L === 1 ? darkWood : roofC);
    r.position.y = roofY; g.add(r);
  } else if (L >= 19) {
    const r = cone(Math.max(w, d) * 0.72, 2.6, roofC, 0, roofY + 1.3, 0, 4);
    r.rotation.y = Math.PI / 4; g.add(r);
  } else {
    const r = gableRoof(w + 0.9, 1.6 + L * 0.06, d + 0.9, roofC);
    r.position.y = roofY; g.add(r);
    if (L >= 10) {
      const r1 = gableRoof(w * 0.62, 1.3, d * 0.9, roofC);
      r1.position.set(-(w / 2 + w * 0.24), bodyH * 0.82 + 0.2, 0); g.add(r1);
      const r2 = r1.clone(); r2.position.x = -r1.position.x; g.add(r2);
    }
  }
  // door + windows
  g.add(box(0.95, 1.8, 0.14, darkWood, 0, 1.1, d / 2 + 0.05));
  if (L >= 6) g.add(box(1.7, 0.22, 1.1, roofC, 0, 2.25, d / 2 + 0.55)); // porch roof
  if (L >= 18) { // palace columns
    for (let i = -2; i <= 2; i++) g.add(cyl(0.24, 0.28, bodyH, white, i * (w / 4.4), bodyH / 2 + 0.2, d / 2 + 1.15, 10));
    g.add(box(w + 1.4, 0.5, 1.9, white, 0, bodyH + 0.35, d / 2 + 1.15));
  }
  const winRows = floors;
  for (let f = 0; f < winRows; f++) {
    const y = 1.55 + f * floorH;
    const cols = L >= 12 ? [-0.36, -0.18, 0.18, 0.36] : [-0.3, 0.3];
    cols.forEach((fx) => {
      g.add(box(0.85, 1.0, 0.1, glass, fx * w, y, d / 2 + 0.04));
      g.add(box(0.85, 1.0, 0.1, glass, fx * w, y, -d / 2 - 0.04));
    });
    g.add(box(0.1, 1.0, 0.85, glass, w / 2 + 0.04, y, 0));
    g.add(box(0.1, 1.0, 0.85, glass, -w / 2 - 0.04, y, 0));
  }
  if (L >= 3) g.add(box(0.55, 1.5, 0.55, 0xb0a49a, w * 0.32, roofY + 0.9, 0)); // chimney
  // garden: flowers + tree
  if (L >= 7) {
    const cols = [0xff6b9d, 0xffd93d, 0xff8c42, 0xc084fc];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const fx = Math.cos(a) * (w / 2 + 1.25), fz = Math.sin(a) * (d / 2 + 1.25);
      g.add(cyl(0.05, 0.05, 0.5, 0x2e7d46, fx, 0.45, fz, 5));
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 8, 7), mat(cols[i % 4]));
      head.position.set(fx, 0.78, fz); head.castShadow = true;
      g.add(head);
    }
  }
  if (L >= 5) { // garden tree
    const t = new THREE.Group();
    t.add(cyl(0.16, 0.22, 1.5, darkWood, 0, 0.75, 0));
    const top = new THREE.Mesh(new THREE.SphereGeometry(1.25, 12, 10), mat(0x3f9e4d));
    top.position.y = 2.5; top.castShadow = true;
    t.add(top);
    t.position.set(w / 2 + 1.7, 0.2, d / 2 - 0.6);
    g.add(t);
    swayers.push({ obj: top, phase: Math.random() * 6.28, amp: 0.04 });
  }
  if (L >= 9) { // fence
    const fx = w / 2 + 1.85, fz = d / 2 + 1.85;
    for (let x = -fx; x <= fx; x += 0.85) {
      if (Math.abs(x) > 0.8) g.add(box(0.13, 0.85, 0.13, white, x, 0.62, fz));
      g.add(box(0.13, 0.85, 0.13, white, x, 0.62, -fz));
    }
    for (let z = -fz; z <= fz; z += 0.85) {
      g.add(box(0.13, 0.85, 0.13, white, fx, 0.62, z));
      g.add(box(0.13, 0.85, 0.13, white, -fx, 0.62, z));
    }
  }
  if (L >= 11) { // pool
    const px = -(w / 2 + 3.4);
    g.add(box(4.6, 0.4, 3.2, 0xe8e2d4, px, 0.2, 0.6));
    const water = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.16, 2.7),
      new THREE.MeshPhongMaterial({ color: 0x38b6e8, shininess: 140 }));
    water.position.set(px, 0.42, 0.6);
    g.add(water);
    g.add(cyl(0.07, 0.07, 2.2, white, px + 1.7, 1.3, -1.2, 6));
    g.add(cone(1.5, 0.7, 0xff8c42, px + 1.7, 2.55, -1.2, 10));
  }
  if (L >= 13) { // garage + car
    const gx = w / 2 + 3.6;
    g.add(box(3.6, 2.3, 4.4, bodyMat, gx, 1.35, -0.4));
    const gr = gableRoof(4.1, 1.0, 4.9, roofC);
    gr.position.set(gx, 2.5, -0.4); g.add(gr);
    g.add(box(2.4, 1.9, 0.14, 0x6b7280, gx, 1.15, 1.85));
    const car = new THREE.Group();
    car.add(box(1.7, 0.55, 3.4, 0xd63a2f, 0, 0.55, 0));
    car.add(box(1.5, 0.5, 1.8, 0x8fd0ea, 0, 1.05, -0.15));
    [[-0.8, 1.15], [0.8, 1.15], [-0.8, -1.15], [0.8, -1.15]].forEach(([x, z]) => {
      const wheel = cyl(0.34, 0.34, 0.24, 0x222222, x, 0.34, z, 12);
      wheel.rotation.z = Math.PI / 2;
      car.add(wheel);
    });
    car.position.set(gx, 0.2, 4.6);
    g.add(car);
  }
  if (L >= 16) { // lanterns
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([sx, sz]) => {
      const lx = sx * (w / 2 + 1.5), lz = sz * (d / 2 + 1.5);
      g.add(cyl(0.08, 0.1, 2.4, 0x374151, lx, 1.4, lz, 6));
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffd98a }));
      bulb.position.set(lx, 2.75, lz);
      g.add(bulb);
    });
  }
  if (L >= 17) { // towers with cone roofs (gold at 20)
    const towerC = L >= 20 ? gold : roofC;
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([sx, sz]) => {
      const tx = sx * (w / 2 + 0.4), tz = sz * (d / 2 + 0.4);
      g.add(cyl(1.05, 1.2, bodyH + 2.2, bodyMat, tx, (bodyH + 2.2) / 2 + 0.2, tz, 12));
      g.add(cone(1.55, 2.4, towerC, tx, bodyH + 3.6, tz, 12));
      g.add(box(0.5, 0.8, 0.1, glass, tx, bodyH + 1.2, tz + (sz > 0 ? 1.08 : -1.08)));
    });
  }
  if (L >= 19) { // dome + flag
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.1, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(gold));
    dome.position.y = roofY + 2.2; dome.castShadow = true;
    g.add(dome);
    g.add(cyl(0.06, 0.06, 2.4, white, 0, roofY + 5.2, 0, 6));
    g.add(box(1.25, 0.7, 0.06, 0x16a34a, 0.66, roofY + 5.9, 0));
  }
  if (L >= 20) { // palace extras: golden trim + fountain
    g.add(box(w + 0.5, 0.4, d + 0.5, gold, 0, bodyH + 0.1, 0));
    const fz = d / 2 + 5.2;
    g.add(cyl(1.7, 1.9, 0.6, white, 0, 0.5, fz, 16));
    g.add(cyl(1.45, 1.45, 0.18, 0x38b6e8, 0, 0.82, fz, 16));
    g.add(cyl(0.16, 0.24, 1.5, white, 0, 1.4, fz, 8));
    g.add(cone(0.55, 1.1, 0x9fd8ef, 0, 2.5, fz, 10));
  }
  return g;
}

/* plots + resident houses */
function plotPos(plot) {
  const cols = 6, spacing = 19;
  const col = plot % cols, row = Math.floor(plot / cols);
  return { x: -8 + col * spacing, z: -34 + row * spacing };
}
const housesGroup = new THREE.Group();
scene.add(housesGroup);
const houseHit = [];
function rebuildVillage() {
  while (housesGroup.children.length) housesGroup.remove(housesGroup.children[0]);
  houseHit.length = 0;
  // owner main house at village heart; level grows with total village points
  const thresholds = STATE.thresholds.length ? STATE.thresholds : [0];
  let mainLevel = 1, acc = 0;
  for (let i = 1; i < 20; i++) { acc += thresholds[i] || 0; if (STATE.totalPoints >= acc) mainLevel = i + 1; }
  const main = buildHouse(mainLevel, '#fff3d6', '#1d7a4f');
  main.position.set(-24, 0, 16);
  main.rotation.y = 0.35;
  const mainLabel = makeLabel('👑 بيت الضيعة • مستوى ' + mainLevel, '#ffe9a8', 38);
  mainLabel.position.set(-24, 11 + mainLevel * 0.35, 16);
  housesGroup.add(main, mainLabel);
  STATE.residents.forEach((r) => {
    const { x, z } = plotPos(r.plot);
    const h = buildHouse(r.level, r.wallColor, r.roofColor);
    h.position.set(x, 0, z);
    h.traverse((o) => { o.userData.residentId = r.id; });
    const label = makeLabel(r.name + ' • ' + r.level, r.id === selectedId ? '#ffe066' : '#ffffff', 40);
    label.position.set(x, 6.4 + r.level * 0.42, z);
    housesGroup.add(h, label);
    houseHit.push(h);
  });
  // empty plot markers (next few)
  const used = new Set(STATE.residents.map((r) => r.plot));
  let shown = 0;
  for (let p = 0; shown < 6 && p < 200; p++) {
    if (used.has(p)) continue;
    const { x, z } = plotPos(p);
    const m = box(9, 0.14, 9, 0x7cc47f, x, 0.07, z);
    m.castShadow = false;
    const l = makeLabel('أرض فاضية', 'rgba(255,255,255,.85)', 34);
    l.scale.set(5, 1.25, 1);
    l.position.set(x, 1.6, z);
    housesGroup.add(m, l);
    shown++;
  }
}

/* ================= CAMERA CONTROLS ================= */
const cam = { target: new THREE.Vector3(18, 0, 0), radius: 60, theta: 0.65, phi: 0.92,
              tTarget: new THREE.Vector3(18, 0, 0), tRadius: 60, tTheta: 0.65, tPhi: 0.92 };
const keys = {};
addEventListener('keydown', (e) => { keys[e.key.toLowerCase()] = true; });
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
const pointers = new Map();
let lastPinch = 0, downAt = 0, downPos = null, moved = false;
const el = renderer.domElement;
el.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
  downAt = Date.now(); downPos = { x: e.clientX, y: e.clientY }; moved = false;
  el.setPointerCapture(e.pointerId);
});
el.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: prev.button });
  if (Math.abs(e.clientX - downPos.x) + Math.abs(e.clientY - downPos.y) > 7) moved = true;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinch) cam.tRadius = THREE.MathUtils.clamp(cam.tRadius * (lastPinch / dist), 18, 190);
    lastPinch = dist;
    panBy(dx * 0.5, dy * 0.5);
  } else if (prev.button === 2 || e.shiftKey) {
    panBy(dx, dy);
  } else {
    cam.tTheta -= dx * 0.005;
    cam.tPhi = THREE.MathUtils.clamp(cam.tPhi - dy * 0.004, 0.25, 1.35);
  }
});
function endPointer(e) {
  const wasTap = pointers.size === 1 && !moved && Date.now() - downAt < 450;
  pointers.delete(e.pointerId);
  if (pointers.size < 2) lastPinch = 0;
  if (wasTap) pickHouse(e.clientX, e.clientY);
}
el.addEventListener('pointerup', endPointer);
el.addEventListener('pointercancel', endPointer);
el.addEventListener('wheel', (e) => {
  e.preventDefault();
  cam.tRadius = THREE.MathUtils.clamp(cam.tRadius * (e.deltaY > 0 ? 1.1 : 0.9), 18, 190);
}, { passive: false });
el.addEventListener('contextmenu', (e) => e.preventDefault());
function panBy(dx, dy) {
  const s = cam.radius * 0.0016;
  const sin = Math.sin(cam.theta), cos = Math.cos(cam.theta);
  cam.tTarget.x += (-dx * cos - dy * sin) * s;
  cam.tTarget.z += (dx * sin - dy * cos) * s;
  cam.tTarget.x = THREE.MathUtils.clamp(cam.tTarget.x, -90, 130);
  cam.tTarget.z = THREE.MathUtils.clamp(cam.tTarget.z, -90, 130);
}
$('#btnResetCam').onclick = () => {
  cam.tTarget.set(18, 0, 0); cam.tRadius = 60; cam.tTheta = 0.65; cam.tPhi = 0.92;
};
const raycaster = new THREE.Raycaster();
function pickHouse(cx, cy) {
  const mouse = new THREE.Vector2((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(houseHit, true);
  if (hits.length && hits[0].object.userData.residentId) openResident(hits[0].object.userData.residentId);
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  // WASD pan
  const sp = 0.55;
  if (keys['w'] || keys['arrowup']) panBy(0, sp * 22);
  if (keys['s'] || keys['arrowdown']) panBy(0, -sp * 22);
  if (keys['a'] || keys['arrowleft']) panBy(sp * 22, 0);
  if (keys['d'] || keys['arrowright']) panBy(-sp * 22, 0);
  // smooth camera
  const k = 0.08;
  cam.target.lerp(cam.tTarget, k);
  cam.radius += (cam.tRadius - cam.radius) * k;
  cam.theta += (cam.tTheta - cam.theta) * k;
  cam.phi += (cam.tPhi - cam.phi) * k;
  camera.position.set(
    cam.target.x + cam.radius * Math.sin(cam.phi) * Math.sin(cam.theta),
    cam.radius * Math.cos(cam.phi),
    cam.target.z + cam.radius * Math.sin(cam.phi) * Math.cos(cam.theta)
  );
  camera.lookAt(cam.target.x, 2, cam.target.z);
  // living world
  clouds.forEach((c, i) => { c.position.x += 0.016 + i * 0.0006; if (c.position.x > 190) c.position.x = -190; });
  swayers.forEach((s) => { s.obj.rotation.z = Math.sin(t * 1.3 + s.phase) * s.amp; });
  riverFoam.forEach((f) => { f.position.z += 0.09; if (f.position.z > 150) f.position.z = -150; });
  renderer.render(scene, camera);
}
animate();

/* ================= UI ================= */
const sheets = ['#residentSheet', '#leaderSheet', '#mySheet', '#adminSheet'];
function showSheet(sel) {
  sheets.forEach((s) => $(s).classList.toggle('hidden', s !== sel));
}
document.querySelectorAll('[data-close]').forEach((b) => b.onclick = () => showSheet(null));

async function refresh() {
  STATE = await api('/api/state');
  $('#statPeople').textContent = STATE.totalResidents;
  $('#statPoints').textContent = STATE.totalPoints;
  rebuildVillage();
}
const byId = (id) => STATE.residents.find((r) => r.id === id);
const nextCost = (r) => (r.level >= 20 ? null : STATE.thresholds[r.level]);

function openResident(id) {
  selectedId = id;
  const r = byId(id);
  if (!r) return;
  rebuildVillage();
  $('#rsName').textContent = '🏠 ' + r.name;
  const handle = r.youtubeHandle
    ? ` • <a href="https://youtube.com/@${r.youtubeHandle}" target="_blank" rel="noopener">@${r.youtubeHandle}</a>` : '';
  $('#rsMeta').innerHTML =
    `المستوى ${r.level} — ${LEVEL_NAMES[r.level - 1]}<br>النقاط: <b>${r.points}</b> (المجموع المكتسب: ${r.totalEarned})${handle}` +
    (r.claimed ? '' : '<br>⏳ لسه ما فعّلش بيته');
  const cost = nextCost(r);
  if (cost === null) {
    $('#rsProgress').style.width = '100%';
    $('#rsNext').textContent = '👑 وصل للقصر الملكي — أعلى مستوى!';
  } else {
    $('#rsProgress').style.width = Math.min(100, (r.points / cost) * 100) + '%';
    $('#rsNext').textContent = `التطوير للمستوى ${r.level + 1} (${LEVEL_NAMES[r.level]}) يحتاج ${cost} نقطة — معه ${r.points}`;
  }
  const act = $('#rsActions');
  act.innerHTML = '';
  if (STATE.me && STATE.me.role === 'admin') {
    act.innerHTML = `<div class="row">
      <button id="rsPlus">+50 نقطة ⭐</button>
      <button id="rsMinus" class="ghost">−50</button></div>`;
    $('#rsPlus').onclick = () => award(r.id, 50);
    $('#rsMinus').onclick = () => award(r.id, -50);
  }
  if (STATE.me && STATE.me.role === 'resident' && STATE.me.id === r.id) {
    act.innerHTML = `<button id="rsUpgrade" style="width:100%">⬆️ طوّر بيتي ${cost ? '(' + cost + ' نقطة)' : ''}</button>`;
    $('#rsUpgrade').onclick = upgradeMine;
  }
  showSheet('#residentSheet');
}
async function award(id, delta, note) {
  try {
    await api(`/api/admin/residents/${id}/points`, { method: 'POST', body: { delta, note: note || '' } });
    await refresh();
    toast(delta > 0 ? `⭐ +${delta} نقطة!` : `تم خصم ${-delta} نقطة`);
    if (selectedId === id && !$('#residentSheet').classList.contains('hidden')) openResident(id);
    if (!$('#adminSheet').classList.contains('hidden')) renderAdmin();
  } catch (e) { toast(e.message); }
}
async function upgradeMine() {
  try {
    const { resident } = await api('/api/resident/upgrade', { method: 'POST', body: {} });
    await refresh();
    toast(`🎉 مبروك! بيتك بقى مستوى ${resident.level} — ${LEVEL_NAMES[resident.level - 1]}`);
    openResident(resident.id);
  } catch (e) { toast(e.message); }
}

/* leaderboard */
$('#btnLeaderboard').onclick = () => {
  const sorted = [...STATE.residents].sort((a, b) => b.totalEarned - a.totalEarned || b.level - a.level);
  $('#leaderList').innerHTML = sorted.length
    ? sorted.map((r, i) => `<li>${['🥇', '🥈', '🥉'][i] || (i + 1) + '.'} <b>${escapeHtml(r.name)}</b>
        <small>مستوى ${r.level}</small><span class="pts">${r.totalEarned} ⭐</span></li>`).join('')
    : '<li>لسه مفيش سكان — كن أول واحد يعلق!</li>';
  showSheet('#leaderSheet');
};
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* my house */
$('#btnMyHouse').onclick = renderMy;
function renderMy() {
  const c = $('#myContent');
  const me = STATE.me && STATE.me.role === 'resident' ? byId(STATE.me.id) : null;
  if (!me) {
    c.innerHTML = `<h2>🏠 بيتي في الضيعة</h2>
      <p class="meta">اسمك مكتوب في الضيعة؟ فعّل بيتك بكود التفعيل اللي صاحب القناة اداهولك، واربط حساب اليوتيوب بتاعك.</p>
      <h3>أول مرة؟ فعّل بيتك</h3>
      <input id="claimName" placeholder="اسمك زي ما هو مكتوب في الضيعة">
      <input id="claimHandle" placeholder="هاندل اليوتيوب بتاعك (@username)" dir="ltr" style="text-align:left">
      <input id="claimCode" placeholder="كود التفعيل (XXXX-XXXX)" dir="ltr" style="text-align:left">
      <button id="btnClaim" style="width:100%">✅ تفعيل البيت</button>
      <h3>فعّلت قبل كده؟ سجل دخول</h3>
      <input id="loginName" placeholder="اسمك">
      <input id="loginCode" placeholder="كود التفعيل" dir="ltr" style="text-align:left">
      <button id="btnLogin" class="ghost" style="width:100%">دخول</button>`;
    $('#btnClaim').onclick = async () => {
      try {
        await api('/api/resident/claim', { method: 'POST', body: {
          name: $('#claimName').value, youtubeHandle: $('#claimHandle').value, code: $('#claimCode').value } });
        await refresh(); toast('🎉 أهلاً بيك في الضيعة! بيتك اتفعّل'); renderMy();
      } catch (e) { toast(e.message); }
    };
    $('#btnLogin').onclick = async () => {
      try {
        await api('/api/resident/login', { method: 'POST', body: {
          name: $('#loginName').value, code: $('#loginCode').value } });
        await refresh(); toast('أهلاً بعودتك! 👋'); renderMy();
      } catch (e) { toast(e.message); }
    };
  } else {
    const cost = nextCost(me);
    c.innerHTML = `<h2>🏠 بيت ${escapeHtml(me.name)}</h2>
      <p class="meta">المستوى ${me.level} — ${LEVEL_NAMES[me.level - 1]}<br>
      نقاطك: <b>${me.points}</b> ⭐ ${cost ? `• التطوير الجاي يحتاج ${cost} نقطة` : '• 👑 القصر الملكي!'}</p>
      <div class="progressWrap"><div id="myProgress" style="height:100%;background:linear-gradient(90deg,#22c55e,#84cc16);width:${cost ? Math.min(100, me.points / cost * 100) : 100}%"></div></div>
      <button id="btnUpgrade" style="width:100%;margin:8px 0" ${!cost || me.points < cost ? 'disabled style="width:100%;margin:8px 0;opacity:.5"' : ''}>
        ⬆️ طوّر بيتي للمستوى ${me.level + 1}${cost ? ' (' + cost + ' نقطة)' : ''}</button>
      <h3>🎨 ألوان البيت</h3>
      <div class="colorRow"><span>الحيطان</span><input type="color" id="wallColor" value="${me.wallColor}">
      <span>السقف</span><input type="color" id="roofColor" value="${me.roofColor}"></div>
      <div class="row"><button id="btnColors" class="ghost">حفظ الألوان</button>
      <button id="btnGoHouse" class="ghost">📍 روح لبيتي</button></div>
      <button id="btnLogout" class="danger small" style="margin-top:14px">تسجيل خروج</button>`;
    $('#btnUpgrade').onclick = async () => { await upgradeMine(); renderMy(); };
    $('#btnColors').onclick = async () => {
      try {
        await api('/api/resident/colors', { method: 'POST', body: {
          wallColor: $('#wallColor').value, roofColor: $('#roofColor').value } });
        await refresh(); toast('🎨 اتحفظت الألوان');
      } catch (e) { toast(e.message); }
    };
    $('#btnGoHouse').onclick = () => {
      const { x, z } = plotPos(me.plot);
      cam.tTarget.set(x, 0, z); cam.tRadius = 34;
      showSheet(null);
    };
    $('#btnLogout').onclick = async () => { await api('/api/logout', { method: 'POST', body: {} }); await refresh(); renderMy(); };
  }
  showSheet('#mySheet');
}

/* admin */
$('#btnAdmin').onclick = renderAdmin;
function renderAdmin() {
  const c = $('#adminContent');
  if (!STATE.me || STATE.me.role !== 'admin') {
    c.innerHTML = `<h2>👑 لوحة تحكم صاحب الضيعة</h2>
      <input id="adminPass" type="password" placeholder="كلمة مرور الأدمن">
      <button id="btnAdminLogin" style="width:100%">دخول</button>`;
    $('#btnAdminLogin').onclick = async () => {
      try {
        await api('/api/admin/login', { method: 'POST', body: { password: $('#adminPass').value } });
        await refresh(); toast('أهلاً يا صاحب الضيعة 👑'); renderAdmin();
      } catch (e) { toast(e.message); }
    };
    showSheet('#adminSheet');
    return;
  }
  c.innerHTML = `<h2>👑 لوحة التحكم</h2>
    <p class="meta">السكان: <b>${STATE.totalResidents}</b> • مجموع النقاط المكتسبة: <b>${STATE.totalPoints}</b> ⭐</p>
    <h3>➕ ساكن جديد من التعليقات</h3>
    <div class="row"><input id="newName" placeholder="اسم الساكن">
    <button id="btnAdd" class="shrink">ابني بيته 🏠</button></div>
    <div id="newCode"></div>
    <h3>👥 السكان</h3>
    <input id="search" placeholder="🔍 دور على اسم...">
    <div id="residentList"></div>
    <h3>⚙️ نقاط تطوير كل مستوى</h3>
    <p class="meta">تكلفة التطوير للمستوى (بتتخصم من نقاط الساكن لما يطوّر)</p>
    <div class="thresholdGrid" id="thresholdGrid"></div>
    <button id="btnThresholds" class="ghost" style="width:100%;margin-top:8px">حفظ جدول المستويات</button>
    <h3>🧾 آخر حركات النقاط</h3>
    <div id="eventsList" class="meta">جاري التحميل...</div>
    <button id="btnAdminLogout" class="danger small" style="margin-top:14px">تسجيل خروج الأدمن</button>`;

  const drawList = (filter = '') => {
    const list = STATE.residents.filter((r) => r.name.includes(filter));
    $('#residentList').innerHTML = list.length ? list.map((r) => `
      <div class="residentRow">
        <div class="info"><b>${escapeHtml(r.name)}</b>
          <small>مستوى ${r.level} • ${r.points} نقطة ${r.youtubeHandle ? '• @' + escapeHtml(r.youtubeHandle) : ''} ${r.claimed ? '• ✅ مفعّل' : '• ⏳ غير مفعّل'}</small></div>
        <button class="small" data-award="${r.id}">+50 ⭐</button>
        <button class="small ghost" data-custom="${r.id}">نقاط…</button>
        <button class="small ghost" data-code="${r.id}">كود جديد</button>
        <button class="small ghost" data-reset="${r.id}">تصفير البيت</button>
        <button class="small danger" data-del="${r.id}">حذف</button>
      </div>`).join('') : '<p class="meta">لا يوجد سكان بعد.</p>';
    list.forEach((r) => {
      document.querySelector(`[data-award="${r.id}"]`).onclick = () => {
        const note = prompt('عمل إيه حلو؟ (اختياري — هيتسجل في السجل)', '') || '';
        award(r.id, 50, note);
      };
      document.querySelector(`[data-custom="${r.id}"]`).onclick = () => {
        const v = prompt(`زود أو نقص نقاط ${r.name} (رقم موجب أو سالب):`, '50');
        if (v !== null && Number(v)) award(r.id, Math.trunc(Number(v)));
      };
      document.querySelector(`[data-code="${r.id}"]`).onclick = async () => {
        if (!confirm('إنشاء كود تفعيل جديد؟ الكود القديم هيبطل يشتغل.')) return;
        const { claimCode } = await api(`/api/admin/residents/${r.id}/reset-code`, { method: 'POST', body: {} });
        $('#newCode').innerHTML = codeBox(r.name, claimCode);
      };
      document.querySelector(`[data-reset="${r.id}"]`).onclick = async () => {
        if (!confirm(`تصفير بيت ${r.name} للمستوى 1؟`)) return;
        await api(`/api/admin/residents/${r.id}/reset-house`, { method: 'POST', body: {} });
        await refresh(); renderAdmin(); toast('اتصفّر البيت');
      };
      document.querySelector(`[data-del="${r.id}"]`).onclick = async () => {
        if (!confirm(`حذف ${r.name} وبيته نهائياً؟`)) return;
        await api(`/api/admin/residents/${r.id}`, { method: 'DELETE' });
        await refresh(); renderAdmin(); toast('اتحذف الساكن');
      };
    });
  };
  drawList();
  $('#search').oninput = (e) => drawList(e.target.value.trim());
  $('#btnAdd').onclick = async () => {
    const name = $('#newName').value.trim();
    if (!name) return toast('اكتب اسم الساكن');
    try {
      const { resident, claimCode } = await api('/api/admin/residents', { method: 'POST', body: { name } });
      await refresh(); renderAdmin();
      $('#newCode').innerHTML = codeBox(resident.name, claimCode);
      toast(`🏠 اتبنى بيت ${resident.name}!`);
    } catch (e) { toast(e.message); }
  };
  $('#thresholdGrid').innerHTML = STATE.thresholds.map((v, i) =>
    `<label>مستوى ${i + 1}<input type="number" min="0" value="${v}" data-th="${i}" ${i === 0 ? 'disabled' : ''}></label>`).join('');
  $('#btnThresholds').onclick = async () => {
    const t = [...document.querySelectorAll('[data-th]')].map((i) => Number(i.value) || 0);
    try {
      await api('/api/admin/thresholds', { method: 'POST', body: { thresholds: t } });
      await refresh(); toast('⚙️ اتحفظ جدول المستويات');
    } catch (e) { toast(e.message); }
  };
  api('/api/admin/events').then(({ events }) => {
    $('#eventsList').innerHTML = events.length ? events.map((e) =>
      `<div class="eventRow">${e.delta > 0 ? '⭐ +' : ''}${e.delta} — <b>${escapeHtml(e.name)}</b> ${escapeHtml(e.note || '')}</div>`).join('')
      : 'لا حركات بعد.';
  }).catch(() => {});
  $('#btnAdminLogout').onclick = async () => { await api('/api/logout', { method: 'POST', body: {} }); await refresh(); renderAdmin(); };
  showSheet('#adminSheet');
}
function codeBox(name, code) {
  return `<div class="codeBox">كود تفعيل بيت <b style="font-size:18px;letter-spacing:0">${escapeHtml(name)}</b>
    <b>${code}</b><small>ابعت الكود ده لصاحبه بس — بيه هيفعّل بيته ويربط اليوتيوب بتاعه</small></div>`;
}

refresh().catch((e) => toast('مش قادر أوصل للخادم: ' + e.message));
