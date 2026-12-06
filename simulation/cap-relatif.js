/* Relative heading rose referenced to the first valid heading. */

export function normaliser360(deg) {
  let v = Number(deg);
  if (!Number.isFinite(v)) return null;
  v %= 360;
  if (v < 0) v += 360;
  return v === 360 ? 0 : v;
}


export function normaliser180(deg) {
  let v = Number(deg);
  if (!Number.isFinite(v)) return null;
  v = ((v + 180) % 360 + 360) % 360 - 180;
  return v === -180 ? 180 : v;
}


export function creerReference() {
  return { valeur: null, connu: false };
}


export function definirReference(ref, cap) {
  if (!ref || !Number.isFinite(cap)) return ref;
  if (ref.connu) return ref;
  ref.valeur = normaliser360(cap);
  ref.connu = true;
  return ref;
}


export function reinitialiserReference(ref) {
  if (!ref) return ref;
  ref.valeur = null;
  ref.connu = false;
  return ref;
}


export function ecartRelatif(capActuel, ref) {
  if (!ref || !ref.connu || !Number.isFinite(capActuel)) return null;
  return normaliser180(normaliser360(capActuel) - ref.valeur);
}


export function formaterRelatif(rel) {
  if (rel === null || !Number.isFinite(rel)) return '';
  const arrondi = Math.round(rel);
  if (arrondi === 0) return '0°';
  return `${arrondi > 0 ? '+' : ''}${arrondi}°`;
}


export function coteRelatif(rel) {
  if (rel === null || !Number.isFinite(rel)) return '';
  const a = Math.abs(rel);
  if (a <= 15) return 'aligned';
  if (a < 90) return rel > 0 ? 'right' : 'left';
  if (a === 90) return 'at 90°';
  if (a < 165) return rel > 0 ? 'rear right' : 'rear left';
  return 'rear';
}


export function tracerFlecheCap(ctx, rel, { cx = 0, cy = 0, r = 22 } = {}) {
  if (!ctx || rel === null || !Number.isFinite(rel)) return false;
  const rad = rel * Math.PI / 180;


  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(1,20,30,.75)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0,190,215,.5)';
  ctx.stroke();


  ctx.strokeStyle = 'rgba(0,170,200,.35)';
  ctx.beginPath();
  for (const a of [-180, -90, 0, 90, 180]) {
    const t = a * Math.PI / 180;
    const l = (a === 0) ? r - 2 : r * 0.72;
    ctx.moveTo(cx + Math.sin(t) * l, cy - Math.cos(t) * l);
    ctx.lineTo(cx + Math.sin(t) * r, cy - Math.cos(t) * r);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(0,255,225,.9)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r + 2);
  ctx.lineTo(cx, cy - r * 0.55);
  ctx.stroke();


  const tx = cx + Math.sin(rad) * (r - 5);
  const ty = cy - Math.cos(rad) * (r - 5);
  ctx.strokeStyle = '#00ffd0';
  ctx.fillStyle = 'rgba(0,255,208,.9)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(tx, ty);
  ctx.stroke();

  const h = 5.5;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx - Math.sin(rad - 0.45) * h, ty + Math.cos(rad - 0.45) * h);
  ctx.lineTo(tx - Math.sin(rad + 0.45) * h, ty + Math.cos(rad + 0.45) * h);
  ctx.closePath();
  ctx.fill();


  ctx.beginPath();
  ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,255,208,.95)';
  ctx.fill();
  ctx.restore();
  return true;
}
