import { describe, expect, it } from 'vitest';
import { act, addChar, addObj, ch, run, world } from './helpers';
import { diffTimelines, consequencesOf, filterEventsForPlayer } from '../../src/shared/engine/timeline';
import type { Intervention, WorldState } from '../../src/shared/types';

function triangle(): { w: WorldState; orders: any[] } {
  const w = world('tl');
  addChar(w, 'ana', { x: 6.5, y: 5 }); ch(w, 'ana').sheet.attributes.agility = 18;
  addChar(w, 'bram', { x: 7.2, y: 5 }, 0); ch(w, 'bram').sheet.attributes.agility = 6;
  addChar(w, 'cora', { x: 7.85, y: 5 }, Math.PI); ch(w, 'cora').sheet.attributes.agility = 3;
  // An unrelated fight far away with its own random outcomes.
  addChar(w, 'dax', { x: 15, y: 10 }); addChar(w, 'eve', { x: 15.6, y: 10 }, Math.PI);
  const orders = [
    { characterId: 'ana', actions: [act('a1', 'tackle', { x: 7.2, y: 5 })] },
    { characterId: 'bram', actions: [act('b1', 'punch', { x: 7.85, y: 5 }, { height: 'high' })] },
    { characterId: 'cora', actions: [act('c1', 'punch', { x: 7.2, y: 5 }, { height: 'mid' })] },
    { characterId: 'dax', actions: [act('d1', 'punch', { x: 15.6, y: 10 }, { height: 'high' })] },
    { characterId: 'eve', actions: [act('e1', 'punch', { x: 15, y: 10 }, { height: 'mid' })] },
  ];
  return { w, orders };
}

