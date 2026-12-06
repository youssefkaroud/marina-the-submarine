/* Main 3D simulation: scene, controls, MQTT telemetry and HUD. */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createMarineEnvironment, getSeabedHeight } from './marine.js?v=20261112f';
import { createTelemetry } from './telemetry.js?v=20261112f';
import { createModelImporter, normalizeModel, disposeTree } from './model-import.js?v=20261112f';
import { createNavigation, KEYMAPS } from './navigation.js?v=20261112f';
import { createSceneSonar } from './scene-sonar.js?v=20261112f';
import { createFaunaManager } from './fauna-import.js?v=20261112f';
import { createRadarPanel } from './radar.js?v=20261112f';
import { createMapPanel } from './map.js?v=20261112f';
import { createValidationPanel } from './validation.js?v=20261112f';
import { createHistoriquePanel } from './historique.js?v=20261112f';
import { createAlertAudio } from './alarm-audio.js?v=20261112f';
import { createPanelManager } from './panels.js?v=20261112f';
import { htmlModulesActifs } from './modules-actifs.js?v=20261112f';
import {
  creerReference, definirReference, reinitialiserReference, ecartRelatif,
  formaterRelatif, coteRelatif, tracerFlecheCap
} from './cap-relatif.js?v=20261112f';


const BROKER_URL = 'wss://broker.hivemq.com:8884/mqtt';
const TOPIC = "sousmarin_iot_equipe4/telemetrie";
const TOPIC_DIAG = "sousmarin_iot_equipe4/module1/diag";
const TOPIC_CMD  = "sousmarin_iot_equipe4/module1/cmd";


const TOPIC_ETAT = "sousmarin_iot_equipe4/module1/etat";
const TOPIC_ALARME = "sousmarin_iot_equipe4/module1/alarme";
const FICHIER_GLB = './submarine.glb';
const ROTATION_GLB_Y = Math.PI / 2;
const SEUIL_ALERTE_CM = 50;
const NEZ_X = 2.0;
const UNITES_PAR_CM = 6 / 400;
const DATA_STALE_MS = 8000;
const SONAR_HALF_ANGLE = THREE.MathUtils.degToRad(7.5);
const HISTORY_WINDOW_MS = 30000;
const HISTORY_GAP_MS = 2500;

const $ = (id) => document.getElementById(id);
function showBootError(msg) {
  const el = $('boot-error'), m = $('boot-error-msg');
  if (m) m.textContent = msg;
  if (el) el.classList.add('show');
  console.error('[ROV]', msg);
}

const settings = {
  quality: 'high',
  renderScale: 1,
  exposure: 1.12,
  ambient: 0.7,
  headlights: 1.0,
  fog: 0.016,
  frameCap: 0,
  bloom: true,
  shadows: true,
  particles: true,
  wildlife: true,
  caustics: true,
  ambientPaused: false,
  sonarWaves: true,
  echoProxy: 'none',
  sonarSource: 'scene',
  simRangeCm: 400,
  highlightTarget: true,
  keyboardLayout: 'wasd',
  followCam: true,
  moveSpeed: 1,
  diagnostics: false,
  population: null,
  autoPerf: true
};

const telemetry = createTelemetry({ staleMs: DATA_STALE_MS });
const sonarHistory = [];
let sonarTargetCm = null;
let sonarDisplayCm = 0;
let sonarValid = false;
let sonarAlert = false;
let echoPulse = 0;
let lastMqttMessage = 0;
let mqttState = 'init';

let diagState = null;


let module1EnLigne = null;


function majVoyantModule1() {
  const el = $('module1-statut'); if (!el) return;
  if (module1EnLigne === null)      { el.textContent = 'status unknown'; el.className = 'stub'; }
  else if (module1EnLigne === true) { el.textContent = 'online'; el.className = 'active'; }
  else                             { el.textContent = 'OFFLINE'; el.className = 'stale-val'; }
}
let client = null;
let marine = null;
let propellers = [];
let hudVisible = true;
let referenceDepth = null;
let depthOffset = 0;
const geoAttitude = { pitch: 0, roll: 0, yaw: 0 };
let playerControl = false;
let navigation = null;
let sceneSonar = null;
let validationPanel = null;
let historiquePanel = null;


const capReference = creerReference();

let radarPanel = null, mapPanel = null, radarRangeCb = null, panelManager = null;
const alertAudio = createAlertAudio();
let modelImporter = null;
let faunaImporter = null;
let faunaManager = null;
let currentModel = null;
let modelNoseX = NEZ_X;
let modelSternX = -1.95;
let lastLiveSource = 'scene';
let simResult = null;
let importBusy = false;
const CORE_SENSORS = [
  { id: 'sonar_cm', label: 'Sonar', unit: 'cm', valId: 'val-sonar', ageId: 'age-sonar', unitEditable: false },
  { id: 'geo', label: 'Position / attitude', unit: '°', valId: 'val-geo', ageId: 'age-geo', unitEditable: false },
  { id: 'profondeur_m', label: 'Depth', unit: 'm', valId: 'val-prof', ageId: 'age-prof', unitEditable: true },
  { id: 'pression_bar', label: 'Pressure', unit: 'bar', valId: 'val-pres', ageId: 'age-pres', unitEditable: true },
  { id: 'temp_c', label: 'Temperature', unit: '°C', valId: 'val-temp', ageId: 'age-temp', unitEditable: true }
];
let sensorMap = { core: {}, custom: [] };
const extraState = {};
let rafId = 0;
let lastFrameTime = 0;

const PERF_STEPS = [
  { bloom: false },
  { renderScale: 0.75 },
  { renderScale: 0.55, shadows: false, particles: false }
];
let perfLevel = 0, perfWindowMs = 0, perfWindowFrames = 0, perfCooldownUntil = 0, perfWarmupUntil = 0, lastPerfNow = 0;
let lastRenderTime = 0;
let fpsFrames = 0, fpsLast = performance.now(), fpsValue = 0;
let refreshAccum = 0, refreshHz = 60;
let hudLast = 0;

try {
  init();
} catch (err) {
  showBootError('JavaScript error: ' + (err && err.message ? err.message : String(err)));
  console.error(err);
}

