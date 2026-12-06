/* Sonar wave and echo visualization. */

import * as THREE from 'three';

export function createSceneSonar({ scene, getMarine, getSeabedHeight, getExtraTargets }) {
  const raycaster = new THREE.Raycaster();
  raycaster.firstHitOnly = false;
  const origin = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const localPatterns = new Map();
  let lastScan = -Infinity;
  let cached = emptyResult();

  function emptyResult() {
    return { hasEcho: false, distanceCm: null, label: null, category: null, point: null, normal: null, bounds: null, scannedAt: 0, rays: 0, rangeCm: 0, object: null, instanceId: null };
  }

  function pattern(quality) {
    if (localPatterns.has(quality)) return localPatterns.get(quality);
    const rings = quality === 'low' ? [[0.55, 8], [1, 8]]
      : quality === 'ultra' ? [[0.33, 12], [0.66, 16], [1, 20]]
      : [[0.35, 10], [0.7, 12], [1, 14]];
    const dirs = [new THREE.Vector3(1, 0, 0)];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (const [frac, count] of rings) {
      for (let i = 0; i < count; i++) {
        const phi = i * golden + frac * 2.3;
        const tan = Math.tan(frac * 7.5 * Math.PI / 180);
        dirs.push(new THREE.Vector3(1, Math.cos(phi) * tan, Math.sin(phi) * tan).normalize());
      }
    }
    localPatterns.set(quality, dirs);
    return dirs;
  }

  function visible(o) {
    let n = o;
    while (n) { if (!n.visible) return false; n = n.parent; }
    return true;
  }

  function groundHit(maxDist) {
    const step = 0.3;
    let prevT = 0;
    let prevF = origin.y - getSeabedHeight(origin.x, origin.z);
    if (prevF <= 0) return null;
    for (let t = step; t <= maxDist + 1e-6; t += step) {
      point.copy(origin).addScaledVector(dir, t);
      const f = point.y - getSeabedHeight(point.x, point.z);
      if (f <= 0 && prevF > 0) {
        let lo = prevT, hi = t;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2;
          point.copy(origin).addScaledVector(dir, mid);
          const fm = point.y - getSeabedHeight(point.x, point.z);
          if (fm > 0) lo = mid; else hi = mid;
        }
        const dist = (lo + hi) / 2;
        point.copy(origin).addScaledVector(dir, dist);
        const hx = getSeabedHeight(point.x + 0.25, point.z) - getSeabedHeight(point.x - 0.25, point.z);
        const hz = getSeabedHeight(point.x, point.z + 0.25) - getSeabedHeight(point.x, point.z - 0.25);
        normal.set(-hx, 0.5, -hz).normalize();
        return { distance: dist, point: point.clone(), normal: normal.clone(), label: 'Seabed · sand/sediment', category: 'seabed', object: null, instanceId: null };
      }
      prevT = t; prevF = f;
    }
    return null;
  }

  function describeHit(hit) {
    const o = hit.object;
    const meta = o.userData.sonar || {};
    let label = meta.label || o.name || 'Obstacle';
    if (meta.instanceLabel && hit.instanceId !== undefined) label = meta.instanceLabel(hit.instanceId);
    let bounds = null;
    if (meta.category !== 'seabed' && o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      bounds = o.geometry.boundingBox.clone();
      if (o.isInstancedMesh && hit.instanceId !== undefined) {
        o.getMatrixAt(hit.instanceId, mat);
        mat.premultiply(o.matrixWorld);
        bounds.applyMatrix4(mat);
      } else {
        bounds.applyMatrix4(o.matrixWorld);
      }
    }
    const n = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
    if (o.isInstancedMesh && hit.instanceId !== undefined) {
      o.getMatrixAt(hit.instanceId, mat);
      mat.premultiply(o.matrixWorld);
      n.transformDirection(mat);
    } else {
      n.transformDirection(o.matrixWorld);
    }
    return { distance: hit.distance, point: hit.point.clone(), normal: n, label, category: meta.category || 'scene', object: o, instanceId: hit.instanceId ?? null, bounds };
  }




  function scan(now, opts) {
    const interval = opts.intervalMs ?? 100;
    if (!opts.force && now - lastScan < interval) return cached;
    lastScan = now;
    const marine = getMarine();
    if (!marine) { cached = emptyResult(); return cached; }
    const rangeUnits = opts.rangeCm * opts.unitsPerCm;
    opts.sonarGroup.updateWorldMatrix(true, false);
    opts.sonarGroup.matrixWorld.decompose(origin, quat, scale);
    forward.set(1, 0, 0).applyQuaternion(quat).normalize();
    up.set(0, 1, 0).applyQuaternion(quat).normalize();
    right.set(0, 0, 1).applyQuaternion(quat).normalize();

    const targets = marine.getSonarTargets().filter(visible);
    if (getExtraTargets) { const extra = getExtraTargets(); if (extra && extra.length) targets.push(...extra.filter(visible)); }
    const dirs = pattern(opts.quality || 'high');
    raycaster.near = 0.03;
    raycaster.far = rangeUnits;
    let best = null;
    for (const local of dirs) {
      dir.copy(forward).addScaledVector(up, local.y).addScaledVector(right, local.z).normalize();
      raycaster.set(origin, dir);
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length) {
        const h = hits[0];
        if (!best || h.distance < best.distance) best = describeHit(h);
      }
      const g = groundHit(rangeUnits);
      if (g && (!best || g.distance < best.distance)) best = g;
    }
    if (!best) {
      cached = { ...emptyResult(), scannedAt: now, rays: dirs.length, rangeCm: opts.rangeCm };
      return cached;
    }
    cached = {
      hasEcho: true,
      distanceCm: best.distance / opts.unitsPerCm,
      label: best.label,
      category: best.category,
      point: best.point,
      normal: best.normal,
      bounds: best.bounds || null,
      object: best.object,
      instanceId: best.instanceId,
      scannedAt: now,
      rays: dirs.length,
      rangeCm: opts.rangeCm
    };
    return cached;
  }

  function invalidate() { lastScan = -Infinity; cached = emptyResult(); }
  return { scan, invalidate, get last() { return cached; } };
}
