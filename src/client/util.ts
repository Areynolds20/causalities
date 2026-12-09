import type { Frame, FrameSample, SimEvent, WorldState } from '../shared/types';
import { isObj } from '../shared/engine/world';
import { severityLabel } from '../shared/engine/constants';

export function frameAt(frames: Frame[], tick: number): Record<string, FrameSample> | null {
  if (!frames.length) return null;
  if (tick <= frames[0].tick) return frames[0].e;
  const last = frames[frames.length - 1]; if (tick >= last.tick) return last.e;
  let lo = 0, hi = frames.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (frames[m].tick <= tick) lo = m; else hi = m; }
  const a = frames[lo], b = frames[hi]; const k = (tick - a.tick) / Math.max(1, b.tick - a.tick); const out: Record<string, FrameSample> = {};
  for (const [id, s] of Object.entries(a.e)) {
    const t = b.e[id]; if (!t) { if (k < 0.5) out[id] = s; continue; }
    let df = t[2] - s[2]; while (df > Math.PI) df -= 2 * Math.PI; while (df < -Math.PI) df += 2 * Math.PI;
    out[id] = [s[0] + (t[0] - s[0]) * k, s[1] + (t[1] - s[1]) * k, s[2] + df * k, k < 0.5 ? s[3] : t[3], s[4] + (t[4] - s[4]) * k];
  }
  for (const [id, t] of Object.entries(b.e)) if (!out[id] && k >= 0.5) out[id] = t;
  return out;
}

export function objStatesAt(start: WorldState, events: SimEvent[], tick: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of Object.values(start.entities)) if (isObj(e)) out[e.id] = e.state;
  for (const ev of events) if (ev.type === 'stateChange' && ev.tick <= tick && ev.target) out[ev.target] = ev.data.to;
  return out;
}
export const mergedWorld = (a: WorldState, b: WorldState): WorldState => ({ ...b, entities: { ...a.entities, ...b.entities } });

export const fmtT = (tick: number, start: number) => `${((tick - start) / 100).toFixed(2)}s`;
export const EVENT_ICON: Record<string, string> = {
  actionStart: '▶', actionComplete: '✓', actionFailed: '⛔', actionInterrupted: '⏹', actionCancelled: '↩', actionMiss: '◌', hit: '💥', injury: '🩸', injuryProgress: '⏳',
  knockdown: '⤵', collapse: '⤵', land: '⬇', collision: '💢', pickup: '✋', drop: '⬇', throw: '➶', stateChange: '◈', spawn: '✚', remove: '✖', explosion: '💥', behavior: '⚙',
  objectDamaged: '🪓', hazard: '⚠', status: '✦', unconscious: '💤', wake: '👁', death: '✝', treatment: '🩹', dmInsert: '✎', dmAdjust: '✎', fx: '✧', graze: '·', armor: '🛡',
  posture: '⇵', grabCharacter: '✊', give: '🤝', stow: '🎒', draw: '📤', equip: '🛡', unequip: '🧥', interact: '⚙',
};
export const MINOR_EVENTS = new Set(['fx', 'actionComplete', 'graze', 'armor', 'objectDamaged', 'behavior']);
export const sevColor = (s: number) => (s >= 0.75 ? '#ff3b3b' : s >= 0.5 ? '#ff8a3b' : s >= 0.25 ? '#ffd03b' : '#9adf6a');
export { severityLabel };
export const COND_COLORS: Record<string, string> = { consciousness: '#a989ff', blood: '#e05555', stamina: '#4cc38a', pain: '#f0a040', balance: '#5aa2ff' };
