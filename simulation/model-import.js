/* Optional local GLB model loading. */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const DECoders = './vendor/three/examples/jsm/libs/';
const X_AXIS = new THREE.Vector3(1, 0, 0);
const AXIS = {
  '+X': new THREE.Vector3(1, 0, 0), '-X': new THREE.Vector3(-1, 0, 0),
  '+Y': new THREE.Vector3(0, 1, 0), '-Y': new THREE.Vector3(0, -1, 0),
  '+Z': new THREE.Vector3(0, 0, 1), '-Z': new THREE.Vector3(0, 0, -1)
};

function normPath(p) {
  return decodeURIComponent(String(p).split('?')[0].split('#')[0])
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/');
}
function baseName(p) { const s = normPath(p); return s.slice(s.lastIndexOf('/') + 1); }
function resolvePath(baseDir, uri) {
  const u = normPath(uri);
  if (u.startsWith('/')) return u.replace(/^\//, '');
  const parts = (baseDir ? baseDir + '/' : '') + u;
  const out = [];
  for (const seg of parts.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return out.join('/');
}

export function createModelImporter({ renderer }) {
  const draco = new DRACOLoader();
  draco.setDecoderPath(DECoders + 'draco/gltf/');
  const ktx2 = new KTX2Loader();
  ktx2.setTranscoderPath(DECoders + 'basis/');
  ktx2.detectSupport(renderer);
  let sequence = 0;

  function makeLoader(manager) {
    const loader = new GLTFLoader(manager);
    loader.setDRACOLoader(draco);
    loader.setKTX2Loader(ktx2);
    loader.setMeshoptDecoder(MeshoptDecoder);
    return loader;
  }

  function collectExternalUris(json) {
    const uris = [];
    for (const kind of ['buffers', 'images']) {
      for (const item of json[kind] || []) {
        if (item.uri && !/^data:/i.test(item.uri)) uris.push(item.uri);
      }
    }
    return uris;
  }

  function parseGLBJson(buffer) {
    if (buffer.byteLength < 20) throw new Error('GLB file is too short or incomplete.');
    const view = new DataView(buffer);
    if (view.getUint32(0, true) !== 0x46546C67) throw new Error('This file is not a binary GLB (the glTF header is missing).');
    if (view.getUint32(4, true) !== 2) throw new Error('Unsupported GLB version (glTF 2.0 expected).');
    const total = view.getUint32(8, true);
    if (total > buffer.byteLength) throw new Error('Truncated GLB: the declared size exceeds the received file size.');
    let offset = 12, json = null;
    while (offset + 8 <= total) {
      const len = view.getUint32(offset, true);
      const type = view.getUint32(offset + 4, true);
      if (offset + 8 + len > total) throw new Error('Truncated GLB (incomplete chunk).');
      if (type === 0x4E4F534A) {
        json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset + 8, len)));
        break;
      }
      offset += 8 + len;
    }
    if (!json) throw new Error('GLB without JSON chunk.');
    return json;
  }




  async function importFiles(fileList) {
    const my = ++sequence;
    const files = Array.from(fileList || []);
    const primary = files.find(f => /\.glb$/i.test(f.name)) || files.find(f => /\.gltf$/i.test(f.name));
    if (!primary) throw new Error('Select a .glb or .gltf file (textures and .bin files can be added with it).');
    if (primary.size === 0) throw new Error('The file is empty (0 bytes).');

    const isGLB = /\.glb$/i.test(primary.name);
    const primaryPath = normPath(primary.webkitRelativePath || primary.name);
    const baseDir = primaryPath.includes('/') ? primaryPath.slice(0, primaryPath.lastIndexOf('/')) : '';
    const byPath = new Map(), byName = new Map();
    for (const f of files) {
      const p = normPath(f.webkitRelativePath || f.name);
      byPath.set(p, f);
      if (!byName.has(baseName(p))) byName.set(baseName(p), f);
    }

    const buffer = await primary.arrayBuffer();
    if (my !== sequence) throw Object.assign(new Error('Import cancelled'), { stale: true });
    let json;
    if (isGLB) json = parseGLBJson(buffer);
    else {
      try { json = JSON.parse(new TextDecoder().decode(buffer)); }
      catch { throw new Error('Unreadable glTF: invalid JSON.'); }
    }

    const missing = [];
    for (const uri of collectExternalUris(json)) {
      const p = resolvePath(baseDir, uri);
      if (!byPath.has(p) && !byName.has(baseName(p))) missing.push(baseName(p));
    }
    if (missing.length) {
      throw new Error('Missing external resources: ' + [...new Set(missing)].join(', ') + '. Select the .gltf together with its .bin/textures, or export a standalone GLB with embedded textures.');
    }

    const objectUrls = new Map();
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (/^(data:|blob:)/i.test(url)) return url;
      const p = resolvePath(baseDir, url);
      const f = byPath.get(p) || byName.get(baseName(p));
      if (!f) return url;
      if (!objectUrls.has(f)) objectUrls.set(f, URL.createObjectURL(f));
      return objectUrls.get(f);
    });

    const loader = makeLoader(manager);
    let gltf;
    try {
      gltf = await new Promise((resolve, reject) => {
        try { loader.parse(isGLB ? buffer : new TextDecoder().decode(buffer), '', resolve, reject); }
        catch (e) { reject(e); }
      });
    } catch (e) {
      throw new Error(friendlyError(e));
    } finally {
      for (const u of objectUrls.values()) URL.revokeObjectURL(u);
    }
    if (my !== sequence) {
      disposeTree(gltf.scene);
      throw Object.assign(new Error('Import cancelled'), { stale: true });
    }
    let meshes = 0, triangles = 0;
    const textures = new Set(), materials = new Set();
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry;
      if (g) triangles += (g.index ? g.index.count : (g.attributes.position?.count || 0)) / 3;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (!m) continue;
        materials.add(m);
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap']) {
          if (m[key]) textures.add(m[key]);
        }
      }
    });
    if (!meshes) { disposeTree(gltf.scene); throw new Error('The file contains no visible 3D mesh.'); }
    return {
      gltf,
      info: { name: primary.name, bytes: primary.size, meshes, triangles: Math.round(triangles), textures: textures.size, materials: materials.size }
    };
  }

  async function loadDefault(url) {
    const my = ++sequence;
    const loader = makeLoader(new THREE.LoadingManager());
    const gltf = await loader.loadAsync(url);
    if (my !== sequence) { disposeTree(gltf.scene); throw Object.assign(new Error('Import cancelled'), { stale: true }); }
    return gltf;
  }

  function dispose() { draco.dispose(); ktx2.dispose(); }
  return { importFiles, loadDefault, dispose };
}

