/* Optional external marine-life import. */

import * as THREE from 'three';
import { disposeTree } from './model-import.js';

export function createFaunaManager({ scene, importer, getSeabedHeight, onChange }) {
  const animals = [];
  const sonarTargets = [];
  let seq = 0;

  function notify() { if (onChange) onChange(); }




  async function importFiles(fileList, opts = {}) {
    const { gltf, info } = await importer.importFiles(fileList);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(maxDim) || maxDim <= 1e-6) {
      disposeTree(gltf.scene);
      throw new Error('The animal model is empty or has invalid dimensions.');
    }
    const center = box.getCenter(new THREE.Vector3());
    gltf.scene.position.sub(center);

    const targetSize = opts.size || 2.0;
    const inner = new THREE.Group(); inner.name = 'faunaInner';
    inner.add(gltf.scene);
    inner.scale.setScalar(targetSize / maxDim);
    const root = new THREE.Group(); root.name = 'faunaRoot';
    root.add(inner);

    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = true;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) if (m && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) { m.envMapIntensity = 0.85; m.needsUpdate = true; }
    });


    const mixer = new THREE.AnimationMixer(gltf.scene);
    const clips = gltf.animations || [];
    const actions = clips.map(c => mixer.clipAction(c));
    if (actions.length) { actions[0].setLoop(THREE.LoopRepeat, Infinity); actions[0].play(); }


    const id = ++seq;
    const angle = Math.random() * Math.PI * 2;
    const radius = 9 + Math.random() * 22;
    const cx = Math.cos(angle) * radius, cz = Math.sin(angle) * radius;
    const seabed = getSeabedHeight ? getSeabedHeight(cx, cz) : 0;
    const baseY = seabed + 2.2 + Math.random() * 4;
    root.position.set(cx, baseY, cz);
    scene.add(root);


    const label = opts.label || info.name.replace(/\.(glb|gltf)$/i, '');
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      o.userData.sonar = { label: label + ' (imported marine life)', category: 'fauna' };
      sonarTargets.push(o);
    });

    const animal = {
      id, name: label, root, inner, mixer, actions, clips,
      clipNames: clips.map((c, i) => c.name || ('clip ' + (i + 1))),
      currentClip: 0, paused: false,
      speed: opts.speed ?? 1, size: targetSize, maxDim,
      yawOffset: 0,
      center: new THREE.Vector3(cx, baseY, cz),
      pathRadius: 3 + Math.random() * 4,
      pathSpeed: (0.25 + Math.random() * 0.3) * (Math.random() < 0.5 ? 1 : -1),
      phase: Math.random() * Math.PI * 2,
      bobAmp: 0.3 + Math.random() * 0.5,
      info
    };
    animals.push(animal);
    notify();
    return animal;
  }

  const _next = new THREE.Vector3();
  function update(dt, t) {
    for (const a of animals) {
      if (a.paused) continue;
      a.mixer.update(dt);
      const ang = a.phase + t * a.pathSpeed * a.speed;
      const x = a.center.x + Math.cos(ang) * a.pathRadius;
      const z = a.center.z + Math.sin(ang) * a.pathRadius;
      let y = a.center.y + Math.sin(t * 0.7 + a.phase) * a.bobAmp;
      const sb = getSeabedHeight ? getSeabedHeight(x, z) : -Infinity;
      if (y < sb + 0.6) y = sb + 0.6;
      const sgn = Math.sign(a.pathSpeed) || 1;
      _next.set(a.center.x + Math.cos(ang + 0.05 * sgn) * a.pathRadius, y, a.center.z + Math.sin(ang + 0.05 * sgn) * a.pathRadius);
      const heading = Math.atan2(_next.x - x, _next.z - z);
      a.root.position.set(x, y, z);
      a.root.rotation.y = heading + a.yawOffset;
    }
  }

  function byId(id) { return animals.find(a => a.id === id); }

  function remove(id) {
    const i = animals.findIndex(a => a.id === id);
    if (i < 0) return;
    const a = animals[i];
    a.mixer.stopAllAction();
    scene.remove(a.root);
    disposeTree(a.root);
    for (let k = sonarTargets.length - 1; k >= 0; k--) {
      let n = sonarTargets[k], inRoot = false;
      while (n) { if (n === a.root) { inRoot = true; break; } n = n.parent; }
      if (inRoot) sonarTargets.splice(k, 1);
    }
    animals.splice(i, 1);
    notify();
  }

  function clear() { for (const a of [...animals]) remove(a.id); }

  function setClip(id, index) {
    const a = byId(id); if (!a || !a.actions.length) return;
    const idx = Math.max(0, Math.min(index, a.actions.length - 1));
    a.actions.forEach((act, i) => { if (i === idx) { act.reset().setLoop(THREE.LoopRepeat, Infinity).play(); } else act.stop(); });
    a.currentClip = idx;
  }
  function setPaused(id, paused) { const a = byId(id); if (a) a.paused = !!paused; }
  function setYaw(id, delta) { const a = byId(id); if (a) a.yawOffset += delta; }
  function setSize(id, size) { const a = byId(id); if (!a) return; a.size = size; a.inner.scale.setScalar(size / a.maxDim); }
  function setSpeed(id, speed) { const a = byId(id); if (a) a.speed = speed; }

  return {
    importFiles, update, remove, clear,
    setClip, setPaused, setYaw, setSize, setSpeed,
    list: () => animals,
    getCount: () => animals.length,
    getSonarTargets: () => sonarTargets
  };
}
