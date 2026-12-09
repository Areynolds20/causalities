// Timeline utilities: diffing regenerated timelines, causal navigation, and per-role filtering.
import type { Frame, SimEvent, WorldState } from '../types';
import { hashId } from '../rng';

export interface TimelineDiff { added: string[]; removed: string[]; changed: string[] }

const sig = (e: SimEvent) => JSON.stringify([e.tick, e.type, e.actor, e.target, e.summary, e.data, e.dm?.suppressed]);

export function diffTimelines(orig: SimEvent[], next: SimEvent[]): TimelineDiff {
  const a = new Map(orig.map((e) => [e.key, e])); const b = new Map(next.map((e) => [e.key, e]));
  const added: string[] = [], removed: string[] = [], changed: string[] = [];
  for (const [k, e] of b) { const o = a.get(k); if (!o) added.push(k); else if (sig(o) !== sig(e)) changed.push(k); }
  for (const k of a.keys()) if (!b.has(k)) removed.push(k);
  return { added, removed, changed };
}

/** Direct and (optionally) transitive consequences of an event. */
export function consequencesOf(events: SimEvent[], key: string, transitive = true): string[] {
  const out = new Set<string>(); const queue = [key];
  while (queue.length) {
    const k = queue.shift()!;
    for (const e of events) if (e.causes.includes(k) && !out.has(e.key)) { out.add(e.key); if (transitive) queue.push(e.key); }
  }
  return [...out];
}
export function causesOf(events: SimEvent[], key: string): SimEvent[] {
  const e = events.find((x) => x.key === key); if (!e) return [];
  return e.causes.map((k) => events.find((x) => x.key === k)).filter(Boolean) as SimEvent[];
}

const PUBLIC_DATA = ['action', 'location', 'injury', 'severity', 'reason', 'to', 'from', 'speed', 'damageType', 'item', 'hand', 'success', 'height', 'guarded', 'healing', 'changes', 'radius', 'trip', 'why', 'cause'];
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface PlayerFilterOptions { controlled?: Set<string>; revealConditions?: boolean }

/**
 * Events as a player should see them:
 *  - no suppressed events, no events that only concern hidden entities, no DM adjustments (unless revealed);
 *  - names of hidden entities are replaced by "someone"/"something" in summaries;
 *  - exact injury severities are removed for characters the player does not control (unless the campaign reveals conditions);
 *  - unrevealed DM edits leave no trace in keys or cause links.
 */
export function filterEventsForPlayer(events: SimEvent[], states: WorldState[], reveal: boolean, opts: PlayerFilterOptions = {}): SimEvent[] {
  const hidden = new Map<string, 'character' | 'object'>(); const visibleNames = new Set<string>(); const hiddenNames = new Map<string, string>();
  for (const s of states) for (const e of Object.values(s.entities)) {
    if (e.hidden) { hidden.set(e.id, e.kind); hiddenNames.set(e.name, e.kind === 'character' ? 'someone' : 'something'); } else visibleNames.add(e.name);
  }
  const renames = [...hiddenNames].filter(([n]) => n && !visibleNames.has(n)).sort((a, b) => b[0].length - a[0].length);
  const scrub = (t: string) => renames.reduce((acc, [n, r]) => acc.replace(new RegExp(`(?<![\\w])${escapeRe(n)}(?![\\w])`, 'g'), r), t);
  const visibleSet = (id?: string) => !id || !hidden.has(id);
  const kept = events.filter((e) => !e.dm?.suppressed).filter((e) => (visibleSet(e.actor) && visibleSet(e.target)) || (e.type === 'injury' && visibleSet(e.target)))
    .filter((e) => reveal || !(e.type === 'dmAdjust' || (e.type === 'dmInsert' && e.data?.effect?.kind !== 'narrate')));
  const rekey = (k: string) => { if (reveal || !k.startsWith('dm:')) return k; const parts = k.split(':'); return [`e${hashId('dm', parts[0], parts[1])}`, ...parts.slice(2)].join(':'); };
  const keySet = new Set(kept.map((e) => rekey(e.key)));
  return kept.map((e) => {
    const data: Record<string, any> = {}; for (const k of PUBLIC_DATA) if (e.data && k in e.data) data[k] = e.data[k];
    const ownTarget = !!opts.controlled?.has(e.target || '');
    if ((e.type === 'injury' || e.type === 'injuryProgress') && !ownTarget && !opts.revealConditions) { delete data.severity; delete data.from; delete data.to; }
    const out: SimEvent = { key: rekey(e.key), tick: e.tick, type: e.type, actor: e.actor, target: e.target, at: e.at, data,
      causes: e.causes.map(rekey).filter((c) => keySet.has(c)), summary: scrub(e.summary), fx: e.fx };
    if (reveal && e.dm) out.dm = { inserted: e.dm.inserted, modified: e.dm.modified };
    if (!reveal && e.type === 'dmInsert') out.summary = out.summary.replace(/^DM:\s*/, '');
    return out;
  });
}

export function filterFramesForPlayer(frames: Frame[], hidden: Set<string>): Frame[] {
  return frames.map((f) => { const e: Frame['e'] = {}; for (const [k, v] of Object.entries(f.e)) if (!hidden.has(k)) e[k] = v; return { tick: f.tick, e }; });
}

/** Group events by the entity they primarily concern (for per-character explanations). */
export function eventsFor(events: SimEvent[], id: string) { return events.filter((e) => e.actor === id || e.target === id); }
