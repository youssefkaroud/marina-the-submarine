/* Exact Web Audio rendering of buzzer events received over MQTT.
 * The firmware decides when the buzzer starts, its frequency and duration.
 * The browser never creates its own alarm rhythm. Audio needs one user gesture.
 */

import { validateSonarAlarmEvent } from './alarm-policy.js?v=20261112f';

const LEVELS = new Set(['NOMINAL', 'ALERTE', 'CRITIQUE', 'SONAR_PERDU']);

export function createAlertAudio({ onChange = () => {} } = {}) {
  let context = null, master = null, enabled = false, listener = onChange;
  let level = 'NOMINAL', lastBipId = null, decision = 'waiting for a sonar proximity alarm';
  const recentBipIds = new Set();

  function status() { return { enabled, available: !!(window.AudioContext || window.webkitAudioContext), level, lastBipId, decision }; }

  async function enable(on = true) {
    if (on) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio is not available in this browser.');
      if (!context) {
        context = new AudioCtx();
        master = context.createGain();
        master.gain.value = 0.16;
        master.connect(context.destination);
      }
      await context.resume();
      enabled = true;
    } else {
      enabled = false;
    }
    listener(status());
  }

  function playBip(event) {
    if (!context || context.state !== 'running') return;
    const hz = Math.max(20, Math.min(20000, Number(event.frequence_hz) || 1400));
    const durationMs = Math.max(10, Math.min(2000, Number(event.duree_ms) || 120));
    const duration = durationMs / 1000;
    const now = context.currentTime;
    const osc = context.createOscillator(), gain = context.createGain();
    osc.type = 'square'; osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + Math.min(0.008, duration / 4));
    gain.gain.setValueAtTime(1, now + Math.max(0.009, duration - 0.008));
    gain.gain.linearRampToValueAtTime(0, now + duration);
    osc.connect(gain); gain.connect(master);
    osc.start(now); osc.stop(now + duration + 0.02);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  }

  function update(next) {
    const raw = next && typeof next === 'object' ? next : {};
    const label = String(raw.niveau || 'NOMINAL').toUpperCase();
    level = LEVELS.has(label) ? label : 'NOMINAL';
    listener(status());
  }

  function playEvent(event) {
    if (!event || event.evenement !== 'bip') return;
    const checked = validateSonarAlarmEvent(event);
    decision = checked.reason;
    if (!checked.accepted) { listener(status()); return; }
    const id = Number(event.id);
    if (!Number.isInteger(id) || id <= 0) { decision = 'invalid buzzer event id'; listener(status()); return; }
    if (recentBipIds.has(id)) { decision = 'duplicate buzzer event ignored'; listener(status()); return; }
    recentBipIds.add(id); lastBipId = id;
    while (recentBipIds.size > 128) recentBipIds.delete(recentBipIds.values().next().value);
    update(event);
    // Enabling sound never replays old events. Disabled events are discarded.
    if (enabled) playBip(event);
  }

  function resetEvents() { recentBipIds.clear(); lastBipId = null; decision = 'waiting for a sonar proximity alarm'; listener(status()); }

  return { enable, update, playEvent, resetEvents, status, setOnChange: fn => { listener = typeof fn === 'function' ? fn : () => {}; } };
}
