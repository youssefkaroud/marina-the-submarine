/* Thirty-second rolling history and CSV export. */

export const FENETRE_MS = 30000;
export const ECART_MAX_MS = 2500;
export const CSV_SEPARATEUR = ';';
export const CSV_FIN_LIGNE = '\r\n';


export const DECIMALES = {
  sonar_cm: 1,
  profondeur_m: 2,
  temp_c: 1
};


export const SERIES = [
  { cle: 'sonar_cm',     label: 'Sonar',       unite: 'cm', couleur: '#00e090', plancher: 400,  min: 0 },
  { cle: 'profondeur_m', label: 'Depth',  unite: 'm',  couleur: '#00c8e8', plancher: 5,    min: 0 },
  { cle: 'temp_c',       label: 'Temperature', unite: '°C', couleur: '#ffb060', plancher: 40,   min: -10 }
];

export const CSV_ENTETE = ['horodatage_ms', ...SERIES.map(s => s.cle)];


export function creerHistorique() {
  return { echantillons: [], plafonds: {} };
}


export function ajouterEchantillon(h, valeurs, maintenant) {
  if (!h || !Number.isFinite(maintenant)) return h;
  const propre = {};
  for (const s of SERIES) {
    const v = valeurs ? valeurs[s.cle] : undefined;
    propre[s.cle] = (typeof v === 'number' && Number.isFinite(v)) ? v : null;
  }
  h.echantillons.push({ t: maintenant, valeurs: propre });


  for (const s of SERIES) {
    const v = propre[s.cle];
    if (v !== null) {
      const courant = h.plafonds[s.cle] || s.plancher;
      h.plafonds[s.cle] = Math.max(courant, Math.abs(v) * 1.15);
    }
  }



  while (h.echantillons.length && maintenant - h.echantillons[0].t > FENETRE_MS) {
    h.echantillons.shift();
  }
  return h;
}


export function echelle(h, cle) {
  const s = SERIES.find(x => x.cle === cle);
  if (!s) return 1;
  return (h && h.plafonds[cle]) || s.plancher;
}


export function nombrePoints(h, cle) {
  if (!h) return 0;


  return h.echantillons.reduce((n, e) => n + (Number.isFinite(e.valeurs[cle]) ? 1 : 0), 0);
}


function champ(h, e, cle) {
  const v = e.valeurs[cle];
  if (v === null || !Number.isFinite(v)) return '';
  return v.toFixed(DECIMALES[cle] ?? 3);
}


export function versCsv(h) {
  if (!h || !h.echantillons.length) return CSV_ENTETE.join(CSV_SEPARATEUR) + CSV_FIN_LIGNE;
  const lignes = [CSV_ENTETE.join(CSV_SEPARATEUR)];
  for (const e of h.echantillons) {
    lignes.push([Math.round(e.t), ...SERIES.map(s => champ(h, e, s.cle))].join(CSV_SEPARATEUR));
  }
  return lignes.join(CSV_FIN_LIGNE) + CSV_FIN_LIGNE;
}


