/* Procedural ocean environment and marine life. */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createExtendedMarineLife } from './marine-life.js?v=20261112f';


export const WORLD = {
  demi: 130,
  get taille() { return this.demi * 2; },

  get ratio() { return this.demi / 75; }
};

const QUALITY = {
  low:    { seg: 56,  rocks: 34,  pebbles: 40,  sponges: 12, coral: 8,  grass: 70,  kelp: 8,  snow: 260,  rays: 3, bubbles: 24, fish: 60,  mantas: 2, jellies: 3,  turtles: 1, sharks: 1, dolphins: 0, squid: 2,  starfish: 8,  crabs: 4,  shrimp: 8,  whale: false, shadows: false, caustics: false, dpr: 1 },
  medium: { seg: 88,  rocks: 58,  pebbles: 80,  sponges: 20, coral: 14, grass: 140, kelp: 14, snow: 480,  rays: 4, bubbles: 40, fish: 120, mantas: 3, jellies: 5,  turtles: 2, sharks: 1, dolphins: 1, squid: 4,  starfish: 14, crabs: 6,  shrimp: 14, whale: false, shadows: false, caustics: true,  dpr: 1.5 },
  high:   { seg: 128, rocks: 84,  pebbles: 130, sponges: 40, coral: 30, grass: 320, kelp: 30, snow: 760,  rays: 6, bubbles: 56, fish: 240, mantas: 6, jellies: 10, turtles: 3, sharks: 2, dolphins: 2, squid: 8,  starfish: 24, crabs: 10, shrimp: 24, whale: true, shadows: true, caustics: true, dpr: 2 },
  ultra:  { seg: 180, rocks: 110, pebbles: 190, sponges: 56, coral: 44, grass: 460, kelp: 44, snow: 1150, rays: 8, bubbles: 80, fish: 320, mantas: 8, jellies: 14, turtles: 5, sharks: 3, dolphins: 3, squid: 12, starfish: 36, crabs: 16, shrimp: 40, whale: true, shadows: true, caustics: true, dpr: 2.5 }
};

