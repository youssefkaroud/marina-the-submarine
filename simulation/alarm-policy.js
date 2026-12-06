/* Correlation gate between a firmware buzzer event and a real sonar target.
 * Only proximity alarms are reproduced in the simulator. Startup sonar-loss,
 * excessive-depth and attitude warnings remain visible in the firmware/diag
 * but are not presented as detected-object alarms.
 */

export const SONAR_LIMITS = Object.freeze({ minCm: 2, maxCm: 400, criticalCm: 20, alertCm: 50, clearCm: 60 });

export function validateSonarAlarmEvent(event, limits = SONAR_LIMITS) {
  const reject = reason => ({ accepted: false, reason, level: null });
  if (!event || typeof event !== 'object' || event.evenement !== 'bip') return reject('not a buzzer event');
  if (event.cause !== 'SONAR') return reject(event.cause ? `excluded cause: ${event.cause}` : 'missing sonar cause');
  const cm = event.sonar_cm;
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm < limits.minCm || cm > limits.maxCm) return reject('no valid sonar distance');
  const critical = event.seuil_critique_cm;
  const alert = event.seuil_alerte_cm;
  const clear = event.seuil_clear_cm;
  if (critical !== limits.criticalCm) return reject('unexpected critical threshold');
  if (!Number.isFinite(alert) || alert <= critical || alert > 300) return reject('invalid alert threshold');
  if (!Number.isFinite(clear) || clear <= alert || clear > 400) return reject('invalid clear threshold');

  // The simulator only sounds for a currently close target. Firmware
  // hysteresis may keep the physical buzzer active until clearCm, but those
  // extra beeps are intentionally not presented as a new proximity detection.
  const expected = cm < critical ? 'CRITIQUE' : cm <= alert ? 'ALERTE' : 'NOMINAL';
  if (expected === 'NOMINAL') return reject('distance is outside the alarm thresholds');
  if (event.niveau !== expected) return reject(`event level ${event.niveau} does not match distance level ${expected}`);
  const frequency = expected === 'CRITIQUE' ? 2600 : 1400;
  const duration = 120;
  if (Number(event.frequence_hz) !== frequency || Number(event.duree_ms) !== duration) {
    return reject('frequency or duration does not match the sonar alarm');
  }
  return { accepted: true, reason: `${expected}: sonar ${cm.toFixed(1)} cm`, level: expected, sonarCm: cm };
}