function friendlyError(e) {
  const msg = String(e && e.message || e);
  if (/DRACO/i.test(msg)) return 'DRACO decoding failed: ' + msg;
  if (/KTX2|basis/i.test(msg)) return 'KTX2 texture decoding failed: ' + msg;
  if (/JSON|Unexpected token/i.test(msg)) return 'Invalid 3D file (unreadable JSON).';
  return '3D import failed: ' + msg;
}


export function normalizeModel(gltfScene, { targetLength = 3.8, initialYaw = 0, forward = 'auto' } = {}) {
  const outer = new THREE.Group(); outer.name = 'modelRoot';
  const spin = new THREE.Group(); spin.name = 'modelSpin';
  const axis = new THREE.Group(); axis.name = 'modelAxis';
  outer.add(spin); spin.add(axis); axis.add(gltfScene);
  gltfScene.rotation.y = initialYaw;
  outer.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(axis);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(maxDim) || maxDim <= 1e-6) {
    disposeTree(outer);
    throw new Error('The model is empty or has invalid dimensions.');
  }
  const center = box.getCenter(new THREE.Vector3());
  gltfScene.position.sub(center);
  outer.scale.setScalar(targetLength / maxDim);

  let chosen = forward;
  if (forward === 'auto') {
    chosen = size.x >= size.y && size.x >= size.z ? '+X' : (size.y >= size.z ? '+Y' : '+Z');
  }
  const state = { forward: chosen, noseX: targetLength / 2, sternX: -targetLength / 2, length: targetLength };

  function applyAxis(label) {
    const v = AXIS[label] || AXIS['+X'];
    axis.quaternion.setFromUnitVectors(v, X_AXIS);
    state.forward = label;
    updateBounds();
  }
  function updateBounds() {
    outer.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(outer);
    state.noseX = THREE.MathUtils.clamp(b.max.x + 0.06, 0.4, 3.5);
    state.sternX = THREE.MathUtils.clamp(b.min.x - 0.06, -3.5, -0.4);
    state.length = state.noseX - state.sternX;
  }
  applyAxis(chosen);

  let meshCount = 0;
  outer.traverse(o => {
    if (!o.isMesh) return;
    meshCount++;
    o.castShadow = true; o.receiveShadow = true; o.frustumCulled = true;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (m && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) {
        m.envMapIntensity = 0.85;
        m.needsUpdate = true;
      }
    }
  });

  outer.userData.modelState = state;
  outer.userData.dispose = () => disposeTree(outer);
  return {
    root: outer,
    state,
    meshCount,
    setForward: applyAxis,
    rotate90(dir) { spin.rotation.y += dir * Math.PI / 2; updateBounds(); },
    dispose() { disposeTree(outer); }
  };
}

export function disposeTree(root) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse(o => {
    if (o.geometry) geometries.add(o.geometry);
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) {
      if (!m) continue;
      materials.add(m);
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'lightMap']) {
        if (m[key]) textures.add(m[key]);
      }
    }
  });
  geometries.forEach(g => g.dispose());
  textures.forEach(t => t.dispose());
  materials.forEach(m => m.dispose());
}