export function getSeabedHeight(x, z) {

  return -6.4
    + Math.sin(x * 0.16) * 1.25
    + Math.cos(z * 0.14) * 1.05
    + Math.sin((x + z) * 0.08) * 0.7
    + Math.cos(x * 0.045 - z * 0.06) * 0.5
    + Math.sin(x * 0.38) * 0.22
    + Math.cos(z * 0.31) * 0.17
    + Math.sin(x * 0.82 + z * 0.5) * 0.09;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POP_KEYS = ['fish','mantas','jellies','turtles','sharks','dolphins','squid','starfish','crabs','shrimp','whale','coral','grass','kelp','sponges','rocks','pebbles'];
export function createMarineEnvironment({ scene, renderer, quality = 'high', counts = null }) {
  const Q = Object.assign({}, QUALITY[quality] || QUALITY.high);

  const R = WORLD.ratio;
  if (counts) for (const k of POP_KEYS) if (counts[k] !== undefined && counts[k] !== null) Q[k] = counts[k];
  const rng = mulberry32(20241112);
  const root = new THREE.Group();
  root.name = 'marineEnvironment';
  scene.add(root);

  const disposables = new Set();
  const track = (o) => { if (o) disposables.add(o); return o; };
  const _m = new THREE.Matrix4();
  const _m2 = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _q2 = new THREE.Quaternion();
  const _v = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _e = new THREE.Euler();
  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const Y_AXIS = new THREE.Vector3(0, 1, 0);


  function valueNoiseTexture(size, base, amp, ripple) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);

    const grid = 32;
    const vals = new Float32Array((grid + 1) * (grid + 1));
    for (let i = 0; i < vals.length; i++) vals[i] = rng();
    const sample = (u, v) => {
      const gx = u * grid, gy = v * grid;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const fx = gx - x0, fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const i00 = vals[y0 * (grid + 1) + x0], i10 = vals[y0 * (grid + 1) + x0 + 1];
      const i01 = vals[(y0 + 1) * (grid + 1) + x0], i11 = vals[(y0 + 1) * (grid + 1) + x0 + 1];
      return (i00 * (1 - sx) + i10 * sx) * (1 - sy) + (i01 * (1 - sx) + i11 * sx) * sy;
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        let n = sample(u, v) * 0.6 + sample((u * 3) % 1, (v * 3) % 1) * 0.3 + sample((u * 7) % 1, (v * 7) % 1) * 0.1;
        if (ripple) n += Math.sin((u * 14 + n * 2) * Math.PI * 2) * 0.08;
        const g = Math.max(0, Math.min(255, base + (n - 0.5) * amp));
        const o = (y * size + x) * 4;
        img.data[o] = g * 0.92; img.data[o + 1] = g; img.data[o + 2] = g * 1.04; img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.colorSpace = THREE.SRGBColorSpace;
    return track(tex);
  }

  function softDotTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
    return track(new THREE.CanvasTexture(c));
  }





  const segSol = Math.round(Q.seg * 1.5);
  const seabedGeo = track(new THREE.PlaneGeometry(WORLD.taille * 2, WORLD.taille * 2, segSol, segSol));
  seabedGeo.rotateX(-Math.PI / 2);
  const pos = seabedGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const sand = new THREE.Color(0.34, 0.32, 0.27);
  const sediment = new THREE.Color(0.16, 0.20, 0.21);
  const rockCol = new THREE.Color(0.24, 0.26, 0.27);
  const tmpC = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = getSeabedHeight(x, z);
    pos.setY(i, h);
    const hx = getSeabedHeight(x + 0.6, z) - getSeabedHeight(x - 0.6, z);
    const hz = getSeabedHeight(x, z + 0.6) - getSeabedHeight(x, z - 0.6);
    const slope = Math.min(1, Math.hypot(hx, hz) * 1.4);
    const trough = THREE.MathUtils.clamp((h + 8.4) / 4.6, 0, 1);
    tmpC.copy(sediment).lerp(sand, trough).lerp(rockCol, slope * 0.7);
    const grain = (rng() - 0.5) * 0.03;
    colors[i * 3] = tmpC.r + grain; colors[i * 3 + 1] = tmpC.g + grain; colors[i * 3 + 2] = tmpC.b + grain;
  }
  seabedGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  seabedGeo.computeVertexNormals();

  const sandTex = valueNoiseTexture(quality === 'low' ? 128 : 256, 150, 70, true);
  sandTex.repeat.set(26, 26);
  const seabedMat = track(new THREE.MeshStandardMaterial({
    vertexColors: true, map: sandTex, bumpMap: sandTex,
    bumpScale: quality === 'ultra' ? 0.09 : 0.05,
    roughness: 0.96, metalness: 0.02
  }));


  let seabedShader = null;
  if (Q.caustics) {
    seabedMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = { value: 0 };
      shader.uniforms.uCaustic = { value: 0.32 };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vWPos;
uniform float uTime;
uniform float uCaustic;
float caustic(vec2 p){
  vec2 i = p; float c = 1.0; float inten = 0.005;
  for (int n = 0; n < 3; n++) {
    float t = uTime * 0.35 + float(n) * 1.7;
    i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + t) / inten), p.y / (cos(i.y + t) / inten)));
  }
  c /= 3.0; c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.0);
}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
float cst = caustic(vWPos.xz * 0.32 + uTime * 0.02);
diffuseColor.rgb += vec3(0.05, 0.09, 0.10) * cst * uCaustic;`);
      seabedShader = shader;
    };
  }
  const seabed = new THREE.Mesh(seabedGeo, seabedMat);
  seabed.receiveShadow = Q.shadows;
  root.add(seabed);


  const colliders = [];
  function rockNoise(x, y, z, seed) {
    return Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 + seed * 1.3) * Math.sin(z * 3.7 + seed * 0.7)
         + Math.sin(x * 6.3 + z * 4.1 + seed * 2.1) * 0.4;
  }
  function displacedRockGeo(detail, seed) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);

      const n = 1 + rockNoise(x, y, z, seed) * 0.16;
      p.setXYZ(i, x * n, y * n * 0.78, z * n);
    }
    g.computeVertexNormals();
    return track(g);
  }
  const rockGeos = [displacedRockGeo(1, 11), displacedRockGeo(1, 29), displacedRockGeo(0, 47), displacedRockGeo(2, 83)];
  const rockMat = track(new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0.03, flatShading: false }));
  const rockGroups = [];
  const perGeo = Math.ceil(Q.rocks / rockGeos.length);
  for (let g = 0; g < rockGeos.length; g++) {
    const inst = new THREE.InstancedMesh(rockGeos[g], rockMat, perGeo);
    inst.castShadow = Q.shadows; inst.receiveShadow = Q.shadows;
    let placed = 0, guard = 0;
    while (placed < perGeo && guard++ < perGeo * 30) {
      const rx = (rng() - 0.5) * 110 * R, rz = (rng() - 0.5) * 110 * R;
      if (rx > -3 && Math.abs(rz) < 8) continue;
      if (Math.hypot(rx, rz) < 10) continue;
      const size = 0.5 + rng() * 1.9;
      const sx = size * (0.8 + rng() * 0.5), sy = size * (0.45 + rng() * 0.35), sz = size * (0.8 + rng() * 0.5);

      let minH = Infinity;
      for (const [dx, dz] of [[0, 0], [sx * 0.7, 0], [-sx * 0.7, 0], [0, sz * 0.7], [0, -sz * 0.7]]) {
        minH = Math.min(minH, getSeabedHeight(rx + dx, rz + dz));
      }
      const y = minH - sy * 0.28;
      _e.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
      _q.setFromEuler(_e);
      _v.set(rx, y, rz); _s.set(sx, sy, sz);
      _m.compose(_v, _q, _s);
      inst.setMatrixAt(placed, _m);
      const c = new THREE.Color().setHSL(0.52 + rng() * 0.06, 0.10 + rng() * 0.08, 0.10 + rng() * 0.08);
      inst.setColorAt(placed, c);
      colliders.push({ x: rx, z: rz, r: Math.max(sx, sz) * 0.9, top: y + sy });
      placed++;
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    root.add(inst); rockGroups.push(inst);
  }


  const pebbleGeo = track(new THREE.IcosahedronGeometry(0.16, 0));
  const pebbleMat = track(new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0.02 }));
  const pebbles = new THREE.InstancedMesh(pebbleGeo, pebbleMat, Q.pebbles);
  for (let i = 0; i < Q.pebbles; i++) {
    const px = (rng() - 0.5) * 90 * R, pz = (rng() - 0.5) * 90 * R;
    const s = 0.4 + rng() * 1.1;
    _v.set(px, getSeabedHeight(px, pz) - 0.03 * s, pz);
    _e.set(rng() * 0.6, rng() * Math.PI * 2, rng() * 0.6); _q.setFromEuler(_e);
    _s.set(s * (0.8 + rng() * 0.6), s * 0.5, s * (0.8 + rng() * 0.6));
    _m.compose(_v, _q, _s); pebbles.setMatrixAt(i, _m);
    pebbles.setColorAt(i, new THREE.Color().setHSL(0.5, 0.07, 0.09 + rng() * 0.08));
  }
  pebbles.instanceMatrix.needsUpdate = true;
  if (pebbles.instanceColor) pebbles.instanceColor.needsUpdate = true;
  pebbles.receiveShadow = Q.shadows;
  root.add(pebbles);


  function groundInstance(inst, i, x, z, s, hue, sat, light, bury = 0.02) {
    _v.set(x, getSeabedHeight(x, z) - bury, z);
    _e.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.12); _q.setFromEuler(_e);
    _s.setScalar(s); _m.compose(_v, _q, _s);
    inst.setMatrixAt(i, _m);
    inst.setColorAt(i, new THREE.Color().setHSL(hue, sat, light));
  }
  function placeAway(count, minR, corridor) {
    const pts = []; let guard = 0;
    while (pts.length < count && guard++ < count * 40) {
      const x = (rng() - 0.5) * 80 * R, z = (rng() - 0.5) * 80 * R;
      if (Math.hypot(x, z) < minR) continue;
      if (corridor && x > -3 && Math.abs(z) < corridor) continue;
      pts.push([x, z]);
    }
    return pts;
  }


  const spongeParts = [];
  for (let b = 0; b < 3; b++) {
    const h = 0.3 + rng() * 0.4;
    const cg = new THREE.CylinderGeometry(0.05 + rng() * 0.03, 0.08 + rng() * 0.04, h, 7, 1);
    cg.translate((rng() - 0.5) * 0.18, h / 2, (rng() - 0.5) * 0.18);
    cg.rotateZ((rng() - 0.5) * 0.3);
    spongeParts.push(cg.toNonIndexed());
  }
  const spongeGeo = track(mergeGeometries(spongeParts, false));
  spongeParts.forEach(g => g.dispose());
  const spongeMat = track(new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.03 }));
  const sponges = new THREE.InstancedMesh(spongeGeo, spongeMat, Q.sponges);
  const spongePts = placeAway(Q.sponges, 8, 7);
  spongePts.forEach(([x, z], i) => groundInstance(sponges, i, x, z, 0.8 + rng() * 1.4, 0.07 + rng() * 0.06, 0.35, 0.26 + rng() * 0.12));
  sponges.count = spongePts.length;
  sponges.instanceMatrix.needsUpdate = true;
  if (sponges.instanceColor) sponges.instanceColor.needsUpdate = true;
  sponges.castShadow = Q.shadows; root.add(sponges);


  function coralGeo() {
    const parts = [];
    function branch(x, y, z, len, rad, depth, tilt) {
      const cg = new THREE.CylinderGeometry(rad * 0.6, rad, len, 5, 1);
      cg.translate(0, len / 2, 0);
      cg.rotateZ(tilt);
      cg.translate(x, y, z);
      parts.push(cg.toNonIndexed());
      if (depth <= 0) return;
      const n = 2 + (rng() > 0.5 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + rng();
        branch(x + Math.sin(tilt) * len * 0.8, y + Math.cos(tilt) * len * 0.8, z, len * 0.62, rad * 0.62, depth - 1, tilt + (rng() - 0.5) * 0.9 + Math.sin(a) * 0.3);
      }
    }
    branch(0, 0, 0, 0.34, 0.05, 2, (rng() - 0.5) * 0.3);
    const g = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    return track(g);
  }
  const coralMat = track(new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.02 }));
  const corals = new THREE.InstancedMesh(coralGeo(), coralMat, Q.coral);
  const coralPts = placeAway(Q.coral, 9, 8);
  coralPts.forEach(([x, z], i) => groundInstance(corals, i, x, z, 0.8 + rng() * 1.3, 0.55 + rng() * 0.1, 0.18, 0.3 + rng() * 0.12));
  corals.count = coralPts.length;
  corals.instanceMatrix.needsUpdate = true;
  if (corals.instanceColor) corals.instanceColor.needsUpdate = true;
  corals.castShadow = Q.shadows; root.add(corals);


  const reefCenters = [[16, -9], [22, 10], [-18, 14]];
  const reefRockCount = reefCenters.length * 6;
  const reefRocks = new THREE.InstancedMesh(rockGeos[1], rockMat, reefRockCount);
  let ri = 0;
  for (const [cx, cz] of reefCenters) {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + rng() * 0.5;
      const r = 1.2 + rng() * 2.2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const s = 0.9 + rng() * 1.5;
      const y = getSeabedHeight(x, z) - s * 0.25;
      _e.set((rng() - 0.5) * 0.3, rng() * 6.28, (rng() - 0.5) * 0.3); _q.setFromEuler(_e);
      _v.set(x, y, z); _s.set(s * 1.2, s * 0.7, s * 1.1); _m.compose(_v, _q, _s);
      reefRocks.setMatrixAt(ri, _m);
      reefRocks.setColorAt(ri, new THREE.Color().setHSL(0.08 + rng() * 0.06, 0.18, 0.18 + rng() * 0.1));
      colliders.push({ x, z, r: s * 1.1, top: y + s * 0.7 });
      ri++;
    }
  }
  reefRocks.instanceMatrix.needsUpdate = true;
  if (reefRocks.instanceColor) reefRocks.instanceColor.needsUpdate = true;
  reefRocks.castShadow = Q.shadows; reefRocks.receiveShadow = Q.shadows;
  root.add(reefRocks);

  const reefCoralCount = reefCenters.length * 12;
  const reefCorals = new THREE.InstancedMesh(coralGeo(), coralMat, reefCoralCount);
  let rc = 0;
  for (const [cx, cz] of reefCenters) {
    for (let k = 0; k < 12; k++) {
      const a = rng() * 6.28, r = 1 + rng() * 3.4;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      groundInstance(reefCorals, rc, x, z, 1.1 + rng() * 1.6, 0.02 + rng() * 0.1, 0.32, 0.32 + rng() * 0.14);
      rc++;
    }
  }
  reefCorals.instanceMatrix.needsUpdate = true;
  if (reefCorals.instanceColor) reefCorals.instanceColor.needsUpdate = true;
  reefCorals.castShadow = Q.shadows; root.add(reefCorals);


  const volcanoProfile = [
    new THREE.Vector2(0, -0.5), new THREE.Vector2(6.2, -0.5), new THREE.Vector2(5.6, 0.2),
    new THREE.Vector2(4.2, 1.3), new THREE.Vector2(2.7, 3.1), new THREE.Vector2(1.8, 4.3),
    new THREE.Vector2(1.45, 4.5), new THREE.Vector2(1.15, 3.8), new THREE.Vector2(0.7, 3.35), new THREE.Vector2(0, 3.3)
  ];
  const volcanoGeo = track(new THREE.LatheGeometry(volcanoProfile, 28));
  const volcanoMat = track(new THREE.MeshStandardMaterial({ color: 0x1d2226, roughness: 0.98, metalness: 0.05 }));
  const volcanoCenters = [[34, -20], [-32, 24]];
  const volcanoes = [];
  const plumes = [];
  const basaltGeo = track(new THREE.CylinderGeometry(0.22, 0.34, 1.3, 6));
  const basaltMat = track(new THREE.MeshStandardMaterial({ color: 0x232a2e, roughness: 0.95, metalness: 0.04 }));
  const basaltCount = volcanoCenters.length * 14;
  const basalts = new THREE.InstancedMesh(basaltGeo, basaltMat, basaltCount);
  let bi = 0;
  for (const [cx, cz] of volcanoCenters) {
    const baseY = getSeabedHeight(cx, cz) - 0.45;
    const v = new THREE.Mesh(volcanoGeo, volcanoMat);
    v.position.set(cx, baseY, cz);
    v.rotation.y = rng() * 6.28;
    v.castShadow = Q.shadows; v.receiveShadow = Q.shadows;
    root.add(v); volcanoes.push(v);
    colliders.push({ x: cx, z: cz, r: 5.6, top: baseY + 4.5 });
    const fissure = new THREE.Mesh(
      track(new THREE.TorusGeometry(1.18, 0.045, 6, 28)),
      track(new THREE.MeshStandardMaterial({ color: 0x3a1a0a, emissive: 0xff5a1a, emissiveIntensity: 0.55, roughness: 0.8 }))
    );
    fissure.rotation.x = Math.PI / 2;
    fissure.position.set(cx, baseY + 3.62, cz);
    root.add(fissure);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * 6.28 + rng() * 0.3;
      const r = 1.7 + rng() * 0.5;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      _v.set(x, baseY + 3.9 + rng() * 0.4, z);
      _e.set((rng() - 0.5) * 0.3, rng() * 6.28, (rng() - 0.5) * 0.3); _q.setFromEuler(_e);
      _s.setScalar(0.7 + rng() * 0.8); _m.compose(_v, _q, _s);
      basalts.setMatrixAt(bi, _m); bi++;
    }

    const pn = 50;
    const pg = track(new THREE.BufferGeometry());
    const pp = new Float32Array(pn * 3), pv = new Float32Array(pn);
    for (let k = 0; k < pn; k++) {
      pp[k * 3] = cx + (rng() - 0.5) * 0.8;
      pp[k * 3 + 1] = baseY + 3.5 + rng() * 6;
      pp[k * 3 + 2] = cz + (rng() - 0.5) * 0.8;
      pv[k] = 0.25 + rng() * 0.4;
    }
    pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
    const pm = track(new THREE.PointsMaterial({ color: 0x6a7a80, size: 0.12, transparent: true, opacity: 0.16, depthWrite: false }));
    const plume = new THREE.Points(pg, pm);
    plume.userData = { baseY, cx, cz, vel: pv };
    root.add(plume); plumes.push(plume);
  }
  basalts.instanceMatrix.needsUpdate = true;
  basalts.castShadow = Q.shadows; root.add(basalts);


  const bladeGeo = track(new THREE.PlaneGeometry(0.11, 1.3, 1, 6));
  bladeGeo.translate(0, 0.65, 0);
  const grassMat = track(new THREE.MeshStandardMaterial({ color: 0x3d7a5a, roughness: 0.75, metalness: 0.04, side: THREE.DoubleSide }));
  let grassShader = null;
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = { value: 0 };
    shader.uniforms.uAmp = { value: 0.22 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uAmp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  float ph = instanceMatrix[3][0] * 0.7 + instanceMatrix[3][2] * 0.9;
  float w = clamp(transformed.y / 1.3, 0.0, 1.0); w = w * w;
  transformed.x += sin(uTime * 1.15 + ph) * w * uAmp;
  transformed.z += cos(uTime * 0.85 + ph * 1.3) * w * uAmp * 0.6;
#endif`);
    grassShader = shader;
  };
  const grass = new THREE.InstancedMesh(bladeGeo, grassMat, Q.grass);
  const grassPts = placeAway(Q.grass, 7, 6);
  grassPts.forEach(([x, z], i) => {
    _v.set(x, getSeabedHeight(x, z) - 0.02, z);
    _e.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.2); _q.setFromEuler(_e);
    const s = 0.6 + rng() * 1.1; _s.set(s, s * (0.7 + rng() * 0.8), s);
    _m.compose(_v, _q, _s); grass.setMatrixAt(i, _m);
    grass.setColorAt(i, new THREE.Color().setHSL(0.36 + rng() * 0.06, 0.32, 0.18 + rng() * 0.1));
  });
  grass.count = grassPts.length;
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  root.add(grass);

  const kelpGeo = track(new THREE.PlaneGeometry(0.16, 3.2, 1, 10));
  kelpGeo.translate(0, 1.6, 0);
  const kelpMat = track(new THREE.MeshStandardMaterial({ color: 0x35684a, roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide }));
  let kelpShader = null;
  kelpMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  float ph = instanceMatrix[3][0] * 0.5 + instanceMatrix[3][2] * 0.7;
  float w = clamp(transformed.y / 3.2, 0.0, 1.0); w = w * w;
  transformed.x += sin(uTime * 0.7 + ph) * w * 0.5;
  transformed.z += cos(uTime * 0.55 + ph * 1.2) * w * 0.3;
