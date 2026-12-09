// QA cycle 2: timeline regeneration, interventions, state restoration and stability.
import { describe, expect, it } from 'vitest';
import { act, addChar, addObj, ch, content, ev, hold, ob, run, world } from './helpers';
import { diffTimelines, consequencesOf } from '../../src/shared/engine/timeline';
import { simulateTurn } from '../../src/shared/engine/simulate';
import { keyedRandom } from '../../src/shared/rng';
import { newInjury } from '../../src/shared/engine/physiology';
import { isChar } from '../../src/shared/engine/world';
import type { Intervention, WorldState } from '../../src/shared/types';

function barrelScene() {
  const w = world('qa2'); addChar(w, 'ana', { x: 5, y: 5 }); const b = addObj(w, 'bar', 'explosiveBarrel', { x: 5.75, y: 5 }); b.durability = 2;
  addObj(w, 'bar2', 'explosiveBarrel', { x: 7.6, y: 5 }); addChar(w, 'bram', { x: 7.6, y: 6.4 }); addChar(w, 'far1', { x: 16, y: 11 }); addChar(w, 'far2', { x: 16.6, y: 11 }, Math.PI);
  ch(w, 'ana').sheet.attributes.agility = 16;
  const orders = [{ characterId: 'ana', actions: [act('k', 'punch', { x: 5.75, y: 5 }, { height: 'mid' })] }, { characterId: 'far1', actions: [act('f1', 'punch', { x: 16.6, y: 11 }, { height: 'high' })] }, { characterId: 'far2', actions: [act('f2', 'punch', { x: 16, y: 11 }, { height: 'high' })] }];
  return { w, orders };
}

describe('QA2 cascading invalidation', () => {
  it('removing the first barrel before the punch erases the whole chain reaction', () => {
    const { w, orders } = barrelScene();
    const base = run(w, orders);
    expect(ev(base, 'explosion').map((e) => e.target)).toEqual(['bar', 'bar2']);
    const chain = consequencesOf(base.events, 'k:hit'); expect(chain.length).toBeGreaterThan(8);
    // D2-1 regression: every consequence of the punch is linked to a recorded cause (no gaps in the causal graph).
    for (const e of base.events.filter((x) => x.key.startsWith('k:hit') && ['explosion', 'fx', 'stateChange', 'injury', 'knockdown', 'behavior', 'objectDamaged'].includes(x.type))) { expect(e.causes.length, e.key).toBeGreaterThan(0); expect(chain).toContain(e.key); }
    const mod = run(w, orders, [{ id: 'r', type: 'insert', tick: w.tick + 1, effect: { kind: 'remove', target: 'bar' } }]);
    expect(ev(mod, 'explosion')).toHaveLength(0);
    const diff = diffTimelines(base.events, mod.events);
    for (const k of chain) expect(diff.removed).toContain(k);
    // Only explanations may still mention the removed barrel (e.g. "the punch misses — Explosive barrel was gone").
    expect(mod.events.filter((e) => e.tick > w.tick + 1 && (e.target === 'bar' || e.actor === 'bar') && e.type !== 'actionMiss')).toHaveLength(0);
    expect(mod.events.find((e) => e.key === 'k:miss')?.summary).toMatch(/was gone/);
    expect(ch(mod.endState, 'bram').injuries).toHaveLength(0); expect(ob(mod.endState, 'bar2').state).toBe('intact');
  });
  it('modifying the punch to zero force prevents the barrel rupturing', () => {
    const { w, orders } = barrelScene();
    const mod = run(w, orders, [{ id: 'm', type: 'modify', eventKey: 'k:hit', changes: { forceMult: 0 } }]);
    expect(ev(mod, 'explosion')).toHaveLength(0); expect(ob(mod.endState, 'bar').state).toBe('intact');
  });
  it('a harmless inserted narration leaves every other event byte-identical', () => {
    const { w, orders } = barrelScene();
    const base = run(w, orders); const mod = run(w, orders, [{ id: 'n', type: 'insert', tick: w.tick + 3, effect: { kind: 'narrate', text: 'A dog barks.' } }]);
    const d = diffTimelines(base.events, mod.events); expect(d.added).toEqual(['dm:n']); expect(d.removed).toEqual([]); expect(d.changed).toEqual([]);
    expect(JSON.stringify(base.endState)).toBe(JSON.stringify(mod.endState));
  });
  it('an edit in one fight does not change random outcomes of an unrelated fight', () => {
    const { w, orders } = barrelScene();
    const base = run(w, orders); const mod = run(w, orders, [{ id: 'r', type: 'insert', tick: w.tick + 1, effect: { kind: 'remove', target: 'bar' } }]);
    const far = (r: typeof base) => r.events.filter((e) => ['far1', 'far2'].includes(e.actor || '') || ['far1', 'far2'].includes(e.target || ''));
    expect(far(base).length).toBeGreaterThan(1); expect(JSON.stringify(far(mod))).toBe(JSON.stringify(far(base)));
  });
});