function init() {

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: false, alpha: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = settings.exposure;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  renderer.domElement.id = 'scene-canvas';
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06222e);
  scene.fog = new THREE.FogExp2(0x06222e, settings.fog);



  const camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.3, 320);
  camera.position.set(6.8, 1.7, 7.6);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0.4, -0.5, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI - 0.04;
  controls.minPolarAngle = 0.04;
  controls.minDistance = 2.2;
  controls.maxDistance = 55;


  renderer.setSize(window.innerWidth, window.innerHeight);
  const dbSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  const composerRT = new THREE.WebGLRenderTarget(dbSize.x, dbSize.y, { type: THREE.UnsignedByteType, samples: renderer.capabilities.isWebGL2 ? 4 : 0 });
  const composer = new EffectComposer(renderer, composerRT);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(window.innerWidth, window.innerHeight);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.14, 0.45, 0.86);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  function applyQuality() {
    const caps = { low: 1, medium: 1.5, high: 2, ultra: 2.5 };
    const cap = caps[settings.quality] || 2;
    const dpr = Math.min(window.devicePixelRatio || 1, cap) * settings.renderScale;
    renderer.setPixelRatio(THREE.MathUtils.clamp(dpr, 0.5, cap * 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(window.innerWidth, window.innerHeight);
    const shadowsOn = settings.shadows && (settings.quality === 'high' || settings.quality === 'ultra');
    renderer.shadowMap.enabled = shadowsOn;
    key.castShadow = shadowsOn;
    key.shadow.mapSize.set(settings.quality === 'ultra' ? 2048 : 1024, settings.quality === 'ultra' ? 2048 : 1024);
    bloomPass.enabled = settings.bloom && (settings.quality === 'high' || settings.quality === 'ultra');
    scene.traverse(o => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => m.needsUpdate = true); } });
  }


  function applyPerfStep(step, levelNum) {
    if ('bloom' in step) { settings.bloom = step.bloom; $('set-bloom').checked = step.bloom; }
    if ('renderScale' in step) { settings.renderScale = step.renderScale; const el = $('set-render-scale'); el.value = step.renderScale; $('set-render-scale-val').textContent = step.renderScale.toFixed(2) + '×'; }
    if ('shadows' in step) { settings.shadows = step.shadows; $('set-shadows').checked = step.shadows; }
    if ('particles' in step) { settings.particles = step.particles; $('set-particles').checked = step.particles; }
    applyQuality();
    const note = $('perf-note');
    if (note) note.textContent = `Automatic performance: level ${levelNum}/${PERF_STEPS.length} applied (bloom ${settings.bloom ? 'on' : 'off'}, resolution ${settings.renderScale.toFixed(2)}×, shadows ${settings.shadows ? 'on' : 'off'}). Disable automatic performance to force a quality level.`;
  }


  const hemi = new THREE.HemisphereLight(0x4a80a0, 0x142028, settings.ambient);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xb8daf0, 2.2);
  key.position.set(9, 16, 11);
  key.shadow.camera.near = 0.5; key.shadow.camera.far = 140;
  key.shadow.camera.left = -60; key.shadow.camera.right = 60;
  key.shadow.camera.top = 60; key.shadow.camera.bottom = -60;
  key.shadow.bias = -0.0003;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x1a3040, 0.6); fill.position.set(-12, 3, -9); scene.add(fill);
  const rim = new THREE.DirectionalLight(0x3a6a80, 0.5); rim.position.set(0, 4, -14); scene.add(rim);


  const sousMarin = new THREE.Group(); scene.add(sousMarin);
  const depthGroup = new THREE.Group(); sousMarin.add(depthGroup);
  const attitudeGroup = new THREE.Group(); depthGroup.add(attitudeGroup);
  const ambientGroup = new THREE.Group(); attitudeGroup.add(ambientGroup);
  const modelSlot = new THREE.Group(); ambientGroup.add(modelSlot);
  const lightRig = new THREE.Group(); ambientGroup.add(lightRig);
  const sonarGroup = new THREE.Group(); sonarGroup.position.x = NEZ_X; ambientGroup.add(sonarGroup);


  function makeSpot(z) {
    const s = new THREE.SpotLight(0xdff4ff, 80, 35, Math.PI / 7, 0.45, 1.6);
    s.position.set(1.4, 0.25, z);
    s.target.position.set(9, -0.6, z);
    lightRig.add(s); lightRig.add(s.target);
    return s;
  }
  const spotL = makeSpot(0.55), spotR = makeSpot(-0.55);
  const pointFill = new THREE.PointLight(0x88c0d0, 6, 9, 1.8); pointFill.position.set(1.5, 0, 0); lightRig.add(pointFill);
  const strobe = new THREE.PointLight(0xffffff, 0, 7, 2); strobe.position.set(0, 0.95, 0); lightRig.add(strobe);


  function buildFallbackROV() {
    const g = new THREE.Group();
    const yellow = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.45, metalness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x22282c, roughness: 0.6, metalness: 0.4 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa4a8, roughness: 0.35, metalness: 0.7 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0a1418, roughness: 0.1, metalness: 0.85 });
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.5, 24), yellow);
    hull.rotation.z = Math.PI / 2; g.add(hull);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 14), yellow);
    nose.position.x = 1.25; nose.scale.set(1.1, 1, 1); g.add(nose);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.9, 20), yellow);
    tail.rotation.z = Math.PI / 2; tail.position.x = -1.7; g.add(tail);
    const sail = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.42), dark);
    sail.position.set(0.1, 0.72, 0); g.add(sail);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 10), glass);
    dome.position.set(1.62, 0.08, 0); g.add(dome);
    for (const z of [-0.5, 0.5]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.2, 8), steel);
      rail.rotation.z = Math.PI / 2; rail.position.set(0, -0.62, z); g.add(rail);
      const skid = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.12), dark);
      skid.position.set(0.4, -0.68, z); g.add(skid);
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.16, 12), dark);
      lamp.rotation.z = Math.PI / 2; lamp.position.set(1.45, 0.22, z * 0.9); g.add(lamp);
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshStandardMaterial({ color: 0xdff4ff, emissive: 0xdff4ff, emissiveIntensity: 1.6 }));
      lens.position.set(1.53, 0.22, z * 0.9); g.add(lens);
    }

    const duct = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.06, 10, 24), dark);
    duct.rotation.y = Math.PI / 2; duct.position.x = -1.95; g.add(duct);
    const prop = new THREE.Group(); prop.name = 'propeller_main'; prop.position.x = -1.95;
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.1), steel);
      blade.name = 'prop_blade_' + i;
      blade.position.y = 0.16; blade.rotation.x = 0.5;
      const arm = new THREE.Group(); arm.rotation.x = (i / 4) * Math.PI * 2; arm.add(blade); prop.add(arm);
    }
    g.add(prop);
    for (const z of [-0.72, 0.72]) {
      const side = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.3, 12), dark);
      side.rotation.x = Math.PI / 2; side.position.set(-0.4, 0, z); g.add(side);
    }
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }
  const fallback = buildFallbackROV();
  fallback.userData.dispose = () => disposeTree(fallback);
  modelSlot.add(fallback);
  setModelStatus('Procedural model displayed — loading submarine.glb…', 'warn');

  modelImporter = createModelImporter({ renderer });
  faunaImporter = createModelImporter({ renderer });
  faunaManager = createFaunaManager({ scene, importer: faunaImporter, getSeabedHeight, onChange: renderFaunaList });

  function setImportStatus(txt, cls) {
    const el = $('import-status');
    el.textContent = txt;
    el.className = cls || '';
  }
  function focusCameraOnModel() {
    const target = new THREE.Vector3();
    ambientGroup.getWorldPosition(target);
    controls.target.copy(target);
    camera.position.copy(target).add(new THREE.Vector3(5.4, 1.6, 6.2));
    controls.update();
  }
  function placeModel(normalized, info, sourceLabel) {
    while (modelSlot.children.length) {
      const c = modelSlot.children[0];
      modelSlot.remove(c);
      if (c.userData.dispose) c.userData.dispose();
    }
    currentModel = normalized;
    modelSlot.add(normalized.root);
    modelNoseX = normalized.state.noseX;
    modelSternX = normalized.state.sternX;
    sonarGroup.position.x = modelNoseX;
    spotL.position.x = modelNoseX - 0.55; spotR.position.x = modelNoseX - 0.55;
    spotL.target.position.x = modelNoseX + 7; spotR.target.position.x = modelNoseX + 7;
    pointFill.position.x = modelNoseX - 0.45;
    const att = marine ? marine.attachSubmarine(ambientGroup) : { propellers: [], hasProp: false };
    propellers = att.propellers;
    const sizeMB = info && info.bytes ? (info.bytes / 1048576).toFixed(2) + ' Mo' : '';
    const msg = `${sourceLabel} imported: ${info ? info.meshes : normalized.meshCount} mesh(es), ${info ? info.textures : '?'} texture(s), forward ${normalized.state.forward}. ` +
      (att.hasProp ? 'Propeller detected.' : 'Unnamed propeller (decorative rotation ignored).');
    setModelStatus(msg, 'ok');
    setImportStatus(msg + (sizeMB ? ' Size ' + sizeMB + '.' : ''), 'ok');
    $('model-forward').value = normalized.state.forward;
    focusCameraOnModel();
    if (sceneSonar) sceneSonar.invalidate();
  }
  function installGLTF(gltf, { initialYaw = 0, forward = 'auto', label = 'Model', info = null } = {}) {
    const normalized = normalizeModel(gltf.scene, { targetLength: 3.8, initialYaw, forward });
    placeModel(normalized, info, label);
  }


  modelImporter.loadDefault(FICHIER_GLB).then(gltf => {
    installGLTF(gltf, { initialYaw: ROTATION_GLB_Y, forward: '+X', label: 'submarine.glb' });
  }).catch(err => {
    if (err && err.stale) return;
    console.warn('[ROV] submarine.glb not loaded:', err);
    setModelStatus('submarine.glb not found — procedural ROV displayed. Import your GLB with the button at the top right.', 'warn');
  });

  async function handleImportFiles(files) {
    if (!files || !files.length || importBusy) return;
    importBusy = true;
    const names = Array.from(files).map(f => f.name).join(', ');
    setImportStatus('Loading: ' + names + '…', 'warn');
    try {
      const { gltf, info } = await modelImporter.importFiles(files);
      installGLTF(gltf, { initialYaw: 0, forward: $('model-forward').value || 'auto', label: info.name, info });
      setImportStatus(`✓ ${info.name} · ${(info.bytes / 1048576).toFixed(2)} MB · ${info.meshes} mesh(es) · ${info.triangles.toLocaleString('en-US')} triangles · ${info.textures} texture(s). Model replaced; textures preserved.`, 'ok');
    } catch (err) {
      if (err && err.stale) return;
      console.error('[ROV] import', err);
      setImportStatus('✗ ' + (err.message || String(err)) + ' — previous model retained.', 'err');
      setModelStatus('GLB import failed — previous model retained.', 'warn');
    } finally {
      importBusy = false;
      $('glb-file').value = '';
    }
  }
  $('glb-file').addEventListener('change', e => handleImportFiles(e.target.files));
  $('btn-import-glb').addEventListener('click', () => {
    $('advanced').classList.add('open');
    $('glb-file').scrollIntoView({ block: 'center' });
    $('glb-file').click();
  });
  $('model-forward').addEventListener('change', e => {
    if (!currentModel) return;
    currentModel.setForward(e.target.value);
    modelNoseX = currentModel.state.noseX; modelSternX = currentModel.state.sternX;
    sonarGroup.position.x = modelNoseX;
    setImportStatus('Model forward axis: ' + e.target.value, 'ok');
  });
  $('model-rot-left').addEventListener('click', () => { if (currentModel) { currentModel.rotate90(-1); modelNoseX = currentModel.state.noseX; modelSternX = currentModel.state.sternX; sonarGroup.position.x = modelNoseX; } });
  $('model-rot-right').addEventListener('click', () => { if (currentModel) { currentModel.rotate90(1); modelNoseX = currentModel.state.noseX; modelSternX = currentModel.state.sternX; sonarGroup.position.x = modelNoseX; } });

  let dragDepth = 0;
  window.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; $('drop-overlay').classList.add('show'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('dragleave', e => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('drop-overlay').classList.remove('show'); } });
  window.addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; $('drop-overlay').classList.remove('show');
    if (e.dataTransfer && e.dataTransfer.files.length) handleImportFiles(e.dataTransfer.files);
  });

  function setModelStatus(txt, cls) {
    const el = $('model-status');
    el.textContent = txt;
    el.style.color = cls === 'ok' ? '#00e090' : cls === 'warn' ? '#e0c060' : '#ff8080';
  }


  function initMarine() {
    if (marine) marine.dispose();
    marine = createMarineEnvironment({ scene, renderer, quality: settings.quality, counts: settings.population });
    marine.setOptions({ caustics: settings.caustics });
    if (!sceneSonar) {
      sceneSonar = createSceneSonar({ scene, getMarine: () => marine, getSeabedHeight, getExtraTargets: () => faunaManager ? faunaManager.getSonarTargets() : [] });




      radarPanel = createRadarPanel({
        scene,
        getState: () => navigation.getState(),
        getSonarTargets: () => {
          const marineT = marine ? marine.getSonarTargets() : [];
          const fauneT = faunaManager ? faunaManager.getSonarTargets() : [];
          return marineT.concat(fauneT);
        },
        getRangeCm: () => sonarRange(),
        onRangeChange: (cb) => { radarRangeCb = cb; }
      });
      mapPanel = createMapPanel({
        getState: () => navigation.getState(),


        getFauna: () => (faunaManager ? faunaManager.list() : []),
        getTelemetryGeo: () => telemetry.data.geo
      });




      historiquePanel = createHistoriquePanel({
        getEchantillon: () => ({
          sonar_cm: telemetry.data.sonar_cm,
          profondeur_m: telemetry.data.profondeur_m,
          temp_c: telemetry.data.temp_c
        }),
        getHorodatage: () => performance.now()
      });




      validationPanel = createValidationPanel({
        getSim: () => (simResult && simResult.hasEcho ? simResult.distanceCm : null),
        getReel: () => {
          const v = telemetry.data.sonar_cm;
          return (v !== null && Number.isFinite(v)) ? v : null;
        },
        getEtat: () => {
          const parties = [];
          if (telemetry.fieldStatus('sonar_cm') === 'stale') parties.push('stale measurement');
          if (telemetry.isDemoMode()) parties.push('manual input');
          return parties.join(', ');
        }
      });
      panelManager = createPanelManager({ panels: [
        { root: radarPanel.root, title: 'Sonar radar' },
        { root: mapPanel.root, title: 'Mission map' },
        { root: historiquePanel.root, title: 'Telemetry history' },
        { root: validationPanel.root, title: 'Cross-check' }
      ] });
      $('panel-theme').value = panelManager.state.theme;
      $('panel-density').value = panelManager.state.density;
      $('panel-columns').value = String(panelManager.state.columns);
      $('panel-font').value = panelManager.state.font;
      $('panel-decor').value = panelManager.state.decor;
    } else sceneSonar.invalidate();
    if (!navigation) {
      navigation = createNavigation({ object: sousMarin, getSeabedHeight, getColliders: () => marine ? marine.getColliders() : [], settings });
      navigation.setLayout(settings.keyboardLayout);
    }
    const att = marine.attachSubmarine(ambientGroup);
    propellers = att.propellers;
  }
  initMarine();
  applyQuality();


  const beamGeo = new THREE.CylinderGeometry(0, Math.tan(SONAR_HALF_ANGLE), 1, 32, 1, true);
  beamGeo.rotateZ(Math.PI / 2); beamGeo.translate(0.5, 0, 0);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x00e090) }, uOpacity: { value: 0.3 } },
    vertexShader: `varying float vAlong; varying vec2 vUv;
      void main(){ vAlong = position.x; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uOpacity;
      varying float vAlong; varying vec2 vUv;
      void main(){
        float bands = fract(vAlong * 3.0 - uTime * 0.9);
        float wave = smoothstep(0.0, 0.07, bands) * smoothstep(0.24, 0.07, bands);
        float fade = 1.0 - vAlong * 0.55;
        float a = uOpacity * (0.10 + wave * 0.55) * fade;
        gl_FragColor = vec4(uColor, a);
      }`
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.visible = false; sonarGroup.add(beam);

  const waveRings = [];
  const ringGeo = new THREE.TorusGeometry(1, 0.012, 6, 36); ringGeo.rotateY(Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x00e090, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, mat);
    ring.visible = false; sonarGroup.add(ring); waveRings.push(ring);
  }
  const echoMarker = new THREE.Group(); echoMarker.visible = false; sonarGroup.add(echoMarker);
  const echoRingMat = new THREE.MeshBasicMaterial({ color: 0x00e090, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide });
  const echoRing = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.16, 28), echoRingMat);
  echoRing.rotation.y = Math.PI / 2; echoMarker.add(echoRing);
  const echoDot = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), new THREE.MeshBasicMaterial({ color: 0x00e090 }));
  echoMarker.add(echoDot);


  const proxyGroup = new THREE.Group(); proxyGroup.visible = false; scene.add(proxyGroup);
  function buildProxyFish() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x3a6a78, roughness: 0.45, metalness: 0.25 });
    const belly = new THREE.MeshStandardMaterial({ color: 0x9ab8c0, roughness: 0.5, metalness: 0.15 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), mat); body.scale.set(1.7, 0.55, 0.6); g.add(body);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), belly); b.scale.set(1.5, 0.4, 0.5); b.position.set(0.1, -0.12, 0); g.add(b);
    const tailPivot = new THREE.Group(); tailPivot.position.x = -0.85;
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.6, 4), mat); tail.rotation.z = Math.PI / 2; tail.scale.set(0.3, 1, 0.12); tail.position.x = -0.3; tailPivot.add(tail); g.add(tailPivot);
    const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.4, 3), mat); dorsal.position.set(0.1, 0.35, 0); dorsal.scale.set(0.3, 1, 0.1); g.add(dorsal);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0a0a0a });
    for (const z of [-0.24, 0.24]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), eyeMat); e.position.set(0.65, 0.08, z); g.add(e); }
    g.userData.tailPivot = tailPivot; g.scale.setScalar(1.1);
    return g;
  }
  function buildProxyWhale() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x24343e, roughness: 0.65, metalness: 0.1 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.8, 18, 14), mat); body.scale.set(2.4, 0.8, 0.9); g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.6, 14, 10), mat); head.scale.set(1.3, 0.8, 0.9); head.position.x = 1.7; g.add(head);
    const tailPivot = new THREE.Group(); tailPivot.position.x = -2.0;
    const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 1.8), mat); fluke.position.x = -0.4; tailPivot.add(fluke); g.add(tailPivot);
    for (const z of [-0.8, 0.8]) { const fin = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.4), mat); fin.position.set(0.8, -0.25, z); fin.rotation.x = z > 0 ? 0.3 : -0.3; g.add(fin); }
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0a0a0a });
    for (const z of [-0.62, 0.62]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), eyeMat); e.position.set(1.9, 0.05, z); g.add(e); }
    g.userData.tailPivot = tailPivot; g.scale.setScalar(1.3);
    return g;
  }
  const proxyFish = buildProxyFish(), proxyWhale = buildProxyWhale();
  proxyGroup.add(proxyFish, proxyWhale);

  const _stern = new THREE.Vector3();
  const _subWorld = new THREE.Vector3();
  const _echoWorld = new THREE.Vector3();
  const _tmp = new THREE.Vector3();

  const _hq = new THREE.Quaternion();
  const _he = new THREE.Euler();
  const highlightBox = new THREE.Box3();
  const highlightHelper = new THREE.Box3Helper(highlightBox, 0x00c8e8);
  highlightHelper.visible = false;
  highlightHelper.material.depthTest = false;
  highlightHelper.material.transparent = true;
  highlightHelper.material.opacity = 0.65;
  scene.add(highlightHelper);
  let activeLabel = null, activeCategory = null, lastSimScanAt = 0;

  function setSonarSource(source, opts = {}) {
    if (source !== 'scene' && source !== 'mqtt') return;
    settings.sonarSource = source;
    sonarHistory.length = 0;
    sonarDisplayCm = 0;
    simResult = null;
    lastSimScanAt = 0;
    if (sceneSonar) sceneSonar.invalidate();
    for (const id of ['src-scene', 'hud-src-scene']) $(id).classList.toggle('active', source === 'scene');
    for (const id of ['src-mqtt', 'hud-src-mqtt']) $(id).classList.toggle('active', source === 'mqtt');
    $('sonar-source-note').textContent = source === 'scene'
      ? 'Active source: 3D scene. Values are SIMULATED and are never presented as ESP32 measurements.'
      : 'Active source: live MQTT telemetry or demo input. The 3D scene is not used as a measurement.';
    applyActiveSonar();
    refreshHudSensors();
    if (!opts.silent) console.info('[ROV] Source sonar :', source === 'scene' ? 'scene simulation' : 'MQTT/demo');
  }

  function setSonarVisual(valid, cm, label = null, category = null) {
    sonarValid = valid;
    sonarTargetCm = valid && cm !== null && Number.isFinite(cm) ? cm : null;
    sonarAlert = sonarTargetCm !== null && sonarTargetCm <= SEUIL_ALERTE_CM;
    activeLabel = label; activeCategory = category;
    if (sonarTargetCm !== null) { echoPulse = 1; pushHistory(sonarTargetCm); }
    updateSonarHud(sonarTargetCm);
  }
  function pushHistory(cm) {
    const now = performance.now();
    sonarHistory.push({ t: now, v: cm });
    while (sonarHistory.length && now - sonarHistory[0].t > HISTORY_WINDOW_MS) sonarHistory.shift();
  }
  function applyTelemetryToSonar() {
    if (settings.sonarSource !== 'mqtt') { refreshHudSensors(); return; }
    const v = telemetry.data.sonar_cm;
    if (v === null || !Number.isFinite(v)) setSonarVisual(false, null, null, null);
    else setSonarVisual(true, v, telemetry.isDemoMode() ? 'Manual input (demo)' : 'MQTT measurement · target unidentified', 'mqtt');
  }
  function applyActiveSonar() {
    if (settings.sonarSource === 'scene') {
      const hit = simResult && simResult.hasEcho;
      setSonarVisual(true, hit ? simResult.distanceCm : null, hit ? simResult.label : null, hit ? simResult.category : null);
    } else applyTelemetryToSonar();
  }
  function updateSimSonar(now) {
    if (!sceneSonar) return;





    const res = sceneSonar.scan(now, {
      sonarGroup, rangeCm: settings.simRangeCm, unitsPerCm: UNITES_PAR_CM,
      quality: settings.quality, intervalMs: 100
    });
    simResult = res;


    if (settings.sonarSource === 'scene' && res.scannedAt !== lastSimScanAt) {
      lastSimScanAt = res.scannedAt;
      setSonarVisual(true, res.hasEcho ? res.distanceCm : null, res.hasEcho ? res.label : null, res.hasEcho ? res.category : null);
    }
  }
  telemetry.onChange(() => { applyTelemetryToSonar(); refreshHudSensors(); });

  function updateSonarVisuals(dt, t) {
    const isScene = settings.sonarSource === 'scene';
    const hasEcho = sonarTargetCm !== null;
    const col = sonarAlert ? 0xff4040 : (hasEcho ? 0x00e090 : 0x2aa8c8);
    if (hasEcho) {
      if (sonarDisplayCm <= 0) sonarDisplayCm = sonarTargetCm;
      sonarDisplayCm += (sonarTargetCm - sonarDisplayCm) * (1 - Math.exp(-dt * 8));
    } else if (isScene) {
      sonarDisplayCm += (settings.simRangeCm - sonarDisplayCm) * (1 - Math.exp(-dt * 5));
    } else {
      sonarDisplayCm *= Math.exp(-dt * 4);
    }
    const showBeam = settings.sonarWaves && (hasEcho || isScene);
    const len = Math.max(sonarDisplayCm * UNITES_PAR_CM, 0.03);
    beam.visible = showBeam;
    beam.scale.setScalar(len);
    beamMat.uniforms.uTime.value = t;
    beamMat.uniforms.uColor.value.setHex(col);
    beamMat.uniforms.uOpacity.value = sonarAlert ? 0.4 : (hasEcho ? 0.28 : 0.14);
    for (let i = 0; i < waveRings.length; i++) {
      const ring = waveRings[i];
      ring.visible = showBeam;
      const frac = ((t * 0.45 + i / 3) % 1);
      const x = frac * len;
      ring.position.x = x;
      ring.scale.setScalar(Math.max(0.02, Math.tan(SONAR_HALF_ANGLE) * x));
      ring.material.color.setHex(col);
      ring.material.opacity = (1 - frac) * (sonarAlert ? 0.5 : 0.35);
    }
    if (hasEcho) {
      echoMarker.visible = true;
      if (isScene && simResult && simResult.point) {
        echoMarker.position.copy(simResult.point);
        sonarGroup.worldToLocal(echoMarker.position);
        _echoWorld.copy(simResult.point);
      } else {
        echoMarker.position.set(len, 0, 0);
        _echoWorld.set(len, 0, 0); sonarGroup.localToWorld(_echoWorld);
      }
      echoPulse = Math.max(0, echoPulse - dt * 1.5);
      echoRing.scale.setScalar(1 + echoPulse * 0.6);
      echoRingMat.color.setHex(col);
      echoRingMat.opacity = 0.5 + echoPulse * 0.4;
      echoDot.material.color.setHex(col);
    } else {
      echoMarker.visible = false;
      _echoWorld.set(0, 0, 0);
    }

    if (isScene && settings.highlightTarget && simResult && simResult.hasEcho && simResult.bounds) {
      highlightBox.copy(simResult.bounds);
      highlightHelper.visible = true;
      highlightHelper.material.color.setHex(col);
    } else highlightHelper.visible = false;

    const showProxy = !isScene && telemetry.isDemoMode() && settings.echoProxy !== 'none' && hasEcho;
    proxyGroup.visible = showProxy;
    if (showProxy) {
      proxyGroup.position.copy(_echoWorld);
      proxyFish.visible = settings.echoProxy === 'fish';
      proxyWhale.visible = settings.echoProxy === 'whale';
      proxyGroup.lookAt(_subWorld);
      proxyGroup.rotation.y += Math.PI;
      const active = settings.echoProxy === 'fish' ? proxyFish : proxyWhale;
      if (active.userData.tailPivot) active.userData.tailPivot.rotation.y = Math.sin(t * 3) * 0.3;
    }
  }


  function connectMqtt() {
    if (typeof window.mqtt === 'undefined') { mqttState = 'nolib'; return; }
    client = window.mqtt.connect(BROKER_URL, {
      reconnectPeriod: 3000, connectTimeout: 10000, keepalive: 30,
      clientId: 'rov_' + Math.random().toString(16).slice(2, 10)
    });
    client.on('connect', () => {
      mqttState = 'connected';
      client.subscribe([TOPIC, TOPIC_DIAG, TOPIC_ETAT, TOPIC_ALARME], (err) => {
        if (err) { mqttState = 'suberr'; console.error('[MQTT] subscribe', err); }
      });
    });
    client.on('reconnect', () => { mqttState = 'reconnect'; });
    client.on('offline', () => { mqttState = 'offline'; });
    client.on('close', () => { mqttState = 'closed'; });
    client.on('error', (e) => { mqttState = 'error'; console.error('[MQTT]', e); });
    client.on('message', (topic, message) => {


      if (topic === TOPIC_ETAT) {
        let etat;
        try { etat = JSON.parse(message.toString()); } catch { return; }
        if (etat && typeof etat.en_ligne === 'boolean') {
          module1EnLigne = etat.en_ligne;
          if (etat.en_ligne) alertAudio.resetEvents();
          majVoyantModule1();
        }
        return;
      }
      if (topic === TOPIC_ALARME) {
        let event;
        try { event = JSON.parse(message.toString()); } catch { return; }
        alertAudio.playEvent(event);
        return;
      }
      if (topic !== TOPIC) return;
      lastMqttMessage = performance.now();
      if (telemetry.isDemoMode()) return;
      let data;
      try { data = JSON.parse(message.toString()); } catch { return; }
      readCustomSensors(data, false);
      telemetry.ingest(data, false);
    });
  }
  majVoyantModule1();
  connectMqtt();





  const DIAG_ROWS = [
    ['uptime_s', 'Uptime', v => v.toFixed(0) + ' s'],
    ['rssi', 'Wi-Fi (RSSI)', v => v.toFixed(0) + ' dBm'],
    ['niveau', 'Alarm level', v => ['NOMINAL', 'ALERTE', 'CRITIQUE', 'SONAR LOST'][v] ?? String(v)],
    ['rudder_deg', 'Rudder', v => v.toFixed(1) + '°'],
    ['plongeur_deg', 'Dive plane', v => v.toFixed(1) + '°'],
    ['alert_cm', 'Alert threshold', v => v.toFixed(0) + ' cm'],
    ['clear_cm', 'Clear threshold', v => v.toFixed(0) + ' cm'],
    ['sonar_age_ms', 'Sonar measurement age', v => v > 100000000 ? 'never measured' : v.toFixed(0) + ' ms'],
    ['sonar_echecs', 'Sonar failures', v => v.toFixed(0)],
    ['sonar_fiable', 'Sonar reliable', v => (v ? 'yes' : 'no')],

    ['geo_age_ms', 'Attitude age', v => v < 0 ? 'never measured' : v.toFixed(0) + ' ms'],
    ['prof_age_ms', 'Depth age', v => v < 0 ? 'never measured' : v.toFixed(0) + ' ms'],
    ['temp_age_ms', 'Temperature age', v => v < 0 ? 'never measured' : v.toFixed(0) + ' ms'],

    ['i2c_echecs', 'Cumulative I2C failures', v => v.toFixed(0)],

    ['boucles_s', 'Loops / s', v => v === 0 ? 'measurement in progress…' : v.toFixed(0)]
  ];
  let diagRenderedAt = 0, diagSignature = '';
  function refreshDiagPanel() {
    const box = $('diag-rows'); if (!box) return;
    const now = performance.now();


    const sig = diagState ? JSON.stringify(diagState.value) : 'null';
    if (now - diagRenderedAt < 500 && sig === diagSignature) return;
    diagRenderedAt = now; diagSignature = sig;
    box.innerHTML = '';
    if (!diagState || diagState.value === null) {
      box.innerHTML = '<div class="diag-empty">Waiting for module 1…</div>';
      return;
    }
    const v = diagState.value;
    for (const [key, label, fmt] of DIAG_ROWS) {
      const val = v[key];
      const row = document.createElement('div'); row.className = 'diag-row';
      row.innerHTML = `<span>${label}</span><b>${(val !== undefined && val !== null && Number.isFinite(val)) ? fmt(val) : '—'}</b>`;
      box.appendChild(row);
    }
    const age = $('diag-age');
    if (age) age.textContent = formatAge(diagState.age) + (performance.now() - diagState.age > DATA_STALE_MS ? ' · stale' : '');
  }

  function envoyerCommande(cle, valeur) {
    if (client && mqttState === 'connected') {
      client.publish(TOPIC_CMD, JSON.stringify({ [cle]: Number(valeur) }));
    } else {
      console.warn('[ROV] MQTT not connected: command', cle, valeur, 'not sent.');
    }
    const out = $('cmd-ack'); if (out) out.textContent = `Sent ${cle} = ${valeur}`;
  }
  (function initCmdPanel() {
    const btn = $('cmd-send'); if (!btn) return;
    btn.addEventListener('click', () => {
      const cle = $('cmd-key').value, val = Number($('cmd-val').value);
      if (!Number.isFinite(val)) return;
      envoyerCommande(cle, val);
    });
    $('cmd-alert').addEventListener('click', () => envoyerCommande('alert_cm', Number($('cmd-val').value)));
    $('cmd-clear').addEventListener('click', () => envoyerCommande('clear_cm', Number($('cmd-val').value)));
  })();


  function formatAge(ms) {
    if (!ms) return '';
    const s = Math.floor((performance.now() - ms) / 1000);
    if (s < 2) return "just now";
    if (s < 60) return s + ' s';
    return Math.floor(s / 60) + ' min';
  }
  function setSensor(id, value, unit, status) {
    const el = $(id);
    if (!el) return;
    if (status === 'dormant') { el.textContent = 'UNAVAILABLE'; el.className = 'stub'; return; }
    el.textContent = value + unit;
    el.className = status === 'stale' ? 'stale-val' : 'active';
  }
  function sonarRange() { return settings.sonarSource === 'scene' ? settings.simRangeCm : 400; }
  function refreshHudSensors() {
    const d = telemetry.data, now = performance.now();
    const isScene = settings.sonarSource === 'scene';
    const sSonar = telemetry.fieldStatus('sonar_cm', now);

    $('real-sonar-monitor').textContent = 'Raw MQTT: ' + (sSonar === 'dormant' ? 'UNAVAILABLE' : d.sonar_cm.toFixed(1) + ' cm' + (sSonar === 'stale' ? ' (stale)' : ''));
    const el = $('val-sonar');
    if (isScene) {
      if (simResult && simResult.hasEcho) {
        const v = simResult.distanceCm;
        el.textContent = v.toFixed(1) + ' cm' + (v <= SEUIL_ALERTE_CM ? ' — OBSTACLE' : '') + ' · SIM';
        el.className = v <= SEUIL_ALERTE_CM ? 'alert' : 'active';
      } else { el.textContent = 'NO ECHO · SIM'; el.className = 'stub'; }
    } else if (sSonar === 'dormant') { el.textContent = 'UNAVAILABLE'; el.className = 'stub'; }
    else {
      const v = d.sonar_cm;
      el.textContent = v.toFixed(1) + ' cm' + (v <= SEUIL_ALERTE_CM ? ' — OBSTACLE' : '');
      el.className = v <= SEUIL_ALERTE_CM ? 'alert' : (sSonar === 'stale' ? 'stale-val' : 'active');
    }
    const g = d.geo;
    if (telemetry.fieldStatus('geo', now) === 'dormant') setSensor('val-geo', null, '', 'dormant');
    else {
      const txt = g.source === 'accel'
        ? `pitch ${g.pitch.toFixed(1)}° roll ${g.roll.toFixed(1)}° (accel.)`
        : `pitch ${g.pitch.toFixed(1)}° roll ${g.roll.toFixed(1)}°${g.yaw !== null ? ' yaw ' + g.yaw.toFixed(1) + '°' : ''}`

        + (g.cap_magnetique !== undefined ? ' · cap ' + g.cap_magnetique.toFixed(0) + '°' : '');
      setSensor('val-geo', txt, '', telemetry.fieldStatus('geo', now));
    }
    setSensor('val-prof', d.profondeur_m !== null ? d.profondeur_m.toFixed(2) : null, ' ' + coreMeta('profondeur_m').unit, telemetry.fieldStatus('profondeur_m', now));
    setSensor('val-pres', d.pression_bar !== null ? d.pression_bar.toFixed(3) : null, ' ' + coreMeta('pression_bar').unit, telemetry.fieldStatus('pression_bar', now));
    setSensor('val-temp', d.temp_c !== null ? d.temp_c.toFixed(1) : null, ' ' + coreMeta('temp_c').unit, telemetry.fieldStatus('temp_c', now));
    majModulesActifs();

    refreshDiagPanel();

    const ages = [['age-geo', 'geo'], ['age-prof', 'profondeur_m'], ['age-pres', 'pression_bar'], ['age-temp', 'temp_c']];
    for (const [id, key] of ages) {
      const el = $(id); if (!el) continue;
      const st = telemetry.fieldStatus(key, now);
      const age = telemetry.fieldAge[key];
      el.textContent = st === 'dormant' ? 'module dormant' : formatAge(age) + (st === 'stale' ? ' · stale' : '');
      el.className = 'age' + (st === 'stale' ? ' stale' : '');
    }
    const ageSonar = $('age-sonar');
    if (isScene) {
      ageSonar.textContent = simResult && simResult.scannedAt ? 'scene calculation ' + formatAge(simResult.scannedAt) : 'scanning scene…';
      ageSonar.className = 'age';
    } else {
      const st = sSonar, age = telemetry.fieldAge.sonar_cm;
      ageSonar.textContent = st === 'dormant' ? 'module dormant' : formatAge(age) + (st === 'stale' ? ' · stale' : '');
      ageSonar.className = 'age' + (st === 'stale' ? ' stale' : '');
    }
    const badge = $('mode-badge');
    if (telemetry.isDemoMode()) { badge.textContent = 'DEMO MODE'; badge.className = 'badge demo'; }
    else if (isScene) { badge.textContent = 'SONAR SIMULATION'; badge.className = 'badge demo'; }
    else if (telemetry.anyStale(now)) { badge.textContent = 'STALE DATA'; badge.className = 'badge stale'; }
    else { badge.textContent = 'MQTT'; badge.className = 'badge'; }
    $('btn-exit-demo').style.display = telemetry.isDemoMode() ? 'inline-block' : 'none';
    const bm = $('bench-master'); if (bm) bm.checked = telemetry.isDemoMode();
    $('target-label').textContent = 'Target: ' + (activeLabel || (isScene ? 'none in cone' : 'unidentified'));
    refreshExtraSensors();
  }

  function updateSonarHud(cm) {
    const bar = $('env-sonar-bar'), fill = bar.querySelector('span');
    const alert = $('env-alert');
    const readerVal = $('reader-distance');
    const readerState = $('reader-state');
    const led = $('reader-led');
    const range = sonarRange();
    const isScene = settings.sonarSource === 'scene';
    $('env-sonar-labels').children[2].textContent = range + ' cm';
    if (cm === null || !Number.isFinite(cm)) {
      fill.style.width = '0%'; bar.className = ''; alert.classList.remove('show');
      readerVal.textContent = '—';
      readerState.textContent = isScene ? 'NO ECHO' : 'UNAVAILABLE';
      readerState.className = 'reader-state stub';
      led.className = 'reader-led';
      $('reader-threshold').textContent = `threshold 50 cm · range 0–${range} cm` + (isScene ? ' · simulation' : '');
      return;
    }
    fill.style.width = Math.min(100, Math.max(0, cm / range * 100)) + '%';
    bar.className = cm <= SEUIL_ALERTE_CM ? 'alert' : (cm < 100 ? 'warn' : '');
    alert.classList.toggle('show', cm <= SEUIL_ALERTE_CM);
    readerVal.textContent = cm.toFixed(1);
    readerState.textContent = cm <= SEUIL_ALERTE_CM ? 'OBSTACLE' : 'ECHO';
    readerState.className = 'reader-state ' + (cm <= SEUIL_ALERTE_CM ? 'alert' : 'active');
    led.className = 'reader-led ' + (cm <= SEUIL_ALERTE_CM ? 'alert' : 'live');
    $('reader-threshold').textContent = (cm > range ? '> ' + range + ' cm (off scale) · ' : '') + `threshold 50 cm · range 0–${range} cm` + (isScene ? ' · simulation' : '');
  }

  function sizeCanvas(c) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth || 300, h = c.clientHeight || 64;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }







  function majModulesActifs() {
    const el = $('modules-actifs');
    if (el) el.innerHTML = htmlModulesActifs(telemetry.data.modules_actifs);
  }

  function drawSonarChart() {
    const c = $('env-sonar-chart'); if (!c) return;
    const { ctx, w, h } = sizeCanvas(c);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(0,130,160,0.12)'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = h / 4 * i; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    const range = sonarRange();
    const yThr = h - (50 / range) * h;
    ctx.strokeStyle = 'rgba(255,80,80,0.35)'; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(0, yThr); ctx.lineTo(w, yThr); ctx.stroke(); ctx.setLineDash([]);
    const now = performance.now();
    while (sonarHistory.length && now - sonarHistory[0].t > HISTORY_WINDOW_MS) sonarHistory.shift();
    if (sonarHistory.length > 1) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < sonarHistory.length; i++) {
        const p = sonarHistory[i];
        const x = (1 - (now - p.t) / HISTORY_WINDOW_MS) * w;
        const y = h - (Math.min(range, Math.max(0, p.v)) / range) * h;
        if (i > 0 && p.t - sonarHistory[i - 1].t > HISTORY_GAP_MS) started = false;
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#00e090'; ctx.lineWidth = 1.6; ctx.stroke();
    }
    ctx.fillStyle = 'rgba(120,170,190,0.5)'; ctx.font = '9px ui-monospace, monospace';
    ctx.fillText('-30 s', 3, h - 3); ctx.fillText('0', w - 8, h - 3);
  }
  function drawReader() {
    const c = $('sonar-reader'); if (!c) return;
    const { ctx, w, h } = sizeCanvas(c);
    ctx.clearRect(0, 0, w, h);
    const pad = 10, bw = w - pad * 2, base = h - 14;
    ctx.strokeStyle = 'rgba(0,150,180,0.25)'; ctx.beginPath(); ctx.moveTo(pad, base); ctx.lineTo(w - pad, base); ctx.stroke();

    ctx.fillStyle = 'rgba(120,170,190,0.5)'; ctx.font = '8px ui-monospace, monospace';
    const range = sonarRange();
    const tick = range > 800 ? 400 : 100;
    for (let cm = 0; cm <= range; cm += tick) {
      const x = pad + cm / range * bw;
      ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x, base + 3); ctx.stroke();
      ctx.fillText(String(cm), x - 6, h - 3);
    }
    const xThr = pad + 50 / range * bw;
    ctx.strokeStyle = 'rgba(255,80,80,0.4)'; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(xThr, 6); ctx.lineTo(xThr, base); ctx.stroke(); ctx.setLineDash([]);
    if (sonarValid && sonarTargetCm !== null) {
      const cm = Math.min(range, sonarTargetCm);
      const x = pad + cm / range * bw;
      const col = sonarAlert ? '#ff5050' : '#00e090';

      ctx.beginPath();
      ctx.moveTo(x - 14, base); ctx.quadraticCurveTo(x - 5, base, x, 10); ctx.quadraticCurveTo(x + 5, base, x + 14, base);
      ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = col; ctx.globalAlpha = 0.12; ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = col; ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(sonarTargetCm.toFixed(0) + ' cm', Math.min(w - 44, Math.max(2, x - 14)), 8);
    } else {
      ctx.fillStyle = 'rgba(120,170,190,0.4)'; ctx.font = '9px ui-monospace, monospace';
      ctx.fillText('no echo', pad, 12);
    }
  }
  function drawHorizon() {
    const c = $('horizon-canvas'); if (!c) return;
    const { ctx, w, h } = sizeCanvas(c);
    const g = telemetry.data.geo;
    let pitch, roll, label;
    if (g && telemetry.fieldStatus('geo') !== 'dormant') { pitch = g.pitch; roll = g.roll; label = 'geo sensor'; }
    else {
      ambientGroup.getWorldQuaternion(_hq);
      _he.setFromQuaternion(_hq, 'YXZ');
      pitch = THREE.MathUtils.radToDeg(_he.z);
      roll = THREE.MathUtils.radToDeg(_he.x);
      label = 'visual attitude (control + scene)';
    }
    $('horizon-label').textContent = 'Horizon artificiel · ' + label;



    const badge = $('tilt-badge');
    if (badge) {
      const mesureVive = label === 'geo sensor';
      badge.hidden = !(mesureVive && (Math.abs(pitch) > 25 || Math.abs(roll) > 25));
    }
    ctx.clearRect(0, 0, w, h);
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-roll * Math.PI / 180);
    ctx.fillStyle = '#153a52'; ctx.fillRect(-w, -h * 2 + pitch * 1.1, w * 2, h * 2);
    ctx.fillStyle = '#081820'; ctx.fillRect(-w, pitch * 1.1, w * 2, h * 2);
    ctx.strokeStyle = '#00c8e8'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(-w, pitch * 1.1); ctx.lineTo(w, pitch * 1.1); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,200,220,0.6)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(w / 2 - 16, h / 2); ctx.lineTo(w / 2 + 16, h / 2);
    ctx.moveTo(w / 2, h / 2 - 7); ctx.lineTo(w / 2, h / 2 + 7); ctx.stroke();

    dessinerCapRelatif();
  }










  function dessinerCapRelatif() {
    const bloc = $('cap-relatif'), val = $('cap-relatif-val'), note = $('cap-relatif-note');
    if (!bloc || !val || !note) return;
    const g = telemetry.data.geo;
    const cap = (g && telemetry.fieldStatus('geo') !== 'dormant') ? g.cap_magnetique : undefined;
    const rel = ecartRelatif(cap, capReference);
    if (rel === null) {




      bloc.hidden = true;
      return;
    }
    definirReference(capReference, cap);
    bloc.hidden = false;
    val.textContent = formaterRelatif(rel);
    note.textContent = `relative heading · 0 = ${capReference.valeur.toFixed(1)}° at start-up · ${coteRelatif(rel)}`;
    tracerFlecheCap(ctxCapRelatif(), rel, { cx: 28, cy: 28, r: 22 });
  }




  let ctxCap = null;
  function ctxCapRelatif() {
    if (ctxCap) return ctxCap;
    const c = $('cap-relatif-canvas');
    if (!c) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.round(56 * dpr);
    c.height = Math.round(56 * dpr);
    ctxCap = c.getContext('2d');
    ctxCap.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctxCap;
  }
  function updateMqttStatus() {
    const el = $('status-text'), led = $('env-status-led');
    let txt, color, live = false;
    const now = performance.now();
    if (mqttState === 'nolib') { txt = 'MQTT library not loaded.'; color = '#ff5050'; }
    else if (!client || !client.connected) { txt = 'MQTT disconnected: reconnecting…'; color = '#e0c060'; }
    else if (mqttState === 'suberr') { txt = 'MQTT subscription error.'; color = '#ff5050'; }
    else if (lastMqttMessage === 0) { txt = 'Broker connected — waiting for Wokwi data'; color = '#e0c060'; }
    else if (now - lastMqttMessage > 5000) { txt = 'Broker connected — no recent data'; color = '#e0c060'; }
    else { txt = 'Recent MQTT data received'; color = '#00e090'; live = true; }
    el.textContent = txt; el.style.color = color;
    led.classList.toggle('live', live);
  }




  function renderAlarmAudio(status) {
    const btn = $('alarm-audio-toggle'), note = $('alarm-audio-note');
    if (btn) { btn.textContent = status.enabled ? 'Mute MQTT alarms' : 'Enable MQTT alarm sound'; btn.setAttribute('aria-pressed', String(status.enabled)); }
    if (note) note.textContent = !status.available ? 'Web Audio is unavailable in this browser.'
      : status.enabled ? `Sound armed · ${status.decision}. Only a valid sonar target inside the alarm threshold produces a beep.`
      : 'Click to allow browser audio. Enabling sound never starts an alarm; only a new MQTT sonar-proximity event can produce a beep.';
  }
  const alarmToggle = $('alarm-audio-toggle');
  if (alarmToggle) alarmToggle.addEventListener('click', async () => {
    try { await alertAudio.enable(!alertAudio.status().enabled); renderAlarmAudio(alertAudio.status()); }
    catch (e) { console.warn('[ROV] Audio', e); const n = $('alarm-audio-note'); if (n) n.textContent = e.message; }
  });
  alertAudio.setOnChange(renderAlarmAudio);
  renderAlarmAudio(alertAudio.status());
  for (const id of ['panel-theme', 'panel-density', 'panel-columns', 'panel-font', 'panel-decor']) {
    const el = $(id);
    if (el) el.addEventListener('change', () => {
      if (!panelManager) return;
      if (id === 'panel-theme') panelManager.update({ theme: el.value });
      if (id === 'panel-density') panelManager.update({ density: el.value });
      if (id === 'panel-columns') panelManager.update({ columns: Number(el.value) });
      if (id === 'panel-font') panelManager.update({ font: el.value });
      if (id === 'panel-decor') panelManager.update({ decor: el.value });
    });
  }

  const btnCapZero = $('cap-relatif-zero');
  if (btnCapZero) btnCapZero.addEventListener('click', () => {
    const g = telemetry.data.geo;
    const cap = (g && telemetry.fieldStatus('geo') !== 'dormant') ? g.cap_magnetique : undefined;
    if (!Number.isFinite(cap)) {
      const note = $('cap-relatif-note');
      if (note) note.textContent = 'no heading measured: cannot set a reference';
      return;
    }
    reinitialiserReference(capReference);
    definirReference(capReference, cap);
    const note = $('cap-relatif-note');
    if (note) note.textContent = `relative heading · 0 = ${cap.toFixed(1)}° (reset)`;
  });

  const manualMode = $('manualMode'), sliderDist = $('sliderDist');
  function enterDemo() {
    if (!telemetry.isDemoMode()) lastLiveSource = settings.sonarSource;
    if (settings.sonarSource !== 'mqtt') setSonarSource('mqtt', { silent: true });
  }
  function exitDemo() {
    manualMode.checked = false;
    for (const k of Object.keys(extraState)) if (extraState[k].demo) delete extraState[k];
    telemetry.setDemoMode(false);
    setSonarSource(lastLiveSource || 'mqtt', { silent: true });
    applyActiveSonar(); refreshHudSensors();
  }
  sliderDist.addEventListener('input', () => {
    if (!manualMode.checked) return;
    enterDemo();
    telemetry.ingest({ sonar_cm: Number(sliderDist.value) }, true);
  });
  manualMode.addEventListener('change', () => {
    if (manualMode.checked) { enterDemo(); telemetry.ingest({ sonar_cm: Number(sliderDist.value) }, true); }
    else exitDemo();
  });
  $('btn-exit-demo').addEventListener('click', exitDemo);
  window.injectDemoData = function (obj) {
    console.info('[ROV] Manual demo input');
    if (obj && typeof obj === 'object' && 'sonar_cm' in obj) enterDemo();
    telemetry.ingest(obj, true);
    applyTelemetryToSonar(); refreshHudSensors();
  };
  function chooseSource(src) {
    if (telemetry.isDemoMode()) { manualMode.checked = false; telemetry.setDemoMode(false); }
    setSonarSource(src);

    if (radarRangeCb) radarRangeCb(sonarRange());
  }
  for (const id of ['src-scene', 'hud-src-scene']) $(id).addEventListener('click', () => chooseSource('scene'));
  for (const id of ['src-mqtt', 'hud-src-mqtt']) $(id).addEventListener('click', () => chooseSource('mqtt'));
  $('set-sim-range').addEventListener('change', e => {
    settings.simRangeCm = Math.min(400, Math.max(50, Number(e.target.value)));
    if (sceneSonar) sceneSonar.invalidate();

    if (radarRangeCb) radarRangeCb(sonarRange());
    sonarHistory.length = 0;
    applyActiveSonar();
  });




  const benchMaster = $('bench-master');
  function benchNum(id, fallback = 0) {
    const v = Number($(id).value);
    return Number.isFinite(v) ? v : fallback;
  }
  function benchInject(obj) { window.injectDemoData(obj); benchMaster.checked = telemetry.isDemoMode(); }
  $('bench-inject-sonar').addEventListener('click', () => benchInject({ sonar_cm: benchNum('bench-sonar', 120) }));
  $('bench-null-sonar').addEventListener('click', () => benchInject({ sonar_cm: null }));
  $('bench-inject-geo').addEventListener('click', () => benchInject({ geo: { pitch: benchNum('bench-pitch'), roll: benchNum('bench-roll'), yaw: benchNum('bench-yaw') } }));
  $('bench-null-geo').addEventListener('click', () => benchInject({ geo: null }));
  $('bench-inject-prof').addEventListener('click', () => benchInject({ profondeur_m: benchNum('bench-prof', 12.5) }));
  $('bench-null-prof').addEventListener('click', () => benchInject({ profondeur_m: null }));
  $('bench-inject-pres').addEventListener('click', () => benchInject({ pression_bar: benchNum('bench-pres', 2.3) }));
  $('bench-null-pres').addEventListener('click', () => benchInject({ pression_bar: null }));
  $('bench-inject-temp').addEventListener('click', () => benchInject({ temp_c: benchNum('bench-temp', 8.4) }));
  $('bench-null-temp').addEventListener('click', () => benchInject({ temp_c: null }));
  $('bench-example').addEventListener('click', () => benchInject({
    sonar_cm: benchNum('bench-sonar', 120),
    geo: { pitch: benchNum('bench-pitch'), roll: benchNum('bench-roll'), yaw: benchNum('bench-yaw') },
    profondeur_m: benchNum('bench-prof', 12.5),
    pression_bar: benchNum('bench-pres', 2.3),
    temp_c: benchNum('bench-temp', 8.4)
  }));
  $('bench-clear').addEventListener('click', () => {
    benchInject({ sonar_cm: null, geo: null, profondeur_m: null, pression_bar: null, temp_c: null });
    for (const c of sensorMap.custom) if (c.key) extraState[c.key] = { value: null, age: performance.now(), demo: true };
    refreshHudSensors();
  });
  benchMaster.addEventListener('change', () => {
    if (benchMaster.checked) { telemetry.ingest({}, true); refreshHudSensors(); }
    else exitDemo();
    benchMaster.checked = telemetry.isDemoMode();
  });

  document.querySelectorAll('[data-q]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-q]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      settings.quality = btn.dataset.q;
      initMarine(); applyQuality();
      if (sceneSonar) sceneSonar.invalidate();
      if (!settings.population && typeof ecoWriteSliders === 'function') ecoWriteSliders(ecoDefaults());
    });
  });
  function bindRange(id, key, fmt, after) {
    const el = $(id), out = $(id + '-val');
    const apply = () => {
      settings[key] = Number(el.value);
      if (out) out.textContent = fmt ? fmt(settings[key]) : String(settings[key]);
      if (after) after(settings[key]);
    };
    el.addEventListener('input', apply); apply();
  }
  bindRange('set-exposure', 'exposure', v => v.toFixed(2), v => renderer.toneMappingExposure = v);
  bindRange('set-ambient', 'ambient', v => v.toFixed(2), v => { hemi.intensity = v; key.intensity = 1.2 + v * 1.4; });
  bindRange('set-headlights', 'headlights', v => v.toFixed(2), v => { spotL.intensity = 80 * v; spotR.intensity = 80 * v; pointFill.intensity = 6 * v; });
  bindRange('set-fog', 'fog', v => v.toFixed(3), v => scene.fog.density = v);
  bindRange('set-render-scale', 'renderScale', v => v.toFixed(2) + '×', () => applyQuality());
  bindRange('set-move-speed', 'moveSpeed', v => v.toFixed(1) + '×');
  function bindCheck(id, key, after) {
    const el = $(id);
    el.addEventListener('change', () => { settings[key] = el.checked; if (after) after(el.checked); });
    el.checked = settings[key];
  }
  bindCheck('set-bloom', 'bloom', () => applyQuality());
  bindCheck('set-shadows', 'shadows', () => applyQuality());
  bindCheck('set-particles', 'particles');
  bindCheck('set-wildlife', 'wildlife');
  bindCheck('set-caustics', 'caustics', v => marine && marine.setOptions({ caustics: v }));
  bindCheck('set-ambient-pause', 'ambientPaused');
  bindCheck('set-sonar-waves', 'sonarWaves');
  bindCheck('set-highlight', 'highlightTarget');
  bindCheck('set-follow', 'followCam');
  bindCheck('set-diagnostics', 'diagnostics', v => $('fps-counter').classList.toggle('show', v));
  bindCheck('set-auto-perf', 'autoPerf');
  $('set-frame-cap').addEventListener('change', e => settings.frameCap = Number(e.target.value));
  $('set-echo-proxy').addEventListener('change', e => settings.echoProxy = e.target.value);
  $('set-keyboard').addEventListener('change', e => { settings.keyboardLayout = e.target.value; navigation.setLayout(e.target.value); });
  $('btn-reset-attitude').addEventListener('click', () => navigation.resetAttitude());
  $('btn-reset-pos').addEventListener('click', () => navigation.resetPosition());
  document.querySelectorAll('[data-hold]').forEach(btn => {
    const action = btn.dataset.hold;
    const down = e => { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); navigation.setKey(action, true); btn.classList.add('held'); playerControl = true; };
    const up = e => { navigation.setKey(action, false); btn.classList.remove('held'); };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
  });
  document.querySelectorAll('[data-brightness]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.brightness;
      const presets = {
        natural: { exposure: 1.12, ambient: 0.7, fog: 0.0105, headlights: 1.0 },
        bright: { exposure: 1.35, ambient: 0.85, fog: 0.008, headlights: 1.2 },
        deep: { exposure: 0.75, ambient: 0.28, fog: 0.0185, headlights: 1.5 }
      }[p];
      if (!presets) return;
      for (const [k, v] of Object.entries(presets)) {
        const map = { exposure: 'set-exposure', ambient: 'set-ambient', fog: 'set-fog', headlights: 'set-headlights' };
        const el = $(map[k]); el.value = v; el.dispatchEvent(new Event('input'));
      }
    });
  });
  $('btn-reset-cam').addEventListener('click', resetCamera);
  function resetCamera() {
    camera.position.set(6.8, 1.7, 7.6);
    controls.target.copy(sousMarin.position).add(new THREE.Vector3(0.4, -0.5, 0));
    controls.update();
  }
  $('btn-toggle-hud').addEventListener('click', toggleHud);
  function toggleHud() {
    hudVisible = !hudVisible;
    $('hud').style.display = hudVisible ? 'flex' : 'none';
    $('btn-toggle-hud').textContent = hudVisible ? 'Hide HUD' : 'Show HUD';
  }
  $('btn-fps').addEventListener('click', () => {
    settings.diagnostics = !settings.diagnostics;
    $('set-diagnostics').checked = settings.diagnostics;
    $('fps-counter').classList.toggle('show', settings.diagnostics);
  });
  function selectTab(name) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tab-page').forEach(pg => pg.classList.toggle('active', pg.dataset.page === name));
  }
  function openSecondary(tab) { $('advanced').classList.add('open'); if (tab) selectTab(tab); }
  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => selectTab(b.dataset.tab)));
  function toggleSecondary(tab) {
    const panel = $('advanced');
    const current = document.querySelector('.tab-page.active');
    if (panel.classList.contains('open') && current && current.dataset.page === tab) panel.classList.remove('open');
    else openSecondary(tab);
  }
  $('btn-advanced').addEventListener('click', () => toggleSecondary('settings'));
  $('btn-demo').addEventListener('click', () => toggleSecondary('demo'));
  $('btn-control').addEventListener('click', () => toggleSecondary('control'));
  $('btn-close-advanced').addEventListener('click', () => $('advanced').classList.remove('open'));
  $('btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  });

  function isTypingTarget(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }
  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e)) return;
    const k = e.key.toLowerCase();
    const action = KEYMAPS[navigation.state.layout][k];
    if (action) { e.preventDefault(); navigation.setKey(action, true); playerControl = true; }
    if (e.code === 'Space') { e.preventDefault(); navigation.stop(); playerControl = false; }
    if (k === 'h') toggleHud();
    if (k === 'r') resetCamera();
    if (k === 'p') { settings.ambientPaused = !settings.ambientPaused; $('set-ambient-pause').checked = settings.ambientPaused; }
    if (k === 'f') $('btn-fullscreen').click();
  });
  window.addEventListener('keyup', (e) => {
    const action = KEYMAPS[navigation.state.layout][e.key.toLowerCase()];
    if (action) navigation.setKey(action, false);
  });
  window.addEventListener('blur', () => { navigation.clearKeys(); playerControl = false; });


  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lastFrameTime = 0; });
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); showBootError('WebGL context lost. Reload the page.'); });


  const clock = new THREE.Clock();
  function animate() {
    rafId = requestAnimationFrame(animate);
    const now = performance.now();

    if (lastFrameTime) {
      const d = now - lastFrameTime;
      if (d > 0 && d < 200) { refreshAccum += (1000 / d - refreshAccum) * 0.05; refreshHz = refreshAccum; }
    }
    lastFrameTime = now;

    if (perfWarmupUntil === 0) perfWarmupUntil = now + 6000;
    if (lastPerfNow) { perfWindowMs += now - lastPerfNow; perfWindowFrames++; }
    lastPerfNow = now;
    if (perfWindowMs >= 2000) {
      const fps = perfWindowFrames / (perfWindowMs / 1000);
      perfWindowMs = 0; perfWindowFrames = 0;
      if (settings.autoPerf && now > perfWarmupUntil && now > perfCooldownUntil && fps < 18 && perfLevel < PERF_STEPS.length) {
        applyPerfStep(PERF_STEPS[perfLevel], perfLevel + 1);
        perfLevel++; perfCooldownUntil = now + 5000;
      }
    }
    if (settings.frameCap > 0 && now - lastRenderTime < 1000 / settings.frameCap - 0.5) return;
    const dt = Math.min(0.05, clock.getDelta());
    const t = clock.elapsedTime;
    lastRenderTime = now;


    const navState = navigation.update(dt);
    if (navState.heldCount === 0 && playerControl && navState.speed < 0.02) playerControl = false;
























    const g = telemetry.data.geo;
    const geoLive = g && telemetry.fieldStatus('geo') !== 'dormant';
    const tp = geoLive ? THREE.MathUtils.degToRad(THREE.MathUtils.clamp(g.pitch, -90, 90)) : 0;
    const tr = geoLive ? THREE.MathUtils.degToRad(THREE.MathUtils.clamp(g.roll, -90, 90)) : 0;
    const ty = geoLive && g.yaw !== null ? THREE.MathUtils.degToRad(THREE.MathUtils.clamp(g.yaw, -45, 45)) : 0;
    const k = 1 - Math.exp(-dt * 3);
    geoAttitude.pitch += (tp - geoAttitude.pitch) * k;
    geoAttitude.roll += (tr - geoAttitude.roll) * k;
    geoAttitude.yaw += (ty - geoAttitude.yaw) * k;
    attitudeGroup.rotation.set(geoAttitude.roll, geoAttitude.yaw, geoAttitude.pitch);


    const prof = telemetry.data.profondeur_m;
    if (prof !== null && telemetry.fieldStatus('profondeur_m') !== 'dormant') {
      if (referenceDepth === null) referenceDepth = prof;
      const target = THREE.MathUtils.clamp((prof - referenceDepth) * 0.35, -2.5, 2.5);
      depthOffset += (target - depthOffset) * (1 - Math.exp(-dt * 2));
    } else { referenceDepth = null; depthOffset *= Math.exp(-dt * 2); }
    depthGroup.position.y = depthOffset;
    const worldY = sousMarin.position.y + depthOffset;
    const seabedY = getSeabedHeight(sousMarin.position.x, sousMarin.position.z) + 1.2;
    if (worldY < seabedY) depthGroup.position.y += seabedY - worldY;


    if (!settings.ambientPaused && !playerControl) {
      ambientGroup.position.y = Math.sin(t * 0.5) * 0.07 + Math.sin(t * 1.05) * 0.025;
      ambientGroup.rotation.z = Math.sin(t * 0.34) * 0.022;
      ambientGroup.rotation.x = Math.sin(t * 0.29) * 0.030;
      strobe.intensity = Math.sin(t * Math.PI) > 0.93 ? 18 : 0;
    } else {
      ambientGroup.position.y = 0; ambientGroup.rotation.z = 0; ambientGroup.rotation.x = 0; strobe.intensity = 0;
    }


    ambientGroup.getWorldPosition(_subWorld);
    _stern.set(modelSternX, 0.05, 0); ambientGroup.localToWorld(_stern);

    if (marine) {
      marine.update({
        delta: dt, time: t,
        ambientPaused: settings.ambientPaused,
        particlesEnabled: settings.particles,
        wildlifeEnabled: settings.wildlife,
        subWorldPos: _subWorld,
        sternWorld: _stern,
        obstacleWorld: echoMarker.visible ? _echoWorld : null,
        propellers
      });
    }

    if (faunaManager) faunaManager.update(dt, t);

    scene.updateMatrixWorld(true);
    updateSimSonar(now);
    updateSonarVisuals(dt, t);

    if (settings.followCam) {
      _tmp.copy(_subWorld).add(new THREE.Vector3(0.5, -0.4, 0));
      _tmp.sub(controls.target).multiplyScalar(1 - Math.exp(-dt * 4));
      controls.target.add(_tmp);
      camera.position.add(_tmp);
    }
    controls.update();


    if (now - hudLast > 200) {
      hudLast = now;
      refreshHudSensors(); updateMqttStatus(); drawSonarChart(); drawReader(); drawHorizon();
      $('vsync-info').textContent = 'Browser VSync (rAF) · ~' + Math.round(refreshHz) + ' Hz' + (settings.frameCap ? ' · limit ' + settings.frameCap + ' FPS' : '');
      const ns = navigation.getState();
      $('nav-state').textContent = `x ${ns.position.x.toFixed(1)} · y ${ns.position.y.toFixed(1)} · z ${ns.position.z.toFixed(1)} · heading ${ns.yawDeg.toFixed(0)}° · pitch ${ns.pitchDeg.toFixed(0)}° · roll ${ns.rollDeg.toFixed(0)}°` + (ns.collided ? ' · contact' : '');
      const setP = (id, v) => { const e = $(id); if (e) e.textContent = v; };
      setP('pos-x', ns.position.x.toFixed(1)); setP('pos-y', ns.position.y.toFixed(1)); setP('pos-z', ns.position.z.toFixed(1));
      setP('pos-yaw', ns.yawDeg.toFixed(0) + '°'); setP('pos-pitch', ns.pitchDeg.toFixed(0) + '°'); setP('pos-roll', ns.rollDeg.toFixed(0) + '°');
      setP('pos-speed', ns.speed.toFixed(2)); setP('pos-contact', ns.collided ? 'YES' : 'no');
      setP('hud-pos-x', ns.position.x.toFixed(1)); setP('hud-pos-y', ns.position.y.toFixed(1)); setP('hud-pos-z', ns.position.z.toFixed(1));
      setP('hud-pos-yaw', ns.yawDeg.toFixed(0) + '°'); setP('hud-pos-pitch', ns.pitchDeg.toFixed(0) + '°'); setP('hud-pos-roll', ns.rollDeg.toFixed(0) + '°');
    }


    renderer.info.reset();
    if (bloomPass.enabled) composer.render();
    else renderer.render(scene, camera);


    fpsFrames++;
    if (now - fpsLast > 500) {
      fpsValue = Math.round(fpsFrames * 1000 / (now - fpsLast));
      fpsFrames = 0; fpsLast = now;
      if (settings.diagnostics) {
        const info = renderer.info;
        $('fps-counter').textContent = `${fpsValue} FPS · ${info.render.calls} draws · ${info.render.triangles} tris · ${info.memory.geometries} geo · ${info.memory.textures} tex`;
      }
    }
  }

  const ECO_KEYS = ['fish','mantas','jellies','turtles','sharks','dolphins','squid','starfish','crabs','shrimp','coral','grass','kelp','sponges','rocks','pebbles'];
  function ecoDefaults() {
    const q = marine ? marine.quality : { fish:240,mantas:6,jellies:10,turtles:3,sharks:2,dolphins:2,squid:8,starfish:24,crabs:10,shrimp:24,coral:30,grass:320,kelp:30,sponges:40,rocks:84,pebbles:130 };
    const d = {}; for (const k of ECO_KEYS) d[k] = q[k]; d.whale = q.whale !== false; return d;
  }
  function ecoReadSliders() {
    const c = {}; for (const k of ECO_KEYS) c[k] = Number($('eco-' + k).value);
    c.whale = $('eco-whale').checked; return c;
  }
  function ecoWriteSliders(c) {
    for (const k of ECO_KEYS) { const el = $('eco-' + k); el.value = c[k]; $('eco-' + k + '-val').textContent = c[k]; }
    $('eco-whale').checked = c.whale !== false;
  }
  function ecoApply() {
    settings.population = ecoReadSliders();
    initMarine(); applyQuality();
    if (sceneSonar) sceneSonar.invalidate();
    const q = marine.quality;
    $('eco-note').textContent = `Active population: ${q.fish} fish, ${q.mantas} manta rays, ${q.jellies} jellyfish, ${q.turtles} turtles, ${q.sharks} sharks, ${q.dolphins} dolphins, ${q.squid} squid, ${q.starfish} sea stars, ${q.crabs} crabs, ${q.shrimp} shrimp, whale ${q.whale ? 'yes' : 'no'}, ${q.coral} coral, ${q.grass} seagrass, ${q.kelp} kelp, ${q.sponges} sponges, ${q.rocks} rocks, ${q.pebbles} pebbles.`;
  }
  for (const k of ECO_KEYS) $('eco-' + k).addEventListener('input', e => { $('eco-' + k + '-val').textContent = e.target.value; });
  $('eco-apply').addEventListener('click', ecoApply);
  $('eco-dense').addEventListener('click', () => { ecoWriteSliders({ fish:400,mantas:10,jellies:16,turtles:5,sharks:3,dolphins:3,squid:12,starfish:36,crabs:16,shrimp:40,coral:100,grass:1200,kelp:120,sponges:100,rocks:200,pebbles:400,whale:true }); ecoApply(); });
  $('eco-reset').addEventListener('click', () => { settings.population = null; initMarine(); applyQuality(); ecoWriteSliders(ecoDefaults()); if (sceneSonar) sceneSonar.invalidate(); $('eco-note').textContent = 'Defaults for the current quality level restored.'; });
  ecoWriteSliders(ecoDefaults());


  function loadMap() {
    try { const raw = localStorage.getItem('rov_sensor_map'); if (raw) { const m = JSON.parse(raw); if (m && m.core && Array.isArray(m.custom)) return m; } } catch (e) {}
    const core = {}; for (const c of CORE_SENSORS) core[c.id] = { label: c.label, unit: c.unit };
    return { core, custom: [] };
  }
  function saveMap() { try { localStorage.setItem('rov_sensor_map', JSON.stringify(sensorMap)); } catch (e) {} }
  function coreMeta(id) { return sensorMap.core[id] || { label: (CORE_SENSORS.find(c=>c.id===id)||{}).label, unit: (CORE_SENSORS.find(c=>c.id===id)||{}).unit }; }
  function applyCoreLabels() {
    for (const c of CORE_SENSORS) {
      const valEl = $(c.valId); if (!valEl) continue;
      const cell = valEl.parentElement;
      const br = cell.querySelector('br');
      if (br && br.previousSibling) br.previousSibling.nodeValue = coreMeta(c.id).label;
    }
  }
  function renderExtraCells() {
    const grid = $('sensor-grid-extra'); grid.innerHTML = '';
    sensorMap.custom.forEach((c, i) => {
      const d = document.createElement('div'); d.className = 'sensor';
      d.innerHTML = `${escapeHtml(c.label || c.key)}<br><span id="xval-${i}" class="stub">UNAVAILABLE</span><span id="xage-${i}" class="age"></span>`;
      grid.appendChild(d);
    });
  }
  function escapeHtml(t) { return String(t).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }
  function readCustomSensors(data, fromDemo) {
    const now = performance.now();
    for (const c of sensorMap.custom) {
      if (!c.key || !(c.key in data)) continue;
      const v = data[c.key];
      if (v === null) extraState[c.key] = { value: null, age: now, demo: fromDemo };
      else if (typeof v === 'number' && Number.isFinite(v)) extraState[c.key] = { value: v, age: now, demo: fromDemo };
    }
  }
  function refreshExtraSensors() {
    const now = performance.now();
    sensorMap.custom.forEach((c, i) => {
      const el = $('xval-' + i), age = $('xage-' + i); if (!el) return;
      const st = extraState[c.key];
      if (!st || st.value === null || st.value === undefined) { el.textContent = 'UNAVAILABLE'; el.className = 'stub'; if (age) age.textContent = 'module dormant'; return; }
      const stale = now - st.age > DATA_STALE_MS;
      el.textContent = st.value.toFixed(2) + ' ' + (c.unit || '') + (st.demo ? ' · DEMO' : '');
      el.className = stale ? 'stale-val' : 'active';
      if (age) { age.textContent = formatAge(st.age) + (stale ? ' · stale' : ''); age.className = 'age' + (stale ? ' stale' : ''); }
    });
  }
  function renderMapEditor() {
    const coreBox = $('map-core'); coreBox.innerHTML = '';
    for (const c of CORE_SENSORS) {
      const m = coreMeta(c.id);
      const row = document.createElement('div'); row.className = 'map-row';
      row.innerHTML = `<span class="map-core-label">${escapeHtml(c.id)}</span><input type="text" data-core-label="${c.id}" value="${escapeHtml(m.label)}"><input type="text" class="map-unit" data-core-unit="${c.id}" value="${escapeHtml(m.unit)}" ${c.unitEditable ? '' : 'disabled title="fixed unit for this core sensor"'}>`;
      coreBox.appendChild(row);
    }
    const custBox = $('map-custom'); custBox.innerHTML = '';
    sensorMap.custom.forEach((c, i) => {
      const row = document.createElement('div'); row.className = 'map-row';
      row.innerHTML = `<input type="text" data-cust-key="${i}" placeholder="MQTT key" value="${escapeHtml(c.key)}"><input type="text" data-cust-label="${i}" placeholder="label" value="${escapeHtml(c.label)}"><input type="text" class="map-unit" data-cust-unit="${i}" placeholder="unit" value="${escapeHtml(c.unit)}"><button class="mini-btn" data-cust-del="${i}">✕</button>`;
      custBox.appendChild(row);
    });
    const benchBox = $('bench-custom'); benchBox.innerHTML = '';
    sensorMap.custom.forEach((c, i) => {
      const row = document.createElement('div'); row.className = 'bench-row';
      row.innerHTML = `<label>${escapeHtml(c.label || c.key)}</label><input type="number" step="0.1" id="xc-val-${i}" value="0"><button class="mini-btn" id="xc-inj-${i}">Inject</button><button class="mini-btn" id="xc-null-${i}">Unavailable</button>`;
      benchBox.appendChild(row);
      $('xc-inj-' + i).addEventListener('click', () => {
        const v = Number($('xc-val-' + i).value);
        telemetry.ingest({}, true);
        extraState[c.key] = { value: Number.isFinite(v) ? v : 0, age: performance.now(), demo: true };
        refreshHudSensors();
      });
      $('xc-null-' + i).addEventListener('click', () => { telemetry.ingest({}, true); extraState[c.key] = { value: null, age: performance.now(), demo: true }; refreshHudSensors(); });
    });
  }
  function collectMapEditor() {
    document.querySelectorAll('[data-core-label]').forEach(inp => { const id = inp.dataset.coreLabel; sensorMap.core[id] = sensorMap.core[id] || {}; sensorMap.core[id].label = inp.value; });
    document.querySelectorAll('[data-core-unit]').forEach(inp => { const id = inp.dataset.coreUnit; sensorMap.core[id] = sensorMap.core[id] || {}; sensorMap.core[id].unit = inp.value; });
    const next = [];
    document.querySelectorAll('[data-cust-key]').forEach(inp => {
      const i = Number(inp.dataset.custKey);
      const key = inp.value.trim();
      const label = (document.querySelector(`[data-cust-label="${i}"]`) || {}).value || key;
      const unit = (document.querySelector(`[data-cust-unit="${i}"]`) || {}).value || '';
      if (key && !CORE_SENSORS.some(cs => cs.id === key)) next.push({ key, label, unit });
    });
    sensorMap.custom = next.slice(0, 8);
  }
  $('map-add').addEventListener('click', () => { collectMapEditor(); if (sensorMap.custom.length >= 8) return; sensorMap.custom.push({ key: '', label: '', unit: '' }); renderMapEditor(); });
  $('map-save').addEventListener('click', () => { collectMapEditor(); saveMap(); applyCoreLabels(); renderExtraCells(); renderMapEditor(); refreshHudSensors(); $('map-note').textContent = 'Mapping saved: ' + sensorMap.custom.length + ' custom sensor(s).'; });
  $('map-reset').addEventListener('click', () => { const core = {}; for (const c of CORE_SENSORS) core[c.id] = { label: c.label, unit: c.unit }; sensorMap = { core, custom: [] }; saveMap(); applyCoreLabels(); renderExtraCells(); renderMapEditor(); refreshHudSensors(); });
  document.addEventListener('click', e => { const del = e.target.closest('[data-cust-del]'); if (del) { collectMapEditor(); sensorMap.custom.splice(Number(del.dataset.custDel), 1); saveMap(); renderExtraCells(); renderMapEditor(); refreshHudSensors(); } });
  sensorMap = loadMap(); applyCoreLabels(); renderExtraCells(); renderMapEditor();

  function setFaunaStatus(txt, cls) { const el = $('import-status-fauna'); el.textContent = txt; el.className = 'bench-note' + (cls ? ' ' + cls : ''); }
  function renderFaunaList() {
    const list = $('fauna-list'); const animals = faunaManager.list();
    $('fauna-count').textContent = animals.length;
    list.innerHTML = '';
    if (!animals.length) { list.innerHTML = '<div class="fauna-empty">No marine life imported yet.</div>'; return; }
    for (const a of animals) {
      const item = document.createElement('div'); item.className = 'fauna-item'; item.dataset.faunaId = a.id;
      const clipOpts = a.clipNames.length
        ? a.clipNames.map((n, i) => `<option value="${i}" ${i === a.currentClip ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')
        : '<option value="">no animation</option>';
      item.innerHTML = `
        <div class="fauna-head"><b>${escapeHtml(a.name)}</b><span class="fauna-meta">${a.info.meshes}m/${a.info.triangles}△</span><button type="button" class="mini-btn" data-fauna-remove title="Remove">✕</button></div>
        <div class="fauna-ctrl">
          <select data-fauna-clip title="Animation">${clipOpts}</select>
          <button type="button" class="mini-btn" data-fauna-play title="Play/pause">${a.paused ? '▶' : '⏸'}</button>
          <button type="button" class="mini-btn" data-fauna-yawl title="Rotate -90°">⟲</button>
          <button type="button" class="mini-btn" data-fauna-yawr title="Rotate +90°">⟳</button>
        </div>
        <div class="fauna-ctrl"><label>Size</label><input type="range" data-fauna-size min="0.5" max="6" step="0.1" value="${a.size}"><label>Speed</label><input type="range" data-fauna-speed min="0" max="3" step="0.1" value="${a.speed}"></div>`;
      list.appendChild(item);
    }
  }
  async function handleFaunaImport(files) {
    if (!files || !files.length) return;
    setFaunaStatus('Importing marine life…');
    try {
      const a = await faunaManager.importFiles(files, { size: Number($('fauna-size').value), speed: Number($('fauna-speed').value) });
      setFaunaStatus(`“${a.name}” added: ${a.info.meshes} mesh(es), ${a.info.triangles} triangles, ${a.clips.length} animation(s).`, 'ok');
    } catch (e) {
      setFaunaStatus('Marine-life import failed: ' + (e && e.message || e), 'err');
    }
    $('fauna-file').value = '';
  }
  $('fauna-file').addEventListener('change', e => handleFaunaImport(e.target.files));
  $('fauna-size').addEventListener('input', e => { $('fauna-size-val').textContent = Number(e.target.value).toFixed(1); });
  $('fauna-speed').addEventListener('input', e => { $('fauna-speed-val').textContent = Number(e.target.value).toFixed(1); });
  $('fauna-clear').addEventListener('click', () => { faunaManager.clear(); setFaunaStatus('All imported marine life has been removed.'); });
  $('fauna-list').addEventListener('click', e => {
    const item = e.target.closest('.fauna-item'); if (!item) return;
    const id = Number(item.dataset.faunaId);
    if (e.target.closest('[data-fauna-remove]')) { faunaManager.remove(id); return; }
    if (e.target.closest('[data-fauna-play]')) { const a = faunaManager.list().find(x => x.id === id); faunaManager.setPaused(id, !a.paused); renderFaunaList(); return; }
    if (e.target.closest('[data-fauna-yawl]')) { faunaManager.setYaw(id, -Math.PI / 2); return; }
    if (e.target.closest('[data-fauna-yawr]')) { faunaManager.setYaw(id, Math.PI / 2); return; }
  });
  $('fauna-list').addEventListener('change', e => {
    const item = e.target.closest('.fauna-item'); if (!item) return;
    const id = Number(item.dataset.faunaId);
    if (e.target.matches('[data-fauna-clip]')) faunaManager.setClip(id, Number(e.target.value));
  });
  $('fauna-list').addEventListener('input', e => {
    const item = e.target.closest('.fauna-item'); if (!item) return;
    const id = Number(item.dataset.faunaId);
    if (e.target.matches('[data-fauna-size]')) faunaManager.setSize(id, Number(e.target.value));
    if (e.target.matches('[data-fauna-speed]')) faunaManager.setSpeed(id, Number(e.target.value));
  });

  window.rovSimulation = {
    setSonarSource: chooseSource,
    getSonarState: () => ({ source: settings.sonarSource, hasEcho: sonarTargetCm !== null, distanceCm: sonarTargetCm, label: activeLabel, category: activeCategory, rangeCm: sonarRange(), sim: simResult ? { scannedAt: simResult.scannedAt, rays: simResult.rays, label: simResult.label } : null }),
    getNavigationState: () => navigation.getState(),
    getModelInfo: () => currentModel ? { ...currentModel.state, meshCount: currentModel.meshCount } : { procedural: true, noseX: modelNoseX },
    resetNavigation: () => { navigation.resetPosition(); navigation.resetAttitude(); },
    getRealTelemetry: () => ({ ...telemetry.data }),
    getCrossCheck: () => {
      const sim = simResult && simResult.hasEcho ? simResult.distanceCm : null;
      const reel = telemetry.data.sonar_cm;
      return {
        sim, reel,
        source: settings.sonarSource,
        ecart: (sim !== null && reel !== null && Number.isFinite(sim) && Number.isFinite(reel))
          ? Math.abs(sim - reel) : null
      };
    },
    getRenderInfo: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }),
    getEnvironmentInfo: () => marine ? { quality: marine.quality, species: Object.fromEntries(['fish','mantas','jellies','turtles','sharks','dolphins','squid','starfish','crabs','shrimp'].map(k => [k, marine.quality[k]])) } : null,
    getFaunaInfo: () => ({
      count: faunaManager.getCount(),
      sonarTargets: faunaManager.getSonarTargets().length,
      animals: faunaManager.list().map(a => ({ id: a.id, name: a.name, paused: a.paused, currentClip: a.currentClip, clips: a.clips.length, mixerTime: a.mixer.time, position: a.root.position.toArray(), size: a.size, speed: a.speed }))
    })
  };
  setSonarSource(settings.sonarSource, { silent: true });
  animate();

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId);
    if (client) client.end(true);
    if (marine) marine.dispose();
    if (modelImporter) modelImporter.dispose();
    if (faunaManager) faunaManager.clear();
    if (faunaImporter) faunaImporter.dispose();
    if (currentModel) currentModel.dispose();
    composer.dispose();
    renderer.dispose();
  });

  $('loading').classList.add('hidden');
  window.__ROV_READY = true;
  refreshHudSensors(); updateSonarHud(null);
  console.info('%c[ROV] Ready. Demo console: injectDemoData({ sonar_cm: 30 })', 'color:#00c8e8');
}
