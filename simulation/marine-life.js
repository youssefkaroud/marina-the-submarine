/* Additional procedural Mediterranean-style marine life.
 * Kept separate from the terrain renderer so each species can be tested and
 * disposed independently. All assets are generated locally; no downloads.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function createExtendedMarineLife({ root, rng, getSeabedHeight, ratio: R, track }) {
  const sonarTargets = [];
  const material = (color, extra = {}) => track(new THREE.MeshStandardMaterial({ color, roughness: 0.58, metalness: 0.08, ...extra }));

  function addMesh(group, geometry, mat, position = [0, 0, 0], scale = [1, 1, 1], rotation = [0, 0, 0]) {
    const mesh = new THREE.Mesh(track(geometry), mat);
    mesh.position.set(...position); mesh.scale.set(...scale); mesh.rotation.set(...rotation);
    group.add(mesh); return mesh;
  }

  function swimmerData(radius, y, speed, phase) {
    return { radius, y, speed, phase: phase ?? rng() * Math.PI * 2 };
  }

  function makeTurtle(mat) {
    const g = new THREE.Group();
    addMesh(g, new THREE.SphereGeometry(0.5, 14, 9), mat, [0, 0, 0], [1.05, 0.42, 1.35]);
    addMesh(g, new THREE.SphereGeometry(0.22, 10, 7), mat, [0.66, 0.02, 0], [1.1, 0.8, 0.85]);
    const flippers = [];
    for (const sgn of [-1, 1]) {
      flippers.push(addMesh(g, new THREE.SphereGeometry(0.24, 8, 6), mat, [-0.05, -0.04, sgn * 0.55], [1.5, 0.12, 0.55]));
      flippers.push(addMesh(g, new THREE.SphereGeometry(0.16, 8, 6), mat, [-0.48, -0.03, sgn * 0.32], [1.3, 0.12, 0.45]));
    }
    g.userData.flippers = flippers;
    return g;
  }

  function makeShark(mat, dolphin = false) {
    const g = new THREE.Group();
    addMesh(g, new THREE.SphereGeometry(0.5, 14, 9), mat, [0, 0, 0], dolphin ? [2.0, 0.52, 0.58] : [2.2, 0.48, 0.55]);
    addMesh(g, new THREE.ConeGeometry(0.24, 0.75, 9), mat, [1.02, -0.02, 0], [1, 1, 1], [0, 0, -Math.PI / 2]);
    addMesh(g, new THREE.ConeGeometry(0.24, 0.55, 4), mat, [-0.05, 0.32, 0], [0.35, 1, 1.3]);
    const tail = new THREE.Group(); tail.position.x = -1.02;
    addMesh(tail, new THREE.ConeGeometry(0.35, 0.65, 4), mat, [-0.18, 0, 0], [0.35, 1, 1.6], [0, 0, Math.PI / 2]);
    g.add(tail); g.userData.tail = tail;
    for (const sgn of [-1, 1]) addMesh(g, new THREE.ConeGeometry(0.16, 0.65, 4), mat, [0.15, -0.16, sgn * 0.42], [0.4, 1, 1], [sgn * 1.1, 0, 0]);
    return g;
  }

  function makeSquid(mat) {
    const g = new THREE.Group();
    addMesh(g, new THREE.ConeGeometry(0.2, 0.72, 10), mat, [0, 0.18, 0], [1, 1, 1], [0, 0, Math.PI]);
    addMesh(g, new THREE.SphereGeometry(0.16, 9, 7), mat, [0, -0.17, 0], [1, 0.8, 1]);
    const tentParts = [];
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2;
      const leg = new THREE.CylinderGeometry(0.008, 0.003, 0.55, 4);
      leg.rotateZ(Math.cos(a) * 0.28); leg.rotateX(Math.sin(a) * 0.28);
      leg.translate(Math.cos(a) * 0.09, -0.48, Math.sin(a) * 0.09);
      tentParts.push(leg.toNonIndexed()); leg.dispose();
    }
    const tent = track(mergeGeometries(tentParts, false)); tentParts.forEach(p => p.dispose());
    addMesh(g, tent, mat);
    g.userData.mantle = g.children[0];
    return g;
  }

  function makeCrab(mat) {
    const g = new THREE.Group();
    addMesh(g, new THREE.SphereGeometry(0.25, 10, 7), mat, [0, 0.08, 0], [1.25, 0.45, 1]);
    const legParts = [];
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const leg = new THREE.CylinderGeometry(0.015, 0.008, 0.42, 4);
        leg.rotateZ(sgn * (0.9 + k * 0.15)); leg.translate(sgn * 0.28, 0.02, (k - 1) * 0.15);
        legParts.push(leg.toNonIndexed()); leg.dispose();
      }
      addMesh(g, new THREE.SphereGeometry(0.1, 7, 5), mat, [0.32, 0.12, sgn * 0.2], [1.3, 0.7, 1]);
    }
    const legs = track(mergeGeometries(legParts, false)); legParts.forEach(p => p.dispose());
    addMesh(g, legs, mat);
    return g;
  }

  const species = {
    turtles: [], sharks: [], dolphins: [], squid: [], crabs: []
  };
  const turtleMat = material(0x54735a), sharkMat = material(0x596b78), dolphinMat = material(0x8299a6), squidMat = material(0xb57f86, { transparent: true, opacity: 0.86 }), crabMat = material(0x9a5f4b);
  for (let i = 0; i < 5; i++) species.turtles.push(makeTurtle(turtleMat));
  for (let i = 0; i < 3; i++) species.sharks.push(makeShark(sharkMat));
  for (let i = 0; i < 3; i++) species.dolphins.push(makeShark(dolphinMat, true));
  for (let i = 0; i < 12; i++) species.squid.push(makeSquid(squidMat));
  for (let i = 0; i < 16; i++) species.crabs.push(makeCrab(crabMat));
  for (const list of Object.values(species)) for (const animal of list) root.add(animal);

  // Five-armed sea stars, instanced across the seabed.
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 - Math.PI / 2, radius = i % 2 ? 0.13 : 0.34;
    const x = Math.cos(a) * radius, y = Math.sin(a) * radius;
    if (i === 0) starShape.moveTo(x, y); else starShape.lineTo(x, y);
  }
  starShape.closePath();
  const starGeo = track(new THREE.ExtrudeGeometry(starShape, { depth: 0.055, bevelEnabled: false }));
  starGeo.rotateX(-Math.PI / 2);
  const starMat = material(0xc98b62);
  const stars = new THREE.InstancedMesh(starGeo, starMat, 36);
  stars.instanceMatrix.setUsage(THREE.DynamicDrawUsage); stars.frustumCulled = false; root.add(stars);
  const starData = [];
  for (let i = 0; i < 36; i++) starData.push({ x: (rng() - 0.5) * 82 * R, z: (rng() - 0.5) * 82 * R, r: rng() * Math.PI * 2, s: 0.65 + rng() * 0.8 });

  // Small shrimp, instanced with a curved segmented silhouette.
  const shrimpParts = [];
  for (let i = 0; i < 5; i++) {
    const seg = new THREE.SphereGeometry(0.07 - i * 0.007, 7, 5);
    seg.scale(1.4, 0.7, 0.8); seg.translate(-i * 0.075, Math.sin(i * 0.7) * 0.025, 0);
    shrimpParts.push(seg.toNonIndexed()); seg.dispose();
  }
  const shrimpGeo = track(mergeGeometries(shrimpParts, false)); shrimpParts.forEach(p => p.dispose());
  const shrimpMat = material(0xd39b83, { transparent: true, opacity: 0.85 });
  const shrimp = new THREE.InstancedMesh(shrimpGeo, shrimpMat, 40);
  shrimp.instanceMatrix.setUsage(THREE.DynamicDrawUsage); shrimp.frustumCulled = false; root.add(shrimp);
  const shrimpData = [];
  for (let i = 0; i < 40; i++) shrimpData.push({ x: (rng() - 0.5) * 76 * R, z: (rng() - 0.5) * 76 * R, phase: rng() * Math.PI * 2, s: 0.7 + rng() * 0.8 });

  sonarTargets.push(
    { object: stars, label: 'Sea star', category: 'starfish' },
    { object: shrimp, label: 'Shrimp', category: 'shrimp' }
  );
  for (const [key, label, category] of [['turtles', 'Sea turtle', 'turtle'], ['sharks', 'Shark', 'shark'], ['dolphins', 'Dolphin', 'dolphin'], ['squid', 'Squid', 'squid'], ['crabs', 'Crab', 'crab']]) {
    for (const animal of species[key]) animal.traverse(o => { if (o.isMesh) sonarTargets.push({ object: o, label, category }); });
  }

  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
  const euler = new THREE.Euler();
  function update(ctx, counts) {
    const t = ctx.time, paused = ctx.ambientPaused;
    stars.count = Math.min(36, counts.starfish || 0);
    shrimp.count = Math.min(40, counts.shrimp || 0);
    for (let i = 0; i < stars.count; i++) {
      const d = starData[i], y = getSeabedHeight(d.x, d.z) + 0.09;
      position.set(d.x, y, d.z); euler.set(0, d.r, 0); quaternion.setFromEuler(euler); scale.setScalar(d.s);
      matrix.compose(position, quaternion, scale); stars.setMatrixAt(i, matrix);
    }
    stars.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < shrimp.count; i++) {
      const d = shrimpData[i], angle = d.phase + (paused ? 0 : t * 0.18);
      const x = d.x + Math.sin(angle) * 1.2, z = d.z + Math.cos(angle) * 1.2, y = getSeabedHeight(x, z) + 0.18 + Math.abs(Math.sin(t * 2 + d.phase)) * 0.08;
      position.set(x, y, z); euler.set(0, -angle, 0); quaternion.setFromEuler(euler); scale.setScalar(d.s);
      matrix.compose(position, quaternion, scale); shrimp.setMatrixAt(i, matrix);
    }
    shrimp.instanceMatrix.needsUpdate = true;

    const animate = (list, count, speedScale = 1) => {
      for (let i = 0; i < list.length; i++) {
        const animal = list[i]; animal.visible = ctx.wildlifeEnabled && i < count;
        if (!animal.visible) continue;
        const data = animal.userData.motion;
        if (!paused) {
          const a = t * data.speed * speedScale + data.phase;
          animal.position.set(Math.cos(a) * data.radius, data.y + Math.sin(t * 0.24 + data.phase) * 0.45, Math.sin(a) * data.radius);
          animal.rotation.y = -a - Math.PI / 2;
          if (animal.userData.tail) animal.userData.tail.rotation.y = Math.sin(t * 2.4 + data.phase) * 0.35;
          if (animal.userData.flippers) animal.userData.flippers.forEach((f, k) => { f.rotation.x = Math.sin(t * 2 + data.phase + k * 0.5) * 0.35; });
          if (animal.userData.mantle) animal.userData.mantle.scale.y = 1 + Math.sin(t * 2.2 + data.phase) * 0.12;
        }
      }
    };
    animate(species.turtles, counts.turtles || 0, 0.55);
    animate(species.sharks, counts.sharks || 0, 0.8);
    animate(species.dolphins, counts.dolphins || 0, 1.1);
    animate(species.squid, counts.squid || 0, 0.35);
    for (let i = 0; i < species.crabs.length; i++) {
      const crab = species.crabs[i]; crab.visible = ctx.wildlifeEnabled && i < (counts.crabs || 0);
      if (!crab.visible) continue;
      const d = crab.userData.motion;
      crab.position.set(d.x + (paused ? 0 : Math.sin(t * 0.35 + d.phase) * 1.4), getSeabedHeight(d.x, d.z) + 0.16, d.z + (paused ? 0 : Math.cos(t * 0.28 + d.phase) * 1.4));
      crab.rotation.y = -t * 0.12 + d.phase;
    }
  }

  for (const list of [species.turtles, species.sharks, species.dolphins, species.squid]) {
    for (const animal of list) animal.userData.motion = swimmerData((18 + rng() * 24) * R, -0.5 + rng() * 4.5, 0.07 + rng() * 0.08);
  }
  for (const crab of species.crabs) crab.userData.motion = { x: (rng() - 0.5) * 78 * R, z: (rng() - 0.5) * 78 * R, phase: rng() * Math.PI * 2 };
  return { sonarTargets, update, counts: { turtles: 5, sharks: 3, dolphins: 3, squid: 12, starfish: 36, crabs: 16, shrimp: 40 } };
}
