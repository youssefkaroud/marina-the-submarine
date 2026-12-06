/* Sonar radar panel. */

import * as THREE from 'three';

const RAYONS = [50, 100, 200, 400];
const SONAR_MAX_CM = 400;


const COULEURS = {
  rock:       { couleur: 'rgba(255,196,110,.95)', taille: 3.0 },
  reef:       { couleur: 'rgba(255,170,120,.9)',  taille: 3.0 },
  volcano:    { couleur: 'rgba(255,130,90,.9)',   taille: 3.0 },
  fish:       { couleur: 'rgba(140,235,255,.9)',  taille: 2.0 },
  fauna:      { couleur: 'rgba(255,150,120,.9)',  taille: 2.2 },
  sponge:     { couleur: 'rgba(170,225,240,.75)', taille: 1.8 },
  coral:      { couleur: 'rgba(255,180,200,.8)',  taille: 1.8 },
  vegetation: { couleur: 'rgba(150,225,170,.75)', taille: 1.8 },
  defaut:     { couleur: 'rgba(120,225,240,.85)', taille: 2.2 }
};

export function createRadarPanel({ scene, getState, getSonarTargets, getRangeCm, onRangeChange }) {
  const root = document.createElement('div');
  root.className = 'radar-panel';
  root.innerHTML = `
    <div class="radar-head">
      <span class="radar-title">Radar</span>
      <span class="radar-range" id="radar-range-label">range 400 cm</span>
    </div>
    <canvas id="radar-canvas" width="230" height="230"></canvas>
    <div class="radar-foot">
      <span id="radar-count">0 targets</span>
      <span id="radar-hint">top view · up = heading</span>
    </div>`;
  document.body.appendChild(root);

  const canvas = root.querySelector('#radar-canvas');
  const ctx = canvas.getContext('2d');
  const rangeLabel = root.querySelector('#radar-range-label');
  const countLabel = root.querySelector('#radar-count');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const SIDE = 230;
  canvas.width = SIDE * dpr;
  canvas.height = SIDE * dpr;
  canvas.style.width = SIDE + 'px';
  canvas.style.height = SIDE + 'px';
  ctx.scale(dpr, dpr);

  let paletteKey = '', palette = { accent: '0,200,220', second: '0,170,200', text: '160,230,240' };
  function readPalette() {
    const css = getComputedStyle(root);
    const key = css.getPropertyValue('--accent') + css.getPropertyValue('--accent2');
    if (key === paletteKey) return;
    paletteKey = key;
    const rgb = (value, fallback) => {
      const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
      return hex ? [1, 3, 5].map(i => parseInt(hex[1].slice(i, i + 2), 16)).join(',') : fallback;
    };
    palette = {
      accent: rgb(css.getPropertyValue('--accent'), '50,230,224'),
      second: rgb(css.getPropertyValue('--accent2'), '42,168,255'),
      text: rgb(css.getPropertyValue('--text'), '217,243,246')
    };
  }

  const C = SIDE / 2;
  const RMAX = C - 8;
  let porteeCm = SONAR_MAX_CM;



  const titre = root.querySelector('.radar-title');
  if (titre) titre.addEventListener('click', () => root.classList.toggle('plie'));


  if (typeof onRangeChange === 'function') onRangeChange(cm => { porteeCm = clampRange(cm); });
  if (typeof getRangeCm === 'function') porteeCm = clampRange(getRangeCm());

  function clampRange(cm) { return Number.isFinite(cm) ? Math.min(SONAR_MAX_CM, Math.max(50, cm)) : SONAR_MAX_CM; }

  const grille = (range) => {
    const bornes = RAYONS.filter(r => r < range);
    return [range / 4, range / 2, ...bornes].filter((v, i, a) => a.indexOf(v) === i);
  };

  const draw = () => {
    readPalette();
    const st = getState();

    const pos = st.position || new THREE.Vector3();

    const yawDeg = (st.yawDeg || 0);
    const cibles = (typeof getSonarTargets === 'function' ? getSonarTargets() : []) || [];
    const range = porteeCm;

    const uniteParCm = 6 / 400;

    ctx.clearRect(0, 0, SIDE, SIDE);
    ctx.save();
    ctx.translate(C, C);


    ctx.beginPath();
    ctx.arc(0, 0, RMAX, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${palette.accent},.07)`;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${palette.accent},.55)`;
    ctx.stroke();


    ctx.strokeStyle = `rgba(${palette.second},.25)`;
    ctx.fillStyle = `rgba(${palette.text},.60)`;
    ctx.font = '8px ui-monospace, monospace';
    ctx.textAlign = 'center';
    for (const r of grille(range)) {
      const rr = RMAX * r / range;
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillText(String(Math.round(r)), 0, -rr + 9);
    }


    ctx.strokeStyle = `rgba(${palette.second},.30)`;
    ctx.beginPath();
    ctx.moveTo(-RMAX, 0); ctx.lineTo(RMAX, 0);
    ctx.moveTo(0, -RMAX); ctx.lineTo(0, RMAX);
    ctx.stroke();
    ctx.strokeStyle = `rgba(${palette.accent},.90)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -RMAX);
    ctx.stroke();
    ctx.lineWidth = 1;


    ctx.save();
    ctx.rotate(-yawDeg * Math.PI / 180);
    const grad = ctx.createLinearGradient(0, 0, 0, -RMAX);
    grad.addColorStop(0, `rgba(${palette.accent},.24)`);
    grad.addColorStop(1, `rgba(${palette.accent},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, RMAX, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.restore();




    const visibles = [];
    for (const t of cibles) {
      const p = t.position || (t.object && t.object.position);
      if (!p) continue;
      const dx = p.x - pos.x, dz = p.z - pos.z;
      const dUnites = Math.hypot(dx, dz);
      const dCm = dUnites / uniteParCm;
      if (dCm > range) continue;
      visibles.push({ dx, dz, dCm, t });
      const a = Math.atan2(dx, -dz) - yawDeg * Math.PI / 180;
      const rr = RMAX * dCm / range;
      const px = Math.sin(a) * rr, py = -Math.cos(a) * rr;


      const sonar = t.userData && t.userData.sonar;
      const cat = sonar ? sonar.category : '';
      const style = COULEURS[cat] || COULEURS.defaut;
      const taille = style.taille + Math.min(1.2, 6 / Math.max(4, dCm) * 6);
      ctx.beginPath();
      ctx.arc(px, py, taille, 0, Math.PI * 2);
      ctx.fillStyle = style.couleur;
      ctx.fill();
      if (dCm < range * 0.35) {
        ctx.fillStyle = `rgba(${palette.text},.78)`;
        ctx.textAlign = 'left';


        let etiquette = (sonar && sonar.label) || '';
        if (sonar && typeof sonar.instanceLabel === 'function' && Number.isInteger(t.instanceId)) {
          etiquette = sonar.instanceLabel(t.instanceId) || etiquette;
        }
        if (etiquette) ctx.fillText(etiquette, px + taille + 2, py + 3);
      }
    }


    ctx.fillStyle = `rgba(${palette.accent},.98)`;
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(-4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    rangeLabel.textContent = `range ${Math.round(range)} cm`;
    countLabel.textContent = visibles.length === 1 ? '1 target' : `${visibles.length} targets`;
  };

  let dernier = 0;
  const boucle = (t) => {
    if (t - dernier > 90) { dernier = t; draw(); }
    requestAnimationFrame(boucle);
  };
  requestAnimationFrame(boucle);

  return {
    root,
    setRangeCm: (cm) => { porteeCm = clampRange(cm); draw(); },
    dispose: () => { root.remove(); }
  };
}
