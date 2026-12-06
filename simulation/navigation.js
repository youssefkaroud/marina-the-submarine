/* ROV movement bounds and navigation helpers. */

import * as THREE from 'three';

const AXES = {
  yawLeft:   { axis: new THREE.Vector3(0, 1, 0), sign: 1 },
  yawRight:  { axis: new THREE.Vector3(0, 1, 0), sign: -1 },
  pitchUp:   { axis: new THREE.Vector3(0, 0, 1), sign: 1 },
  pitchDown: { axis: new THREE.Vector3(0, 0, 1), sign: -1 },
  rollRight: { axis: new THREE.Vector3(1, 0, 0), sign: 1 },
  rollLeft:  { axis: new THREE.Vector3(1, 0, 0), sign: -1 }
};

export const KEYMAPS = {
  wasd: {
    w: 'forward', z: 'forward', s: 'back', a: 'left', d: 'right', q: 'down', e: 'up',
    arrowleft: 'yawLeft', arrowright: 'yawRight', arrowup: 'pitchUp', arrowdown: 'pitchDown',
    j: 'rollLeft', l: 'rollRight', shift: 'boost'
  },
  azerty: {
    z: 'forward', s: 'back', q: 'left', d: 'right', a: 'down', e: 'up',
    arrowleft: 'yawLeft', arrowright: 'yawRight', arrowup: 'pitchUp', arrowdown: 'pitchDown',
    j: 'rollLeft', l: 'rollRight', shift: 'boost'
  }
};

export function createNavigation({ object, getSeabedHeight, getColliders, settings }) {
  const held = new Set();
  const velocity = new THREE.Vector3();
  const desired = new THREE.Vector3();
  const step = new THREE.Vector3();
  const dq = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const state = { layout: 'wasd', collided: false, speed: 0 };
  const HOME = new THREE.Vector3(0, 0, 0);



  const BOUNDS = { x: 122, z: 122, yMin: -30, yMax: 22 };
  const RADIUS = 1.15;

  function setKey(action, down) {
    if (!action) return;
    if (down) held.add(action); else held.delete(action);
  }
  function clearKeys() { held.clear(); }
  function stop() { held.clear(); velocity.set(0, 0, 0); }
  function resetPosition() { object.position.copy(HOME); velocity.set(0, 0, 0); }
  function resetAttitude() { object.quaternion.identity(); velocity.set(0, 0, 0); }
  function setLayout(name) { state.layout = KEYMAPS[name] ? name : 'wasd'; held.clear(); }

  function update(dt) {
    dt = Math.min(dt, 0.05);
    state.collided = false;
    const rotSpeed = 1.35 * (held.has('boost') ? 1.5 : 1);
    for (const [name, def] of Object.entries(AXES)) {
      if (!held.has(name)) continue;
      dq.setFromAxisAngle(def.axis, def.sign * rotSpeed * dt);
      object.quaternion.multiply(dq).normalize();
    }

    desired.set(0, 0, 0);
    if (held.has('forward')) desired.x += 1;
    if (held.has('back')) desired.x -= 1;
    if (held.has('right')) desired.z += 1;
    if (held.has('left')) desired.z -= 1;
    if (held.has('up')) desired.y += 1;
    if (held.has('down')) desired.y -= 1;
    const moving = desired.lengthSq() > 0;
    if (moving) {
      desired.normalize().applyQuaternion(object.quaternion);
      const speed = 2.8 * (settings.moveSpeed || 1) * (held.has('boost') ? 1.9 : 1);
      desired.multiplyScalar(speed);
    }
    const blend = 1 - Math.exp(-dt * (moving ? 5 : 7));
    velocity.lerp(desired, blend);
    if (velocity.lengthSq() < 1e-6) velocity.set(0, 0, 0);

    const dist = velocity.length() * dt;
    const substeps = Math.max(1, Math.ceil(dist / 0.22));
    const sdt = dt / substeps;
    for (let s = 0; s < substeps; s++) {
      step.copy(velocity).multiplyScalar(sdt);
      object.position.add(step);
      collide();
    }
    state.speed = velocity.length();
    state.heldCount = held.size;
    return state;
  }

  function collide() {
    const p = object.position;
    p.x = THREE.MathUtils.clamp(p.x, -BOUNDS.x, BOUNDS.x);
    p.z = THREE.MathUtils.clamp(p.z, -BOUNDS.z, BOUNDS.z);
    const floor = getSeabedHeight(p.x, p.z) + RADIUS;
    if (p.y < floor) { p.y = floor; if (velocity.y < 0) velocity.y = 0; state.collided = true; }
    if (p.y > BOUNDS.yMax) { p.y = BOUNDS.yMax; if (velocity.y > 0) velocity.y = 0; state.collided = true; }
    const colliders = getColliders ? getColliders() : [];
    for (const c of colliders) {
      const dx = p.x - c.x, dz = p.z - c.z;
      const d = Math.hypot(dx, dz);
      const rr = (c.r || 0) + RADIUS * 0.8;
      const top = (c.top ?? Infinity) + RADIUS * 0.5;
      if (d < rr && p.y < top) {
        if (d > 1e-5) {
          p.x = c.x + dx / d * rr;
          p.z = c.z + dz / d * rr;
        } else {
          p.x = c.x + rr;
        }
        velocity.x *= 0.35; velocity.z *= 0.35;
        state.collided = true;
      }
    }
  }

  function getState() {
    euler.setFromQuaternion(object.quaternion, 'YXZ');
    return {
      position: { x: object.position.x, y: object.position.y, z: object.position.z },
      quaternion: object.quaternion.toArray(),
      yawDeg: THREE.MathUtils.radToDeg(euler.y),
      pitchDeg: THREE.MathUtils.radToDeg(euler.z),
      rollDeg: THREE.MathUtils.radToDeg(euler.x),
      speed: state.speed,
      collided: state.collided,
      layout: state.layout,
      held: [...held]
    };
  }

  return { update, setKey, clearKeys, stop, resetPosition, resetAttitude, setLayout, getState, state };
}
