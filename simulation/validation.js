/* Cross-check between the 3D scene and MQTT sonar data. */

const ECART_COHERENT_CM = 15;
const ECART_SUSPECT_CM  = 60;

export function createValidationPanel({ getSim, getReel, getEtat, onPlie }) {
  const root = document.createElement('div');
  root.className = 'radar-panel valid-panel';
  root.innerHTML = `
      <div class="radar-title" title="Click to collapse">
        <span>Cross-check</span>
        <span class="radar-range" id="valid-etat">—</span>
      </div>
      <div class="valid-rows">
        <div class="valid-row">
          <span class="valid-src src-sim">3D scene</span>
          <span class="valid-val" id="valid-sim">—</span>
        </div>
        <div class="valid-row">
          <span class="valid-src src-reel">Live MQTT</span>
          <span class="valid-val" id="valid-reel">—</span>
        </div>
        <div class="valid-row valid-ecart">
          <span class="valid-src">difference</span>
          <span class="valid-val" id="valid-ecart">—</span>
        </div>
      </div>
      <div class="valid-foot" id="valid-note">
        Both sources are evaluated continuously, even when only one is displayed.
      </div>`;
  document.body.appendChild(root);

  const elSim = root.querySelector('#valid-sim');
  const elReel = root.querySelector('#valid-reel');
  const elEcart = root.querySelector('#valid-ecart');
  const elEtat = root.querySelector('#valid-etat');
  const elNote = root.querySelector('#valid-note');


  const titre = root.querySelector('.radar-title');
  if (titre) titre.addEventListener('click', () => {
    root.classList.toggle('plie');
    if (typeof onPlie === 'function') onPlie(root.classList.contains('plie'));
  });

  const cm = v => (v === null || !Number.isFinite(v)) ? '—' : `${v.toFixed(1)} cm`;

  function update() {
    const sim = getSim();
    const reel = getReel();
    const etat = getEtat ? getEtat() : '';




    const vSim = (sim !== null && Number.isFinite(sim)) ? sim : null;
    const vReel = (reel !== null && Number.isFinite(reel)) ? reel : null;

    elSim.textContent = cm(vSim);
    elReel.textContent = cm(vReel);


    if (vSim === null && vReel === null) {


      elEcart.textContent = '—';
      elEtat.textContent = 'no target';
      elEtat.className = 'radar-range valid-neutre';
      elNote.textContent = 'Neither source sees a target within range.';
      return;
    }
    if (vSim === null || vReel === null) {


      const manquante = (vSim === null) ? '3D scene' : 'MQTT';
      elEcart.textContent = 'not computable';
      elEtat.textContent = '1 of 2 sources';
      elEtat.className = 'radar-range valid-neutre';
      elNote.textContent = `Missing source: ${manquante}. No difference is shown while only one source is available.`;
      return;
    }

    const ecart = Math.abs(vSim - vReel);
    elEcart.textContent = `${ecart.toFixed(1)} cm`;
    if (ecart <= ECART_COHERENT_CM) {
      elEtat.textContent = 'consistent';
      elEtat.className = 'radar-range valid-ok';
      elNote.textContent = `Both sources agree within ${ECART_COHERENT_CM} cm.`;
    } else if (ecart <= ECART_SUSPECT_CM) {
      elEtat.textContent = 'monitor';
      elEtat.className = 'radar-range valid-moyen';
      elNote.textContent = `Difference between ${ECART_COHERENT_CM} and ${ECART_SUSPECT_CM} cm: the scene and the sensor may see different targets, or one may be moving.`;
    } else {
      elEtat.textContent = 'inconsistent';
      elEtat.className = 'radar-range valid-ko';
      elNote.textContent = `Difference above ${ECART_SUSPECT_CM} cm. Possible causes: the ROV moved between measurements, a target entered or left the cone, or the sensor is drifting.`;
    }
    if (etat) elNote.textContent += ` (${etat})`;
  }




  let dernier = 0;
  const boucle = (t) => {
    if (t - dernier > 90) { dernier = t; update(); }
    requestAnimationFrame(boucle);
  };
  requestAnimationFrame(boucle);

  return { update, root, dispose: () => { root.remove(); } };
}