describe('QA2 intervention edge cases', () => {
  it('suppressing a death keeps the character alive through the turn; suppressing unconsciousness keeps them up', () => {
    const w = world('death'); const a = addChar(w, 'ana', { x: 5, y: 5 }); a.conditions.blood = 22; a.injuries.push(newInjury('art', 'severedArtery', 'leftLeg', 0.9, 0));
    const base = run(w); const death = ev(base, 'death')[0]; expect(death).toBeTruthy();
    const uncon = ev(base, 'unconscious')[0];
    const mod = run(w, [], [{ id: 's', type: 'suppress', eventKey: death.key }, ...(uncon ? [{ id: 'u', type: 'suppress' as const, eventKey: uncon.key }] : [])]);
    expect(ch(mod.endState, 'ana').alive).toBe(true); expect(ev(mod, 'death').filter((e) => !e.dm?.suppressed)).toHaveLength(0);
  });
  it('an injury modified to severity 0 is not recorded and has no downstream effects', () => {
    const w = world('zero'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 5.9, y: 5 }, Math.PI); addObj(w, 'k', 'knife', { x: 5, y: 5 }); hold(w, 'ana', 'k');
    const orders = [{ characterId: 'ana', actions: [act('s', 'stab', { x: 5.9, y: 5 }, { height: 'mid' })] }];
    let base = run(w, orders); let start: WorldState = w; let ord: any[] = orders;
    if (!ev(base, 'injury').length) { start = base.endState; ord = []; base = run(start, ord); }
    const inj = ev(base, 'injury').filter((e) => e.target === 'bram');
    expect(inj.length).toBeGreaterThan(0);
    const mod = run(start, ord, inj.map((e, i) => ({ id: `z${i}`, type: 'modify' as const, eventKey: e.key, changes: { severity: 0 } })));
    expect(ch(mod.endState, 'bram').injuries).toHaveLength(0); expect(ch(mod.endState, 'bram').conditions.blood).toBe(100);
  });
  it('stale interventions (unknown keys, removed targets) are harmless', () => {
    const { w, orders } = barrelScene();
    const ivs: Intervention[] = [
      { id: 'a', type: 'suppress', eventKey: 'does-not-exist' }, { id: 'b', type: 'modify', eventKey: 'nope', changes: { severity: 1 } },
      { id: 'c', type: 'insert', tick: w.tick + 2, effect: { kind: 'remove', target: 'bar2' } }, { id: 'd', type: 'insert', tick: w.tick + 9, effect: { kind: 'setState', target: 'bar2', state: 'fused' } },
      { id: 'e', type: 'setEntity', tick: w.tick + 10, target: 'bar2', patch: { state: 'exploded' } },
    ];
    expect(() => run(w, orders, ivs)).not.toThrow();
    const r = run(w, orders, ivs); expect(r.events.filter((e) => e.target === 'bar2' && e.tick > w.tick + 2 && e.type !== 'dmInsert' && e.type !== 'dmAdjust')).toHaveLength(0);
  });
  it('teleporting a character into a pillar resolves the overlap instead of embedding them', () => {
    const w = world('tele'); addChar(w, 'ana', { x: 5, y: 5 }); addObj(w, 'p', 'pillar', { x: 9, y: 5 });
    const r = run(w, [], [{ id: 't', type: 'setEntity', tick: w.tick + 2, target: 'ana', patch: { pos: { x: 9.05, y: 5 } } }]);
    const a = ch(r.endState, 'ana'); expect(Math.hypot(a.pos.x - 9, a.pos.y - 5)).toBeGreaterThan(0.4 + 0.3 - 0.05);
  });
  it('interventions at the first and last tick of the turn apply', () => {
    const w = world('edges'); addChar(w, 'ana', { x: 5, y: 5 });
    const r = run(w, [], [{ id: 'f', type: 'insert', tick: w.tick, effect: { kind: 'status', target: 'ana', statusId: 'stunned', durationS: 0.2 } }, { id: 'l', type: 'insert', tick: w.tick + 49, effect: { kind: 'knockdown', target: 'ana' } }]);
    expect(r.events.find((e) => e.key === 'dm:f')!.tick).toBe(w.tick); expect(r.events.find((e) => e.key === 'dm:l')!.tick).toBe(w.tick + 49);
    expect(ch(r.endState, 'ana').posture).toBe('falling');
    const next = run(r.endState); expect(ch(next.endState, 'ana').posture).toBe('prone'); // a fall straddling the turn boundary lands next turn
  });
  it('50 random interventions per turn never crash and stay deterministic', () => {
    for (let s = 0; s < 20; s++) {
      const { w, orders } = barrelScene(); const R = (...p: any[]) => keyedRandom(`iv${s}`, ...p);
      const base = run(w, orders); const ids = Object.keys(w.entities);
      const ivs: Intervention[] = Array.from({ length: 50 }, (_, i): Intervention => {
        const r = R('k', i); const tick = w.tick + Math.floor(R('t', i) * 50); const target = ids[Math.floor(R('e', i) * ids.length)];
        if (r < 0.25 && base.events.length) return { id: `x${i}`, type: 'suppress', eventKey: base.events[Math.floor(R('ev', i) * base.events.length)].key };
        if (r < 0.4) return { id: `x${i}`, type: 'modify', eventKey: base.events[Math.floor(R('ev', i) * base.events.length)]?.key || 'x', changes: { forceMult: R('f', i) * 3, severity: R('sv', i) } };
        if (r < 0.75) { const kinds = ['knockdown', 'incapacitate', 'impulse', 'damage', 'status', 'kill', 'remove', 'setState'] as const; const kind = kinds[Math.floor(R('kk', i) * kinds.length)];
          const effect: any = kind === 'impulse' ? { kind, target, vec: { x: R('vx', i) * 8 - 4, y: 2 } } : kind === 'damage' ? { kind, target, damage: { type: 'burn', magnitude: R('m', i) * 10 } } : kind === 'status' ? { kind, target, statusId: 'held', durationS: 1 } : kind === 'setState' ? { kind, target, state: 'fused' } : { kind, target };
          return { id: `x${i}`, type: 'insert', tick, effect }; }
        return { id: `x${i}`, type: 'setEntity', tick, target, patch: { pos: { x: R('px', i) * 20, y: R('py', i) * 14 }, posture: 'crouching' } };
      });
      const a = simulateTurn(w, orders, content, ivs); const b = simulateTurn(w, orders, content, ivs);
      expect(JSON.stringify(a.endState)).toBe(JSON.stringify(b.endState));
      for (const e of Object.values(a.endState.entities)) { expect(Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y)).toBe(true); if (isChar(e)) for (const v of Object.values(e.conditions)) expect(Number.isFinite(v)).toBe(true); }
    }
  });
});