#endif`);
    kelpShader = shader;
  };
  const kelp = new THREE.InstancedMesh(kelpGeo, kelpMat, Q.kelp);
  const kelpPts = placeAway(Q.kelp, 12, 9);
  kelpPts.forEach(([x, z], i) => {
    _v.set(x, getSeabedHeight(x, z) - 0.03, z);
    _e.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.15); _q.setFromEuler(_e);
    const s = 0.7 + rng() * 0.9; _s.set(s, s, s);
    _m.compose(_v, _q, _s); kelp.setMatrixAt(i, _m);
    kelp.setColorAt(i, new THREE.Color().setHSL(0.34 + rng() * 0.05, 0.3, 0.16 + rng() * 0.08));
  });
  kelp.count = kelpPts.length;
  kelp.instanceMatrix.needsUpdate = true;
  if (kelp.instanceColor) kelp.instanceColor.needsUpdate = true;
  root.add(kelp);


  const snowGeo = track(new THREE.BufferGeometry());
  const snowPos = new Float32Array(Q.snow * 3);
  const snowVel = new Float32Array(Q.snow * 3);
  for (let i = 0; i < Q.snow; i++) {
    snowPos[i * 3] = (rng() - 0.5) * 80 * R;
    snowPos[i * 3 + 1] = -10 + rng() * 26;
    snowPos[i * 3 + 2] = (rng() - 0.5) * 80 * R;
    snowVel[i * 3] = (rng() - 0.5) * 0.05;
    snowVel[i * 3 + 1] = -0.02 - rng() * 0.05;
    snowVel[i * 3 + 2] = (rng() - 0.5) * 0.05;
  }
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = track(new THREE.PointsMaterial({
    map: softDotTexture(), color: 0x9fc8d8, size: 0.05, transparent: true, opacity: 0.32,
    depthWrite: false, blending: THREE.NormalBlending, sizeAttenuation: true
  }));
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  root.add(snow);


  const rays = [];
  const rayMat = track(new THREE.MeshBasicMaterial({ color: 0x7fb8d0, transparent: true, opacity: 0.012, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  for (let i = 0; i < Q.rays; i++) {
    const g = track(new THREE.CylinderGeometry(0.3 + rng() * 0.5, 1.8 + rng() * 1.2, 28, 8, 1, true));
    const ray = new THREE.Mesh(g, rayMat);
    ray.position.set((rng() - 0.5) * 34 * R, 7, (rng() - 0.5) * 34 * R);
    ray.rotation.set(0.06 + (rng() - 0.5) * 0.08, 0, (rng() - 0.5) * 0.2);
    ray.userData.phase = rng() * Math.PI * 2;
    root.add(ray); rays.push(ray);
  }


  const bubbleGeo = track(new THREE.SphereGeometry(0.04, 8, 6));
  const bubbleMat = track(new THREE.MeshBasicMaterial({ color: 0xbfe4ff, transparent: true, opacity: 0.3, depthWrite: false }));
  const bubbles = new THREE.InstancedMesh(bubbleGeo, bubbleMat, Q.bubbles);
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.frustumCulled = false;
  const bPos = new Float32Array(Q.bubbles * 3);
  const bLife = new Float32Array(Q.bubbles);
  const bSpeed = new Float32Array(Q.bubbles);
  const bWob = new Float32Array(Q.bubbles);
  const bScale = new Float32Array(Q.bubbles);
  for (let i = 0; i < Q.bubbles; i++) { bLife[i] = -rng() * 3; bSpeed[i] = 0.4 + rng() * 0.5; bWob[i] = rng() * 6.28; bScale[i] = 0.4 + rng() * 0.6; bPos[i * 3 + 1] = -50; }
  root.add(bubbles);


  function fishBodyGeometry(detail) {
    const rings = detail ? 14 : 9, radial = detail ? 10 : 7;
    const positions = [], normals = [], cols = [], indices = [];
    const back = new THREE.Color(0.13, 0.19, 0.24), belly = new THREE.Color(0.62, 0.66, 0.68), side = new THREE.Color(0.3, 0.4, 0.45);
    const c = new THREE.Color();
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const x = (t - 0.5) * 1.0;
      const r = 0.16 * Math.pow(Math.sin(Math.PI * t), 0.6) * (0.55 + 0.45 * t);
      const ry = r * 1.15, rz = r * 0.62;
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const y = Math.cos(a) * ry, z = Math.sin(a) * rz;
        positions.push(x, y, z);
        const n = new THREE.Vector3(0, y / (ry || 1), z / (rz || 1)).normalize();
        normals.push(n.x, n.y, n.z);
        const bf = THREE.MathUtils.smoothstep(-y / (ry || 1), -0.1, 0.7);
        c.copy(back).lerp(side, 1 - Math.abs(y / (ry || 1))).lerp(belly, bf);
        cols.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < radial; j++) {
        const a = i * (radial + 1) + j, b = a + radial + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    body.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    body.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    body.setIndex(indices);
    const parts = [body.toNonIndexed()];
    body.dispose();

    const dorsal = new THREE.BufferGeometry();
    dorsal.setAttribute('position', new THREE.Float32BufferAttribute([-0.08, 0.14, 0, 0.12, 0.13, 0, 0.0, 0.3, 0, -0.08, 0.14, 0, 0.0, 0.3, 0, 0.12, 0.13, 0], 3));
    dorsal.setAttribute('color', new THREE.Float32BufferAttribute(Array(6).fill([0.16, 0.22, 0.26]).flat(), 3));
    dorsal.computeVertexNormals(); parts.push(dorsal);

    for (const sgn of [-1, 1]) {
      const pec = new THREE.BufferGeometry();
      pec.setAttribute('position', new THREE.Float32BufferAttribute([0.12, -0.02, sgn * 0.08, 0.02, -0.08, sgn * 0.2, 0.0, 0.0, sgn * 0.08, 0.12, -0.02, sgn * 0.08, 0.0, 0.0, sgn * 0.08, 0.02, -0.08, sgn * 0.2], 3));
      pec.setAttribute('color', new THREE.Float32BufferAttribute(Array(6).fill([0.35, 0.42, 0.45]).flat(), 3));
      pec.computeVertexNormals(); parts.push(pec);
    }

    for (const sgn of [-1, 1]) {
      const eye = new THREE.SphereGeometry(0.022, 6, 5);
      eye.translate(0.34, 0.035, sgn * 0.055);
      const ng = eye.toNonIndexed();
      const cc = new Float32Array(ng.attributes.position.count * 3);
      for (let k = 0; k < cc.length; k += 3) { cc[k] = 0.02; cc[k + 1] = 0.02; cc[k + 2] = 0.03; }
      ng.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      parts.push(ng); eye.dispose();
    }

    for (const p of parts) {
      if (p.attributes.uv) p.deleteAttribute('uv');
      if (!p.attributes.normal) p.computeVertexNormals();
    }
    const merged = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    if (!merged) throw new Error('Fish geometry merge failed');
    return track(merged);
  }
  function fishTailGeometry() {
    const g = new THREE.BufferGeometry();
    const v = [0, 0, 0, -0.24, 0.15, 0, -0.15, 0, 0, 0, 0, 0, -0.15, 0, 0, -0.24, -0.15, 0,
      0, 0, 0, -0.15, 0, 0, -0.24, 0.15, 0, 0, 0, 0, -0.24, -0.15, 0, -0.15, 0, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    const cc = new Float32Array(12 * 3);
    for (let k = 0; k < cc.length; k += 3) { cc[k] = 0.3; cc[k + 1] = 0.38; cc[k + 2] = 0.42; }
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    g.computeVertexNormals();
    return track(g);
  }
  const fishMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.3, side: THREE.DoubleSide }));
  const fishBodies = new THREE.InstancedMesh(fishBodyGeometry(quality === 'ultra'), fishMat, Q.fish);
  const fishTails = new THREE.InstancedMesh(fishTailGeometry(), fishMat, Q.fish);
  fishBodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  fishTails.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  fishBodies.frustumCulled = false; fishTails.frustumCulled = false;
  const N = Q.fish;
  const fPos = new Float32Array(N * 3), fVel = new Float32Array(N * 3), fPhase = new Float32Array(N), fSchool = new Uint8Array(N), fSize = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const school = i % 4;
    fSchool[i] = school;
    const centers = [[-24,-18],[20,-16],[-18,20],[24,18]];
    const ax = centers[school][0], az = centers[school][1];
    fPos[i * 3] = ax + (rng() - 0.5) * 12;
    fPos[i * 3 + 1] = -2 + rng() * 4;
    fPos[i * 3 + 2] = az + (rng() - 0.5) * 12;
    fVel[i * 3] = (rng() - 0.5) * 1.2; fVel[i * 3 + 1] = (rng() - 0.5) * 0.3; fVel[i * 3 + 2] = (rng() - 0.5) * 1.2;
    fPhase[i] = rng() * 6.28; fSize[i] = 0.7 + rng() * 0.6;
    fishBodies.setColorAt(i, new THREE.Color().setHSL(0.52 + school * 0.025, 0.16, 0.50 + rng() * 0.18));
    fishTails.setColorAt(i, new THREE.Color().setHSL(0.55, 0.1, 0.5));
  }
  if (fishBodies.instanceColor) fishBodies.instanceColor.needsUpdate = true;
  if (fishTails.instanceColor) fishTails.instanceColor.needsUpdate = true;
  root.add(fishBodies, fishTails);


  const mantas = [];
  function buildManta() {
    const g = new THREE.Group();
    const mat = track(new THREE.MeshStandardMaterial({ color: 0x22303a, roughness: 0.6, metalness: 0.15, side: THREE.DoubleSide }));
    const bellyMat = track(new THREE.MeshStandardMaterial({ color: 0x8a949a, roughness: 0.6, metalness: 0.1 }));
    const body = new THREE.Mesh(track(new THREE.SphereGeometry(0.5, 12, 8)), mat);
    body.scale.set(1.4, 0.28, 0.9); g.add(body);
    const belly = new THREE.Mesh(track(new THREE.SphereGeometry(0.45, 10, 6)), bellyMat);
    belly.scale.set(1.3, 0.2, 0.8); belly.position.y = -0.06; g.add(belly);
    const wingGeo = track(new THREE.PlaneGeometry(1.6, 0.9, 6, 3));
    wingGeo.rotateX(-Math.PI / 2);
    const wings = [];
    for (const sgn of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.z = sgn * 0.35;
      const wing = new THREE.Mesh(wingGeo, mat);
      wing.position.z = sgn * 0.8;
      wing.rotation.y = sgn * 0.15;
      pivot.add(wing); g.add(pivot); wings.push(pivot);
    }
    const tail = new THREE.Mesh(track(new THREE.CylinderGeometry(0.02, 0.005, 1.4, 5)), mat);
    tail.rotation.z = Math.PI / 2; tail.position.x = -1.1; g.add(tail);
    g.userData.wings = wings;
    g.userData.phase = rng() * 6.28;
    g.userData.radius = 16 + rng() * 8;
    g.userData.y = 1 + rng() * 3;
    g.userData.speed = 0.12 + rng() * 0.06;
    g.scale.setScalar(1.4);
    return g;
  }
  for (let i = 0; i < Q.mantas; i++) { const m = buildManta(); root.add(m); mantas.push(m); }


  const jellies = [];
  function buildJelly() {
    const g = new THREE.Group();
    const bellMat = track(new THREE.MeshStandardMaterial({ color: 0x9fd4e8, transparent: true, opacity: 0.28, roughness: 0.3, metalness: 0, emissive: 0x2a5a6a, emissiveIntensity: 0.25, side: THREE.DoubleSide, depthWrite: false }));
    const bell = new THREE.Mesh(track(new THREE.SphereGeometry(0.32, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2)), bellMat);
    g.add(bell);
    const tentParts = [];
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const cg = new THREE.CylinderGeometry(0.006, 0.002, 0.7, 4, 1);
      cg.translate(Math.cos(a) * 0.18, -0.35, Math.sin(a) * 0.18);
      tentParts.push(cg.toNonIndexed());
    }
    const tentGeo = track(mergeGeometries(tentParts, false));
    tentParts.forEach(p => p.dispose());
    const tent = new THREE.Mesh(tentGeo, bellMat);
    g.add(tent);
    g.userData.phase = rng() * 6.28;
    g.userData.x = (rng() - 0.5) * 40 * R;
    g.userData.z = (rng() - 0.5) * 40 * R;
    g.userData.y = -1 + rng() * 6;
    g.userData.bell = bell;
    return g;
  }
  for (let i = 0; i < Q.jellies; i++) { const j = buildJelly(); root.add(j); jellies.push(j); }


  let whale = null;
  if (Q.whale) {
    whale = new THREE.Group();
    const wMat = track(new THREE.MeshStandardMaterial({ color: 0x1b2830, roughness: 0.7, metalness: 0.1 }));
    const body = new THREE.Mesh(track(new THREE.SphereGeometry(1, 16, 12)), wMat);
    body.scale.set(3.4, 0.9, 1.0); whale.add(body);
    const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.8, 12, 10)), wMat);
    head.scale.set(1.4, 0.85, 0.95); head.position.x = 2.6; whale.add(head);
    const tailPivot = new THREE.Group(); tailPivot.position.x = -3.2;
    const fluke = new THREE.Mesh(track(new THREE.BoxGeometry(0.9, 0.08, 2.4)), wMat);
    fluke.position.x = -0.5; tailPivot.add(fluke); whale.add(tailPivot);
    for (const sgn of [-1, 1]) {
      const fin = new THREE.Mesh(track(new THREE.BoxGeometry(1.2, 0.06, 0.5)), wMat);
      fin.position.set(1.2, -0.3, sgn * 1.0); fin.rotation.x = sgn * 0.3; whale.add(fin);
    }
    whale.userData.tailPivot = tailPivot;
    whale.userData.phase = rng() * 6.28;
    whale.scale.setScalar(1.6);
    whale.position.set(-30, 3, -38);
    root.add(whale);
  }


  const extendedLife = createExtendedMarineLife({ root, rng, getSeabedHeight, ratio: R, track });


  let propellers = [];
  function attachSubmarine(subRoot) {
    propellers = [];
    if (!subRoot) return { propellers, hasProp: false };
    const propRe = /prop|helice|hélice|propeller|rotor|screw|blade|thruster/i;
    subRoot.traverse((obj) => {
      if (propRe.test(obj.name || '')) {

        let a = obj.parent, skip = false;
        while (a && a !== subRoot) { if (propellers.includes(a)) { skip = true; break; } a = a.parent; }
        if (!skip) propellers.push(obj);
      }
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) {
            m.envMapIntensity = quality === 'ultra' ? 1.0 : 0.7;
            m.needsUpdate = true;
          }
        }
      }
    });
    return { propellers, hasProp: propellers.length > 0 };
  }


  const schoolAnchors = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const fishGrid = Array.from({ length: 32 * 32 }, () => []);
  function update(ctx) {
    const dt = Math.min(0.05, ctx.delta);
    const t = ctx.time;
    const paused = ctx.ambientPaused;
    if (seabedShader) seabedShader.uniforms.uTime.value = t;
    if (grassShader) grassShader.uniforms.uTime.value = paused ? grassShader.uniforms.uTime.value : t;
    if (kelpShader) kelpShader.uniforms.uTime.value = paused ? kelpShader.uniforms.uTime.value : t;

    if (ctx.particlesEnabled) {
      const arr = snowGeo.attributes.position.array;
      if (!paused) {
        for (let i = 0; i < arr.length; i += 3) {
          arr[i] += snowVel[i] * dt; arr[i + 1] += snowVel[i + 1] * dt; arr[i + 2] += snowVel[i + 2] * dt;
          if (arr[i + 1] < -11) arr[i + 1] = 15;
          if (arr[i] > 40) arr[i] = -40; else if (arr[i] < -40) arr[i] = 40;
          if (arr[i + 2] > 40) arr[i + 2] = -40; else if (arr[i + 2] < -40) arr[i + 2] = 40;
        }
        snowGeo.attributes.position.needsUpdate = true;
      }
      snow.visible = true;
    } else snow.visible = false;

    if (!paused) {
      for (let i = 0; i < rays.length; i++) rays[i].material.opacity = 0.007 + Math.sin(t * 0.2 + rays[i].userData.phase) * 0.004;
    }

    if (!paused) {
      for (const plume of plumes) {
        const arr = plume.geometry.attributes.position.array;
        const { baseY, cx, cz, vel } = plume.userData;
        for (let i = 0; i < vel.length; i++) {
          arr[i * 3 + 1] += vel[i] * dt;
          arr[i * 3] += Math.sin(t * 0.7 + i) * 0.004;
          if (arr[i * 3 + 1] > baseY + 10) {
            arr[i * 3] = cx + (rng() - 0.5) * 0.8;
            arr[i * 3 + 1] = baseY + 3.5;
            arr[i * 3 + 2] = cz + (rng() - 0.5) * 0.8;
          }
        }
        plume.geometry.attributes.position.needsUpdate = true;
      }
    }


    if (ctx.sternWorld) {
      for (let i = 0; i < Q.bubbles; i++) {
        bLife[i] -= dt;
        const o = i * 3;
        if (bLife[i] <= 0) {
          if (paused) { bPos[o + 1] = -50; }
          else {
            bLife[i] = 1.6 + rng() * 2.2;
            bPos[o] = ctx.sternWorld.x + (rng() - 0.5) * 0.2;
            bPos[o + 1] = ctx.sternWorld.y + (rng() - 0.5) * 0.1;
            bPos[o + 2] = ctx.sternWorld.z + (rng() - 0.5) * 0.2;
          }
        } else if (!paused) {
          bPos[o + 1] += bSpeed[i] * dt;
          bPos[o] += Math.sin(t * 1.8 + bWob[i]) * 0.008;
          bPos[o + 2] += Math.cos(t * 1.4 + bWob[i]) * 0.008;
        }
        const age = 1 - Math.max(0, bLife[i]) / 3.8;
        const s = bLife[i] > 0 ? bScale[i] * (0.5 + age * 0.7) : 0.001;
        _v.set(bPos[o], bPos[o + 1], bPos[o + 2]); _s.setScalar(s); _q.identity();
        _m.compose(_v, _q, _s); bubbles.setMatrixAt(i, _m);
      }
      bubbles.instanceMatrix.needsUpdate = true;
    }


    if (ctx.wildlifeEnabled && !paused) {
      schoolAnchors[0].set(-24 + Math.sin(t * 0.11) * 8, -1.5 + Math.sin(t * 0.2) * 1.2, -18 + Math.cos(t * 0.09) * 8);
      schoolAnchors[1].set(20 + Math.cos(t * 0.08) * 9, -0.5 + Math.sin(t * 0.17) * 1.4, -16 + Math.sin(t * 0.1) * 9);
      schoolAnchors[2].set(-18 + Math.cos(t * 0.07) * 9, -0.8 + Math.sin(t * 0.16) * 1.3, 20 + Math.sin(t * 0.09) * 8);
      schoolAnchors[3].set(24 + Math.sin(t * 0.09) * 8, -1.2 + Math.sin(t * 0.19) * 1.2, 18 + Math.cos(t * 0.08) * 9);
      for (const bucket of fishGrid) bucket.length = 0;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const ix = Math.max(0, Math.min(31, Math.floor((fPos[o] + 48) / 3)));
        const iz = Math.max(0, Math.min(31, Math.floor((fPos[o + 2] + 48) / 3)));
        fishGrid[iz * 32 + ix].push(i);
      }
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        let px = fPos[o], py = fPos[o + 1], pz = fPos[o + 2];
        let vx = fVel[o], vy = fVel[o + 1], vz = fVel[o + 2];
        let sx = 0, sy = 0, sz = 0, ax = 0, ay = 0, az = 0, cx = 0, cy = 0, cz = 0, n = 0;
        const cellX = Math.max(0, Math.min(31, Math.floor((px + 48) / 3)));
        const cellZ = Math.max(0, Math.min(31, Math.floor((pz + 48) / 3)));
        for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
          const gx = cellX + ox, gz = cellZ + oz;
          if (gx < 0 || gx > 31 || gz < 0 || gz > 31) continue;
          for (const j of fishGrid[gz * 32 + gx]) {
            if (j === i || fSchool[j] !== fSchool[i]) continue;
            const jo = j * 3;
            const dx = px - fPos[jo], dy = py - fPos[jo + 1], dz = pz - fPos[jo + 2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < 9) {
              if (d2 < 1.2 && d2 > 1e-5) { const inv = 1 / d2; sx += dx * inv; sy += dy * inv; sz += dz * inv; }
              ax += fVel[jo]; ay += fVel[jo + 1]; az += fVel[jo + 2];
              cx += fPos[jo]; cy += fPos[jo + 1]; cz += fPos[jo + 2]; n++;
            }
          }
        }
        let fx = sx * 1.4, fy = sy * 1.4, fz = sz * 1.4;
        if (n > 0) {
          fx += (ax / n - vx) * 0.6; fy += (ay / n - vy) * 0.6; fz += (az / n - vz) * 0.6;
          fx += (cx / n - px) * 0.12; fy += (cy / n - py) * 0.12; fz += (cz / n - pz) * 0.12;
        }
        const anchor = schoolAnchors[fSchool[i]];
        fx += (anchor.x - px) * 0.05; fy += (anchor.y - py) * 0.06; fz += (anchor.z - pz) * 0.05;

        if (ctx.subWorldPos) {
          const dx = px - ctx.subWorldPos.x, dy = py - ctx.subWorldPos.y, dz = pz - ctx.subWorldPos.z;
          const d = Math.hypot(dx, dy, dz);
          if (d < 4 && d > 1e-4) { const k = (4 - d) * 2.2 / d; fx += dx * k; fy += dy * k; fz += dz * k; }
        }
        if (ctx.obstacleWorld) {
          const dx = px - ctx.obstacleWorld.x, dy = py - ctx.obstacleWorld.y, dz = pz - ctx.obstacleWorld.z;
          const d = Math.hypot(dx, dy, dz);
          if (d < 2.6 && d > 1e-4) { const k = (2.6 - d) * 2.5 / d; fx += dx * k; fy += dy * k; fz += dz * k; }
        }
        for (const c of colliders) {
          const dx = px - c.x, dz = pz - c.z;
          const d = Math.hypot(dx, dz);
          if (d < c.r + 0.8 && py < c.top + 0.6 && d > 1e-4) { const k = (c.r + 0.8 - d) * 3 / d; fx += dx * k; fz += dz * k; fy += 1.2; }
        }
        const ground = getSeabedHeight(px, pz);
        if (py < ground + 0.9) fy += (ground + 0.9 - py) * 4;
        if (py > 5) fy -= (py - 5) * 2;
        if (px > 46) fx -= (px - 46) * 2; else if (px < -46) fx += (-46 - px) * 2;
        if (pz > 46) fz -= (pz - 46) * 2; else if (pz < -46) fz += (-46 - pz) * 2;

        const fl = Math.hypot(fx, fy, fz);
        if (fl > 3) { fx *= 3 / fl; fy *= 3 / fl; fz *= 3 / fl; }
        vx += fx * dt; vy += fy * dt; vz += fz * dt;
        let sp = Math.hypot(vx, vy, vz);
        const maxS = 2.1, minS = 0.55;
        if (sp > maxS) { vx *= maxS / sp; vy *= maxS / sp; vz *= maxS / sp; sp = maxS; }
        else if (sp < minS && sp > 1e-4) { vx *= minS / sp; vy *= minS / sp; vz *= minS / sp; sp = minS; }
        px += vx * dt; py += vy * dt; pz += vz * dt;
        const g2 = getSeabedHeight(px, pz);
        if (py < g2 + 0.5) py = g2 + 0.5;
        fPos[o] = px; fPos[o + 1] = py; fPos[o + 2] = pz;
        fVel[o] = vx; fVel[o + 1] = vy; fVel[o + 2] = vz;

        _v.set(vx, vy, vz).normalize();
        _q.setFromUnitVectors(X_AXIS, _v);
        const bank = THREE.MathUtils.clamp(-(fx * _v.z - fz * _v.x) * 0.25, -0.5, 0.5);
        _q2.setFromAxisAngle(X_AXIS, bank); _q.multiply(_q2);
        const s = fSize[i];
        _v2.set(px, py, pz); _s.setScalar(s);
        _m.compose(_v2, _q, _s); fishBodies.setMatrixAt(i, _m);
        const wag = Math.sin(t * (3.5 + sp * 2.2) + fPhase[i]) * 0.5;
        _v.set(-0.5 * s, 0, 0).applyQuaternion(_q).add(_v2);
        _q2.setFromAxisAngle(Y_AXIS, wag);
        _q2.premultiply(_q);
        _s.setScalar(s);
        _m2.compose(_v, _q2, _s); fishTails.setMatrixAt(i, _m2);
      }
      fishBodies.instanceMatrix.needsUpdate = true;
      fishTails.instanceMatrix.needsUpdate = true;
      fishBodies.visible = fishTails.visible = true;
    } else {
      fishBodies.visible = fishTails.visible = ctx.wildlifeEnabled;
    }

    if (ctx.wildlifeEnabled) {
      for (const m of mantas) {
        if (!paused) {
          const a = t * m.userData.speed + m.userData.phase;
          m.position.set(Math.cos(a) * m.userData.radius, m.userData.y + Math.sin(t * 0.3 + m.userData.phase) * 0.6, Math.sin(a) * m.userData.radius - 6);
          m.rotation.y = -a - Math.PI / 2;
          const flap = Math.sin(t * 1.3 + m.userData.phase) * 0.4;
          m.userData.wings[0].rotation.x = flap;
          m.userData.wings[1].rotation.x = -flap;
        }
        m.visible = true;
      }
      for (const j of jellies) {
        if (!paused) {
          const pulse = Math.sin(t * 1.6 + j.userData.phase);
          j.userData.bell.scale.set(1 + pulse * 0.08, 1 - pulse * 0.12, 1 + pulse * 0.08);
          j.position.set(j.userData.x + Math.sin(t * 0.15 + j.userData.phase) * 1.5, j.userData.y + Math.sin(t * 0.22 + j.userData.phase) * 1.2 + pulse * 0.15, j.userData.z + Math.cos(t * 0.12 + j.userData.phase) * 1.5);
        }
        j.visible = true;
      }
      if (whale) {
        if (!paused) {
          const a = t * 0.03 + whale.userData.phase;
          whale.position.set(Math.cos(a) * 34 - 6, 3.5 + Math.sin(t * 0.1) * 0.8, Math.sin(a) * 34 - 14);
          whale.rotation.y = -a - Math.PI / 2;
          whale.userData.tailPivot.rotation.y = Math.sin(t * 0.7) * 0.25;
        }
        whale.visible = true;
      }
    } else {
      mantas.forEach(m => m.visible = false);
      jellies.forEach(j => j.visible = false);
      if (whale) whale.visible = false;
    }


    extendedLife.update(ctx, Q);


    if (!paused && ctx.propellers) {
      for (const p of ctx.propellers) p.rotation.x += 6 * dt;
    }
  }

  function setOptions(opts) {
    if (opts.caustics !== undefined && seabedShader) seabedShader.uniforms.uCaustic.value = opts.caustics ? 0.32 : 0;
  }

  function dispose() {
    scene.remove(root);
    root.traverse((o) => {
      if (o.geometry) disposables.add(o.geometry);
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(m => disposables.add(m));
      }
    });
    for (const d of disposables) { if (d && d.dispose) d.dispose(); }
    disposables.clear();
  }


  const sonarTargets = [];
  function tag(obj, label, category, instanceLabel) {
    obj.userData.sonar = { label, category, instanceLabel };
    sonarTargets.push(obj);
  }
  rockGroups.forEach(g => tag(g, 'Rock', 'rock'));
  tag(pebbles, 'Pebble / stone', 'rock');
  tag(sponges, 'Tubular sponge', 'sponge');
  tag(corals, 'Branching coral', 'coral');
  tag(grass, 'Seagrass / algae', 'vegetation');
  tag(kelp, 'Brown algae (kelp)', 'vegetation');
  tag(reefRocks, 'Reef · coral rock', 'reef');
  tag(reefCorals, 'Reef · coral', 'reef');
  volcanoes.forEach(v => tag(v, 'Underwater volcano · basalt', 'volcano'));
  tag(basalts, 'Volcano · basalt column', 'volcano');
  tag(fishBodies, 'Fish', 'fish', id => 'Fish · school ' + (id % 4 + 1));
  tag(fishTails, 'Fish', 'fish', id => 'Fish · school ' + (id % 4 + 1));
  mantas.forEach(m => m.traverse(o => { if (o.isMesh) tag(o, 'Manta ray', 'manta'); }));
  jellies.forEach(j => j.traverse(o => { if (o.isMesh) tag(o, 'Jellyfish', 'jelly'); }));
  if (whale) whale.traverse(o => { if (o.isMesh) tag(o, 'Whale (distant silhouette)', 'whale'); });
  for (const target of extendedLife.sonarTargets) tag(target.object, target.label, target.category);

  return { update, dispose, attachSubmarine, getSeabedHeight, getColliders: () => colliders, getSonarTargets: () => sonarTargets, setOptions, quality: Q };
}
