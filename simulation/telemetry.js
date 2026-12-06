/* Central telemetry validation, stale detection and field status. */

export const FIELD_KEYS = ['sonar_cm', 'geo', 'profondeur_m', 'pression_bar', 'temp_c'];


export const CLES_NUMERIQUES = ['sonar_cm', 'profondeur_m', 'pression_bar', 'temp_c'];


const CLES_VERIFIEES = [...CLES_NUMERIQUES, 'geo'];


function valeurNonFinie(v) {
  if (typeof v === 'boolean') return false;
  if (typeof v === 'number') return !Number.isFinite(v);
  if (typeof v === 'string')
    return /^[+-]?(nan|infinity|inf)$/i.test(v.trim());
  if (Array.isArray(v)) return v.some(valeurNonFinie);
  if (v && typeof v === 'object') return Object.values(v).some(valeurNonFinie);
  return false;
}

export function cleNonFinie(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const cle of CLES_VERIFIEES) {
    if (!(cle in raw)) continue;
    const v = raw[cle];
    if (v === null || v === undefined) continue;
    if (typeof v === 'boolean') return cle;
    if (typeof v === 'number' && !Number.isFinite(v)) return cle;
    if (typeof v === 'string' && /^[+-]?(nan|infinity|inf)$/i.test(v.trim())) return cle;

    if (typeof v === 'object' && valeurNonFinie(v)) return cle;
  }
  return null;
}

export function createTelemetry({ staleMs = 8000 } = {}) {
  const telemetry = {
    sonar_cm: null,
    geo: null,
    profondeur_m: null,
    pression_bar: null,
    temp_c: null,




    modules_actifs: null,
    lastUpdate: 0
  };


  const fieldAge = { sonar_cm: 0, geo: 0, profondeur_m: 0, pression_bar: 0, temp_c: 0 };
  const listeners = new Set();

  let demoMode = false;

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }




  function normalizeGeo(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = { pitch: 0, roll: 0, yaw: null, source: null };

    if (isFiniteNumber(raw.pitch) || isFiniteNumber(raw.roll) || isFiniteNumber(raw.yaw)) {
      if (isFiniteNumber(raw.pitch)) out.pitch = clampDeg(raw.pitch, -90, 90);
      if (isFiniteNumber(raw.roll)) out.roll = clampDeg(raw.roll, -90, 90);
      if (isFiniteNumber(raw.yaw)) out.yaw = wrapDeg(raw.yaw);
      out.source = 'euler';


      if (isFiniteNumber(raw.cap_magnetique)) out.cap_magnetique = wrapDeg(raw.cap_magnetique);
      return out;
    }

    if (isFiniteNumber(raw.ax) && isFiniteNumber(raw.ay) && isFiniteNumber(raw.az)) {
      const n = Math.hypot(raw.ax, raw.ay, raw.az);
      if (n < 1e-6) return null;
      const ax = raw.ax / n, ay = raw.ay / n, az = raw.az / n;

      out.pitch = Math.atan2(-ax, Math.hypot(ay, az)) * 180 / Math.PI;
      out.roll = Math.atan2(az, ay) * 180 / Math.PI;
      out.pitch = clampDeg(out.pitch, -90, 90);
      out.roll = clampDeg(out.roll, -90, 90);
      out.source = 'accel';
      return out;
    }
    if (isFiniteNumber(raw.cap_magnetique)) {
      out.cap_magnetique = wrapDeg(raw.cap_magnetique);
      out.source = 'magnetic';
      return out;
    }
    return null;
  }

  function clampDeg(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function wrapDeg(v) {
    let d = v % 360;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }




  function ingest(raw, fromDemo = false) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;



    if (cleNonFinie(raw)) return false;
    const now = performance.now();
    let changed = false;


    if ('sonar_cm' in raw) {
      const v = raw.sonar_cm;
      if (v === null) {
        if (telemetry.sonar_cm !== null) changed = true;
        telemetry.sonar_cm = null; fieldAge.sonar_cm = now;
      } else if (isFiniteNumber(v) && v >= 0) {
        if (telemetry.sonar_cm !== v) changed = true;
        telemetry.sonar_cm = v; fieldAge.sonar_cm = now;
      }

    }

    if ('geo' in raw) {
      const v = raw.geo;
      if (v === null) {
        if (telemetry.geo !== null) changed = true;
        telemetry.geo = null; fieldAge.geo = now;
      } else {
        const g = normalizeGeo(v);
        if (g) { telemetry.geo = g; fieldAge.geo = now; changed = true; }
      }
    }

    for (const key of ['profondeur_m', 'pression_bar', 'temp_c']) {
      if (!(key in raw)) continue;
      const v = raw[key];
      if (v === null) {
        if (telemetry[key] !== null) changed = true;
        telemetry[key] = null; fieldAge[key] = now;
      } else if (isFiniteNumber(v)) {
        if (telemetry[key] !== v) changed = true;
        telemetry[key] = v; fieldAge[key] = now;
      }
    }





    if ('modules_actifs' in raw) {
      const v = raw.modules_actifs;
      if (Array.isArray(v) && v.every(x => typeof x === 'string')) {
        telemetry.modules_actifs = v.slice();
        changed = true;
      }
    }

    if (changed) telemetry.lastUpdate = now;
    if (fromDemo) demoMode = true;

    if (changed || fromDemo) {
      for (const fn of listeners) {
        try { fn(telemetry, { fromDemo }); } catch (e) { console.error('[telemetry] listener', e); }
      }
    }
    return changed;
  }

  function setDemoMode(on) {
    demoMode = !!on;
    if (!demoMode) {

      for (const k of FIELD_KEYS) { telemetry[k] = null; fieldAge[k] = 0; }



      telemetry.modules_actifs = null;
      telemetry.lastUpdate = 0;
    }
    for (const fn of listeners) {
      try { fn(telemetry, { fromDemo: demoMode, reset: !demoMode }); } catch (e) { console.error(e); }
    }
  }

  function fieldStatus(key, now = performance.now()) {
    const v = telemetry[key];
    const age = fieldAge[key];
    if (v === null || v === undefined) return 'dormant';
    if (!age) return 'dormant';
    if (now - age > staleMs) return 'stale';
    return 'live';
  }

  function anyStale(now = performance.now()) {
    return FIELD_KEYS.some(k => fieldStatus(k, now) === 'stale');
  }

  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  return {
    data: telemetry,
    fieldAge,
    staleMs,
    ingest,
    normalizeGeo,
    setDemoMode,
    isDemoMode: () => demoMode,
    fieldStatus,
    anyStale,
    onChange
  };
}
