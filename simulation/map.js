/* Local map panel for the Gulf of Tunis mission area. */

const REPERE = { lat: 36.83, lon: 10.30 };

export function createMapPanel({ getState, getFauna, getTelemetryGeo }) {
  const root = document.createElement('div');
  root.className = 'map-panel';
  root.innerHTML = `
    <div class="map-head">
      <span class="map-title">Map</span>
      <span class="map-src" id="map-src">mission reference</span>
    </div>
    <canvas id="map-canvas" width="230" height="150"></canvas>
    <div class="map-foot">
      <span id="map-coord">—</span>
      <span id="map-fauna">wildlife: 0</span>
    </div>
    <div class="map-note">Locally drawn background · no network tiles</div>`;
  document.body.appendChild(root);

  const canvas = root.querySelector('#map-canvas');
  const ctx = canvas.getContext('2d');
  const srcLabel = root.querySelector('#map-src');
  const coordLabel = root.querySelector('#map-coord');
  const faunaLabel = root.querySelector('#map-fauna');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = 230, H = 150;
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.scale(dpr, dpr);


  let paletteKey = '', palette = { accent: '50,230,224', second: '42,168,255' };
  function readPalette() {
    const css = getComputedStyle(root), key = css.getPropertyValue('--accent') + css.getPropertyValue('--accent2');
    if (key === paletteKey) return;
    paletteKey = key;
    const rgb = (value, fallback) => {
      const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
      return hex ? [1, 3, 5].map(i => parseInt(hex[1].slice(i, i + 2), 16)).join(',') : fallback;
    };
    palette = { accent: rgb(css.getPropertyValue('--accent'), '50,230,224'), second: rgb(css.getPropertyValue('--accent2'), '42,168,255') };
  }

  const SPAN = { lat: 0.06, lon: 0.06 };


  const titre = root.querySelector('.map-title');
  if (titre) titre.addEventListener('click', () => root.classList.toggle('plie'));
  const proj = (lat, lon) => {
    return {
      x: W / 2 + (lon - REPERE.lon) / SPAN.lon * (W / 2),
      y: H / 2 - (lat - REPERE.lat) / SPAN.lat * (H / 2)
    };
  };

  const draw = () => {
    readPalette();
    ctx.clearRect(0, 0, W, H);


    const fond = ctx.createLinearGradient(0, 0, 0, H);
    fond.addColorStop(0, `rgba(${palette.second},.10)`);
    fond.addColorStop(1, `rgba(${palette.accent},.12)`);
    ctx.fillStyle = fond;
    ctx.fillRect(0, 0, W, H);


    ctx.strokeStyle = `rgba(${palette.second},.20)`;
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = W * i / 4, y = H * i / 4;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }


    ctx.beginPath();
    ctx.moveTo(0, H * 0.10);
    ctx.bezierCurveTo(W * 0.22, H * 0.02, W * 0.40, H * 0.13, W * 0.58, H * 0.07);
    ctx.bezierCurveTo(W * 0.76, H * 0.02, W * 0.90, H * 0.11, W, H * 0.06);
    ctx.lineTo(W, 0); ctx.lineTo(0, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(70,60,40,.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(230,205,150,.30)';
    ctx.stroke();


    const geo = typeof getTelemetryGeo === 'function' ? getTelemetryGeo() : null;
    let p, mesure = false;
    if (geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) {
      p = proj(geo.lat, geo.lon);
      mesure = true;
    } else {
      const st = getState();

      const pos = st.position || { x: 0, z: 0 };
      const uParCm = 6 / 400;
      p = proj(
        REPERE.lat + pos.z * uParCm / 111320 * 1,
        REPERE.lon + pos.x * uParCm / (111320 * Math.cos(REPERE.lat * Math.PI / 180))
      );
    }
    srcLabel.textContent = mesure ? 'GPS position (MQTT)' : 'mission reference';
    srcLabel.className = 'map-src' + (mesure ? ' mesure' : '');




    let nbFaune = 0;
    const faune = typeof getFauna === 'function' ? (getFauna() || []) : [];
    const uParCm = 6 / 400;
    ctx.fillStyle = 'rgba(255,150,115,.8)';
    for (const a of faune) {
      if (!a) continue;
      const p = a.root && a.root.position ? a.root.position : a;
      const ux = p.x, uz = p.z;
      if (!Number.isFinite(ux) || !Number.isFinite(uz)) continue;
      nbFaune++;
      const lat = REPERE.lat + uz * uParCm / 111320;
      const lon = REPERE.lon + ux * uParCm / (111320 * Math.cos(REPERE.lat * Math.PI / 180));
      const q = proj(lat, lon);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }


    ctx.save();
    ctx.shadowColor = `rgba(${palette.accent},.9)`;
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${palette.accent},${mesure ? 1 : .65})`;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = `rgba(${palette.accent},.35)`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
    ctx.stroke();


    ctx.save();
    ctx.translate(W - 22, H - 20);
    ctx.strokeStyle = 'rgba(160,220,230,.5)';
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(200,235,240,.7)';
    ctx.font = '7px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, -12);
    ctx.beginPath();
    ctx.moveTo(0, -8); ctx.lineTo(2.5, 2); ctx.lineTo(-2.5, 2);
    ctx.closePath();
    ctx.fillStyle = `rgba(${palette.accent},.8)`;
    ctx.fill();
    ctx.restore();

    coordLabel.textContent = mesure
      ? `${geo.lat.toFixed(5)}°, ${geo.lon.toFixed(5)}°`
      : `${REPERE.lat.toFixed(3)}°, ${REPERE.lon.toFixed(3)}°`;
    faunaLabel.textContent = `wildlife: ${nbFaune}`;
  };

  let dernier = 0;
  const boucle = (t) => {
    if (t - dernier > 500) { dernier = t; draw(); }
    requestAnimationFrame(boucle);
  };
  requestAnimationFrame(boucle);

  return { root, draw, dispose: () => { root.remove(); } };
}