describe('timeline regeneration', () => {
  it('TL-1 suppressing the tackle hit regenerates downstream events', () => {
    const { w, orders } = triangle();
    const base = run(w, orders);
    expect(base.events.find((e) => e.key === 'a1:hit')).toBeTruthy();
    expect(base.events.find((e) => e.key === 'b1:interrupt')).toBeTruthy();
    const mod = run(w, orders, [{ id: 'x', type: 'suppress', eventKey: 'a1:hit' }]);
    const sup = mod.events.find((e) => e.key === 'a1:hit')!; expect(sup.dm?.suppressed).toBe(true);
    // B is no longer interrupted by the tackle: his punch proceeds.
    expect(mod.events.find((e) => e.key === 'b1:interrupt' && e.causes.some((c) => c.startsWith('a1:hit')))).toBeUndefined();
    const consequences = consequencesOf(base.events, 'a1:hit');
    const diff = diffTimelines(base.events, mod.events);
    for (const k of consequences) expect(diff.removed.includes(k) || diff.changed.includes(k) || mod.events.find((e) => e.key === k)?.dm?.suppressed).toBeTruthy();
  });

  it('TL-2 an inserted incapacitation before the tackle cancels it and changes later interactions', () => {
    const { w, orders } = triangle();
    const mod = run(w, orders, [{ id: 'ko', type: 'insert', tick: w.tick + 10, effect: { kind: 'incapacitate', target: 'ana' } }]);
    expect(mod.events.find((e) => e.key === 'a1:hit')).toBeUndefined();
    expect(mod.events.find((e) => e.type === 'unconscious' && e.actor === 'ana')).toBeTruthy();
    expect(ch(mod.endState, 'ana').conscious).toBe(false);
    const bHit = mod.events.find((e) => e.key === 'b1:hit'); expect(bHit?.target).toBe('cora');
  });

  it('TL-3 modifying an injury severity changes downstream physiology', () => {
    const w = world('sev'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 5.9, y: 5 }, Math.PI);
    addObj(w, 'sword', 'sword', { x: 5, y: 5 }, { location: { type: 'held', by: 'ana', hand: 'right' } }); ch(w, 'ana').hands.right = 'sword';
    const orders = [{ characterId: 'ana', actions: [act('s', 'stab', { x: 5.9, y: 5 }, { height: 'mid' })] }];
    let base = run(w, orders); let next = run(base.endState);
    const inj = [...base.events, ...next.events].find((e) => e.type === 'injury' && e.target === 'bram')!;
    expect(inj).toBeTruthy();
    const firstTurn = base.events.includes(inj);
    const start = firstTurn ? w : base.endState; const ord = firstTurn ? orders : [];
    const plain = run(start, ord); const worse = run(start, ord, [{ id: 'm', type: 'modify', eventKey: inj.key, changes: { severity: 0.95 } }]);
    const b0 = plain.endState.entities.bram as any, b1 = worse.endState.entities.bram as any;
    expect(worse.events.find((e) => e.key === inj.key)!.dm?.modified).toBe(true);
    expect(b1.injuries.find((i: any) => i.source === inj.key).severity).toBe(0.95);
    expect(b1.conditions.pain).toBeGreaterThan(b0.conditions.pain);
  });

  it('TL-4 unrelated random outcomes are stable after an edit', () => {
    const { w, orders } = triangle();
    const base = run(w, orders); const mod = run(w, orders, [{ id: 'x', type: 'suppress', eventKey: 'a1:hit' }]);
    const farKeys = base.events.filter((e) => ['dax', 'eve'].includes(e.actor || '') || ['dax', 'eve'].includes(e.target || '')).map((e) => e.key);
    expect(farKeys.length).toBeGreaterThan(2);
    const diff = diffTimelines(base.events, mod.events);
    for (const k of farKeys) { expect(diff.changed).not.toContain(k); expect(diff.removed).not.toContain(k); }
    expect(JSON.stringify(base.endState.entities.dax)).toBe(JSON.stringify(mod.endState.entities.dax));
  });

  it('TL-5 replaying the same intervention list reproduces identical timelines', () => {
    const { w, orders } = triangle();
    const ivs: Intervention[] = [{ id: 'k', type: 'insert', tick: w.tick + 5, effect: { kind: 'knockdown', target: 'cora' } }, { id: 's', type: 'setEntity', tick: w.tick + 8, target: 'dax', patch: { pos: { x: 14, y: 9 } } }];
    expect(JSON.stringify(run(w, orders, ivs).events)).toBe(JSON.stringify(run(w, orders, ivs).events));
    expect(JSON.stringify(run(w, orders, []).events)).toBe(JSON.stringify(run(w, orders).events));
  });

  it('TL-6 the diff marks added, removed and changed events', () => {
    const { w, orders } = triangle();
    const base = run(w, orders);
    const mod = run(w, orders, [{ id: 'n', type: 'insert', tick: w.tick + 1, effect: { kind: 'narrate', text: 'Thunder rolls.' } }, { id: 'x', type: 'suppress', eventKey: 'a1:hit' }]);
    const d = diffTimelines(base.events, mod.events);
    expect(d.added).toContain('dm:n'); expect(d.changed).toContain('a1:hit'); expect(d.removed.length + d.changed.length).toBeGreaterThan(1);
  });

  it('TL-8 player filtering strips suppressed events, hidden entities and DM marks', () => {
    const { w, orders } = triangle();
    addObj(w, 'trap', 'spikeTrap', { x: 2, y: 2 });
    const mod = run(w, orders, [{ id: 'x', type: 'suppress', eventKey: 'a1:hit' }, { id: 'a', type: 'setEntity', tick: w.tick + 3, target: 'dax', patch: { pos: { x: 14, y: 10 } } }]);
    const pv = filterEventsForPlayer(mod.events, [w, mod.endState], false);
    expect(pv.find((e) => e.key === 'a1:hit')).toBeUndefined();
    expect(pv.find((e) => e.type === 'dmAdjust')).toBeUndefined();
    expect(pv.some((e) => e.dm)).toBe(false);
    expect(pv.every((e) => !('consciousness' in (e.data || {})))).toBe(true);
    const revealed = filterEventsForPlayer(mod.events, [w, mod.endState], true);
    expect(revealed.find((e) => e.type === 'dmAdjust')).toBeTruthy();
  });
});