export function nomFichier(date = new Date()) {
  const p = n => String(n).padStart(2, '0');
  const d = (date instanceof Date && !Number.isNaN(date.getTime())) ? date : new Date(0);
  return `historique-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
         `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.csv`;
}


export function telechargerCsv(h, date = new Date()) {
  const contenu = versCsv(h);
  const nom = nomFichier(date);
  if (typeof document === 'undefined' || !document.body) return { nom, contenu };
  const blob = new Blob([contenu], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { nom, contenu };
}


export function tracerHistorique(ctx, h, { w = 300, hgt = 96 } = {}) {
  if (!ctx || !h || h.echantillons.length < 2) return 0;
  const echs = h.echantillons;
  const now = echs[echs.length - 1].t;
  const t0 = echs[0].t;
  const duree = Math.max(1, now - t0);
  const x = t => ((t - t0) / duree) * w;

  ctx.clearRect(0, 0, w, hgt);
  ctx.strokeStyle = 'rgba(0,130,160,0.12)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = hgt / 4 * i;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  let traces = 0;
  for (const s of SERIES) {
    const max = echelle(h, s.cle);
    const plage = max - s.min;
    if (!(plage > 0)) continue;
    const y = v => hgt - ((v - s.min) / plage) * hgt;
    ctx.strokeStyle = s.couleur;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let dessine = false;
    for (let i = 0; i < echs.length; i++) {
      const e = echs[i];
      const v = e.valeurs[s.cle];
      if (v === null) { dessine = false; continue; }
      if (i > 0 && e.t - echs[i - 1].t > ECART_MAX_MS) dessine = false;
      if (!dessine) { ctx.moveTo(x(e.t), y(v)); dessine = true; }
      else ctx.lineTo(x(e.t), y(v));
    }



    if (dessine) { ctx.stroke(); traces++; }
  }
  return traces;
}


export function createHistoriquePanel({ getEchantillon, getHorodatage, onEtat, onExport } = {}) {
  const h = creerHistorique();
  const root = document.createElement('div');
  root.className = 'radar-panel hist-panel';
  root.innerHTML = `
      <div class="radar-title" title="Click to collapse">
        <span>30 s history</span>
        <span class="radar-range" id="hist-etat">—</span>
      </div>
      <canvas id="hist-canvas" width="260" height="96"></canvas>
      <div class="hist-legend" id="hist-legend"></div>
      <div class="hist-foot">
        <button type="button" id="hist-export">Export CSV</button>
        <span id="hist-note">30-second rolling window.</span>
      </div>`;
  document.body.appendChild(root);

  const canvas = root.querySelector('#hist-canvas');
  const ctx = canvas.getContext('2d');
  const elEtat = root.querySelector('#hist-etat');
  const elLegend = root.querySelector('#hist-legend');
  const elNote = root.querySelector('#hist-note');
  const btn = root.querySelector('#hist-export');
  const titre = root.querySelector('.radar-title');

  if (titre) titre.addEventListener('click', () => root.classList.toggle('plie'));

  const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
  const L = 260, H = 96;
  canvas.width = L * dpr;
  canvas.height = H * dpr;
  canvas.style.width = L + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  function update() {
    const maintenant = (typeof getHorodatage === 'function') ? getHorodatage() : Date.now();
    const ech = (typeof getEchantillon === 'function') ? getEchantillon() : null;
    if (ech) ajouterEchantillon(h, ech, maintenant);

    const traces = tracerHistorique(ctx, h, { w: L, hgt: H });
    const points = SERIES.reduce((n, s) => n + nombrePoints(h, s.cle), 0);
    elEtat.textContent = points === 0 ? 'no measurements' : `${points} points`;


    const echelles = SERIES.map(s =>
      `${s.label} ${echelle(h, s.cle).toFixed(s.cle === 'profondeur_m' ? 1 : 0)} ${s.unite}`);
    elLegend.innerHTML = SERIES.map((s, i) =>
      `<span class="hist-cle"><i style="background:${s.couleur}"></i>${s.label}` +
      ` <b id="hist-echelle-${s.cle}">${echelles[i]}</b></span>`).join('');

    const dort = SERIES.every(s => nombrePoints(h, s.cle) === 0);
    elNote.textContent = dort
      ? 'No measurements in this window: module dormant or data absent.'
      : (traces < SERIES.length
          ? 'Gaps indicate missing measurements (dormant module); values are never replaced by zero.'
          : '30-second rolling window; gaps mark missing measurements.');
    if (typeof onEtat === 'function') onEtat({ points, traces, dort });
  }




  const exporterMaintenant = () => {
    const r = telechargerCsv(h);
    elNote.textContent = `Exported ${r.nom} — ${h.echantillons.length} row(s), separator ";".`;
    if (typeof onExport === 'function') onExport(r);
    return r;
  };
  if (btn) btn.addEventListener('click', exporterMaintenant);



  let dernier = 0;
  const boucle = (t) => {
    if (t - dernier > 500) { dernier = t; update(); }
    requestAnimationFrame(boucle);
  };
  requestAnimationFrame(boucle);

  return {
    root, historique: h, update,
    onClickExport: exporterMaintenant,
    exporter: () => telechargerCsv(h),
    vider: () => { h.echantillons.length = 0; h.plafonds = {}; update(); },
    dispose: () => { root.remove(); }
  };
}
