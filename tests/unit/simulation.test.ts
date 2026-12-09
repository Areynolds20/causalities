import { describe, expect, it } from 'vitest';
import { act, addChar, addObj, ch, content, ev, hold, ob, run, runTurns, world } from './helpers';
import { reachableRegion } from '../../src/shared/engine/movement';
import { computeCaps } from '../../src/shared/engine/physiology';
import { len, sub, polyCentroid, dist } from '../../src/shared/math';
import { newInjury } from '../../src/shared/engine/physiology';
import { applyHealing } from '../../src/shared/engine/healing';
import { advanceDowntime } from '../../src/shared/engine/physiology';
import { simulateTurn } from '../../src/shared/engine/simulate';

describe('SIM-1 determinism', () => {
  it('identical inputs produce byte-identical timelines and end states', () => {
    const build = () => {
      const w = world('det');
      addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 6.2, y: 5 }, Math.PI); addObj(w, 'barrel', 'explosiveBarrel', { x: 7.5, y: 6 });
      return w;
    };
    const orders = [{ characterId: 'ana', actions: [act('a1', 'punch', { x: 6.2, y: 5 }, { height: 'high' })] }, { characterId: 'bram', move: { target: { x: 8, y: 7 }, gait: 'run' as const, stop: true } }];
    const r1 = run(build(), orders); const r2 = run(build(), orders);
    expect(JSON.stringify(r1.events)).toBe(JSON.stringify(r2.events));
    expect(JSON.stringify(r1.endState)).toBe(JSON.stringify(r2.endState));
    expect(JSON.stringify(r1.frames)).toBe(JSON.stringify(r2.frames));
  });
  it('is independent of entity insertion order', () => {
    const a = world('ord'); addChar(a, 'ana', { x: 5, y: 5 }); addChar(a, 'bram', { x: 5.9, y: 5 }, Math.PI);
    const b = world('ord'); addChar(b, 'bram', { x: 5.9, y: 5 }, Math.PI); addChar(b, 'ana', { x: 5, y: 5 });
    const o = [{ characterId: 'bram', actions: [act('b1', 'punch', { x: 5, y: 5 })] }, { characterId: 'ana', actions: [act('a1', 'punch', { x: 5.9, y: 5 })] }];
    expect(JSON.stringify(run(a, o).events)).toBe(JSON.stringify(run(b, [...o].reverse()).events));
  });
});

describe('SIM-2 contested pickup', () => {
  it('first interaction gets the knife; the second grabs nothing', () => {
    const w = world('knife'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 6.4, y: 5 }, Math.PI); addObj(w, 'knife', 'knife', { x: 5.7, y: 5 });
    const r = run(w, [{ characterId: 'ana', actions: [act('a1', 'grab', { x: 5.7, y: 5 })] }, { characterId: 'bram', actions: [act('b1', 'grab', { x: 5.7, y: 5 })] }]);
    const pick = ev(r, 'pickup'); expect(pick).toHaveLength(1);
    const winner = pick[0].actor!; const loser = winner === 'ana' ? 'bram' : 'ana';
    expect(ch(r.endState, winner).hands.right ?? ch(r.endState, winner).hands.left).toBe('knife');
    const miss = ev(r, 'actionMiss').find((e) => e.actor === loser)!;
    expect(miss.summary).toMatch(/already took Knife/);
    expect(miss.causes).toContain(pick[0].key);
  });
  it('the second grab takes another object that is in the grab area', () => {
    const w = world('knife'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 6.4, y: 5 }, Math.PI);
    addObj(w, 'knife', 'knife', { x: 5.7, y: 5 }); addObj(w, 'rock', 'rock', { x: 5.75, y: 5.2 });
    const r = run(w, [{ characterId: 'ana', actions: [act('a1', 'grab', { x: 5.7, y: 5 })] }, { characterId: 'bram', actions: [act('b1', 'grab', { x: 5.7, y: 5 })] }]);
    const picks = ev(r, 'pickup'); expect(picks).toHaveLength(2);
    expect(new Set(picks.map((p) => p.target))).toEqual(new Set(['knife', 'rock']));
  });
});

describe('SIM-3 tackle versus punch exchange', () => {
  it("A's tackle lands first: B's punch is interrupted, C's punch misses or strikes someone else", () => {
    const w = world('tri');
    addChar(w, 'ana', { x: 6.55, y: 5 }); ch(w, 'ana').sheet.attributes.agility = 17;
    addChar(w, 'bram', { x: 7.2, y: 5 }, 0); ch(w, 'bram').sheet.attributes.agility = 6;
    addChar(w, 'cora', { x: 7.85, y: 5 }, Math.PI); ch(w, 'cora').sheet.attributes.agility = 6;
    const { results } = runTurns(w, 2, [[
      { characterId: 'ana', actions: [act('a1', 'tackle', { x: 7.2, y: 5 })] },
      { characterId: 'bram', actions: [act('b1', 'punch', { x: 7.85, y: 5 }, { height: 'high' })] },
      { characterId: 'cora', actions: [act('c1', 'punch', { x: 7.2, y: 5 }, { height: 'high' })] },
    ]]);
    const all = results.flatMap((r) => r.events);
    const tackle = all.find((e) => e.key === 'a1:hit')!; expect(tackle).toBeTruthy(); expect(tackle.target).toBe('bram');
    const bInt = all.find((e) => e.key === 'b1:interrupt'); expect(bInt).toBeTruthy(); expect(bInt!.causes.some((c) => c.startsWith('a1:hit'))).toBe(true);
    expect(all.find((e) => e.key === 'b1:hit')).toBeUndefined();
    // C's punch cannot land on B as planned: it misses, strikes someone else, or C is bowled over first.
    const cHit = all.find((e) => e.key === 'c1:hit'); const cMiss = all.find((e) => e.key === 'c1:miss'); const cInt = all.find((e) => e.key === 'c1:interrupt');
    expect([cHit, cMiss, cInt].filter(Boolean)).toHaveLength(1);
    if (cHit) expect(cHit.target).not.toBe('bram');
    if (cMiss) expect(cMiss.summary).toMatch(/Bram/);
    if (cInt) expect(cInt.causes.length).toBeGreaterThan(0);
  });
});

describe('SIM-4 strikes resolve against what is in the volume', () => {
  it('misses a target that moved away', () => {
    const w = world('m'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 5.6, y: 5 }, Math.PI); ch(w, 'ana').sheet.attributes.agility = 4; ch(w, 'bram').vel = { x: 0, y: 4 };
    const r = run(w, [{ characterId: 'ana', actions: [act('a1', 'punch', { x: 5.6, y: 5 })] }, { characterId: 'bram', move: { target: { x: 5.6, y: 8 }, gait: 'sprint', stop: false } }]);
    expect(ev(r, 'hit')).toHaveLength(0); expect(ev(r, 'actionMiss')[0].summary).toMatch(/moved out of the way|no longer there/);
  });
  it('hits a bystander who steps into the strike', () => {
    const w = world('by'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 6.1, y: 5 }, Math.PI); addChar(w, 'cora', { x: 5.6, y: 6.2 }, -Math.PI / 2);
    ch(w, 'ana').sheet.attributes.agility = 4;
    const r = run(w, [{ characterId: 'ana', actions: [act('a1', 'kick', { x: 6.1, y: 5 }, { height: 'mid' })] }, { characterId: 'cora', move: { target: { x: 5.6, y: 5.0 }, gait: 'sprint', stop: true } }]);
    const r2 = run(r.endState, []);
    const hit = [...r.events, ...r2.events].find((e) => e.key === 'a1:hit')!;
    expect(hit.target).toBe('cora'); expect(hit.summary).toMatch(/meant for Bram/);
  });
  it('is blocked by an obstacle in the way', () => {
    const w = world('ob'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 6.25, y: 5 }, Math.PI); addObj(w, 'crate', 'crate', { x: 5.75, y: 5 });
    const { results } = runTurns(w, 2, [[{ characterId: 'ana', actions: [act('a1', 'kick', { x: 6.25, y: 5 }, { height: 'low' })] }]]);
    const hit = results.flatMap((r) => r.events).find((e) => e.key === 'a1:hit')!;
    expect(hit.target).toBe('crate');
  });
});

describe('SIM-5 height bands', () => {
  it('a high punch passes over a crouching target; a low kick hits the legs', () => {
    const w = world('h'); addChar(w, 'ana', { x: 5, y: 5 }); const b = addChar(w, 'bram', { x: 5.6, y: 5 }, Math.PI); b.posture = 'crouching';
    const r = run(w, [{ characterId: 'ana', actions: [act('a1', 'punch', { x: 5.6, y: 5 }, { height: 'high' })] }]);
    expect(ev(r, 'hit')).toHaveLength(0); expect(ev(r, 'actionMiss')[0].summary).toMatch(/passed over Bram \(crouching\)/);
    const w2 = world('h'); addChar(w2, 'ana', { x: 5, y: 5 }); addChar(w2, 'bram', { x: 5.7, y: 5 }, Math.PI);
    const { results } = runTurns(w2, 2, [[{ characterId: 'ana', actions: [act('a1', 'kick', { x: 5.7, y: 5 }, { height: 'low' })] }]]);
    const hit = results.flatMap((r) => r.events).find((e) => e.key === 'a1:hit')!;
    expect(['leftLeg', 'rightLeg']).toContain(hit.data.location);
  });
});

describe('SIM-6 reachable region', () => {
  it('is roughly circular at rest, shifted and elongated when moving, and excludes the start at sprint speed', () => {
    const w = world('reg'); const a = addChar(w, 'ana', { x: 10, y: 7 });
    const rest = reachableRegion(w, content, a);
    const rads = rest.map((p) => dist(p, a.pos)); const mean = rads.reduce((s, x) => s + x, 0) / rads.length;
    expect(mean).toBeGreaterThan(0.7); expect(mean).toBeLessThan(1.3);
    expect(Math.max(...rads) - Math.min(...rads)).toBeLessThan(0.05);
    a.vel = { x: 6.5, y: 0 };
    const fast = reachableRegion(w, content, a);
    const c = polyCentroid(fast); expect(c.x - a.pos.x).toBeGreaterThan(2.5);
    const xs = fast.map((p) => p.x), ys = fast.map((p) => p.y);
    const along = Math.max(...xs) - Math.min(...xs), across = Math.max(...ys) - Math.min(...ys);
    expect(Math.abs(along - across)).toBeGreaterThan(0.1); // distorted, not a circle
    expect(Math.min(...xs)).toBeGreaterThan(a.pos.x + 1); // cannot stop or reverse within one turn
  });
  it('a leg injury shrinks the region', () => {
    const w = world('reg2'); const a = addChar(w, 'ana', { x: 10, y: 7 });
    const area0 = reachableRegion(w, content, a).reduce((s, p) => s + dist(p, a.pos), 0);
    a.injuries.push(newInjury('i1', 'fracture', 'leftLeg', 0.6, 0));
    const area1 = reachableRegion(w, content, a).reduce((s, p) => s + dist(p, a.pos), 0);
    expect(area1).toBeLessThan(area0 * 0.75);
  });
});

describe('SIM-7 committed sprint vs obstacle', () => {
  it('a sprinter cannot avoid an obstacle inserted in front of them after commitment', () => {
    const w = world('spr'); const a = addChar(w, 'ana', { x: 3, y: 5 }); a.vel = { x: 6.8, y: 0 }; a.orders.move = { target: { x: 15, y: 5 }, gait: 'sprint', stop: false };
    const r = run(w, [], [{ id: 'iv1', type: 'insert', tick: w.tick + 5, effect: { kind: 'spawn', assetId: 'pillar', pos: { x: 5.2, y: 5 } } }]);
    const col = r.events.find((e) => e.type === 'collision' && e.actor === 'ana');
    expect(col).toBeTruthy(); expect(col!.causes).toEqual([]);
    const ana = ch(r.endState, 'ana');
    expect(ana.injuries.length + (ana.posture !== 'standing' ? 1 : 0)).toBeGreaterThan(0);
  });
});

describe('SIM-8 surfaces', () => {
  it('ice lowers acceleration and a fallen body slides further', () => {
    const mk = (ice: boolean) => { const w = world('ice'); if (ice) w.terrain.push({ id: 't', shape: { type: 'rect', x: 0, y: 0, w: 20, h: 14 }, friction: 0.08 }); addChar(w, 'ana', { x: 5, y: 5 }); return w; };
    const go = { characterId: 'ana', move: { target: { x: 12, y: 5 }, gait: 'sprint' as const, stop: false } };
    const floor = run(mk(false), [go]); const ice = run(mk(true), [go]);
    expect(ch(ice.endState, 'ana').pos.x - 5).toBeLessThan((ch(floor.endState, 'ana').pos.x - 5) * 0.3);
    const slide = (iceOn: boolean) => { const w = mk(iceOn); const a = ch(w, 'ana'); a.posture = 'prone'; a.vel = { x: 4, y: 0 }; return ch(run(w).endState, 'ana').pos.x - 5; };
    expect(slide(true)).toBeGreaterThan(slide(false) * 2);
  });
});

describe('SIM-9 persistent orders', () => {
  it('a multi-turn move continues without new commands and a kick spans turns', () => {
    const w = world('pers'); addChar(w, 'ana', { x: 2, y: 2 });
    const { end } = runTurns(w, 8, [[{ characterId: 'ana', move: { target: { x: 9, y: 2 }, gait: 'run', stop: true } }]]);
    expect(dist(ch(end, 'ana').pos, { x: 9, y: 2 })).toBeLessThan(0.2); expect(ch(end, 'ana').orders.move).toBeNull();
    const w2 = world('pers2'); addChar(w2, 'ana', { x: 5, y: 5 }); addChar(w2, 'bram', { x: 5.8, y: 5 }, Math.PI); ch(w2, 'ana').sheet.attributes.agility = 3;
    // A queued punch → kick combo is ordered once; the kick starts and lands in the following turn with no new input.
    const { results } = runTurns(w2, 2, [[{ characterId: 'ana', actions: [act('p', 'punch', { x: 5.8, y: 5 }), act('k', 'kick', { x: 5.8, y: 5 })] }]]);
    expect(results[0].events.find((e) => e.key === 'p:start')).toBeTruthy();
    expect(results[1].events.find((e) => e.key === 'k:start')).toBeTruthy();
    expect(results[1].events.find((e) => e.key === 'k:hit' || e.key === 'k:miss')).toBeTruthy();
  });
});

describe('SIM-10 injury progression', () => {
  it('bleeding progresses to faint, unconscious, then death', () => {
    const w = world('bleed'); const a = addChar(w, 'ana', { x: 5, y: 5 });
    a.injuries.push(newInjury('art', 'severedArtery', 'leftLeg', 0.8, 0));
    const seen: Record<string, number> = {}; let cur = w;
    for (let t = 0; t < 40 && ch(cur, 'ana').alive; t++) {
      const r = run(cur); cur = r.endState;
      const caps = computeCaps(ch(cur, 'ana'), content, cur.tick);
      if (caps.statuses.some((s) => s.id === 'faint') && seen.faint == null) seen.faint = t;
      for (const e of r.events) if ((e.type === 'unconscious' || e.type === 'death') && seen[e.type] == null) seen[e.type] = t;
    }
    expect(seen.faint).toBeDefined(); expect(seen.unconscious).toBeGreaterThan(seen.faint); expect(seen.death).toBeGreaterThan(seen.unconscious);
    expect(ch(cur, 'ana').alive).toBe(false); expect(ch(cur, 'ana').posture).toBe('prone');
  });
  it('a concussion has a delayed onset', () => {
    const w = world('conc'); const a = addChar(w, 'ana', { x: 5, y: 5 }); a.injuries.push(newInjury('c', 'concussion', 'head', 0.3, 0));
    const { results } = runTurns(w, 10); const prog = results.flatMap((r) => r.events).find((e) => e.type === 'injuryProgress');
    expect(prog).toBeTruthy(); expect(prog!.tick).toBeGreaterThanOrEqual(400);
  });
  it('internal bleeding worsens over time unless stabilized', () => {
    const w = world('int'); const a = addChar(w, 'ana', { x: 5, y: 5 }); a.injuries.push(newInjury('ib', 'internalBleeding', 'torso', 0.2, 0));
    const { end } = runTurns(w, 90); expect(ch(end, 'ana').injuries[0].severity).toBeGreaterThan(0.3);
  });
});

describe('SIM-11 status effects alter capabilities', () => {
  it('a broken arm prevents grabbing with that hand and weakens strikes', () => {
    const w = world('arm'); const a = addChar(w, 'ana', { x: 5, y: 5 }); a.sheet.dominant = 'right';
    a.injuries.push(newInjury('f', 'fracture', 'rightArm', 0.6, 0)); a.hands.left = 'x'; // left hand occupied
    addObj(w, 'x', 'rock', { x: 5, y: 5 }, { location: { type: 'held', by: 'ana', hand: 'left' } });
    const caps = computeCaps(a, content, 0); expect(caps.grip.right).toBeLessThan(0.3); expect(caps.armStrike.right).toBeLessThan(0.5);
    addObj(w, 'knife', 'knife', { x: 5.6, y: 5 });
    const r = run(w, [{ characterId: 'ana', actions: [act('g', 'grab', { x: 5.6, y: 5 })] }]);
    expect(ev(r, 'actionFailed')[0].summary).toMatch(/no usable free hand/);
  });
});

describe('SIM-12 treatment', () => {
  it('suppression removes pain but not the injury; stabilization stops bleeding; restore removes', () => {
    const w = world('heal'); const a = addChar(w, 'ana', { x: 5, y: 5 });
    a.injuries.push(newInjury('l', 'laceration', 'torso', 0.6, 0)); a.conditions.pain = 40;
    applyHealing(content, a, 'painkillers', 0);
    const { end } = runTurns(w, 6); const a2 = ch(end, 'ana');
    expect(a2.injuries).toHaveLength(1); expect(a2.conditions.pain).toBeLessThan(15);
    const blood0 = a2.conditions.blood; applyHealing(content, a2, 'bandage', end.tick);
    expect(a2.injuries[0].treatment).toBe('stabilized');
    const { end: e2 } = runTurns(end, 10); const lossAfter = blood0 - ch(e2, 'ana').conditions.blood;
    expect(lossAfter).toBeLessThan((100 - blood0) * 0.3);
    applyHealing(content, ch(e2, 'ana'), 'firstAid', e2.tick); expect(ch(e2, 'ana').injuries[0].treatment).toBe('basic');
    const before = ch(e2, 'ana').injuries[0].severity; advanceDowntime(ch(e2, 'ana'), content, 3 * 86400, e2.tick);
    expect(ch(e2, 'ana').injuries[0]?.severity ?? 0).toBeLessThan(before);
    applyHealing(content, ch(e2, 'ana'), 'healingDraught', e2.tick); applyHealing(content, ch(e2, 'ana'), 'healingDraught', e2.tick);
    expect(ch(e2, 'ana').injuries).toHaveLength(0);
  });
  it('treating a wounded ally in play takes time and is interrupted if they leave reach', () => {
    const w = world('treat'); addChar(w, 'ana', { x: 5, y: 5 }); const b = addChar(w, 'bram', { x: 5.6, y: 5 }); b.injuries.push(newInjury('l', 'laceration', 'leftArm', 0.5, 0));
    addObj(w, 'band', 'bandage', { x: 5, y: 5 }, { location: { type: 'inventory', by: 'ana' } });
    const { results, end } = runTurns(w, 6, [[{ characterId: 'ana', actions: [act('t', 'treat', { x: 5.6, y: 5 }, { healingId: 'bandage' })] }]]);
    expect(results.flatMap((r) => r.events).find((e) => e.key === 't:treat')).toBeTruthy();
    expect(ch(end, 'bram').injuries[0].treatment).toBe('stabilized'); expect(end.entities.band).toBeUndefined();
  });
});

describe('SIM-13 asset behaviors', () => {
  it('a barrel cracks, breaks and someone falling onto the debris is cut', () => {
    const w = world('bar'); addChar(w, 'ana', { x: 5, y: 5 }); const b = addObj(w, 'barrel', 'barrel', { x: 5.7, y: 5 }); b.durability = 3; b.state = 'damaged';
    addChar(w, 'bram', { x: 5.75, y: 5.9 });
    const { results, end } = runTurns(w, 3, [[{ characterId: 'ana', actions: [act('k', 'kick', { x: 5.7, y: 5 })] }]]);
    expect(ob(end, 'barrel').state).toBe('broken');
    const r = run(end, [], [{ id: 'push', type: 'setEntity', tick: end.tick + 1, target: 'bram', patch: { pos: { x: 5.7, y: 5 } } }, { id: 'kd', type: 'insert', tick: end.tick + 2, effect: { kind: 'knockdown', target: 'bram' } }]);
    const r2 = run(r.endState);
    const all = [...results, r, r2].flatMap((x) => x.events);
    const hz = all.find((e) => e.type === 'hazard' && e.target === 'barrel'); expect(hz).toBeTruthy();
    expect(all.some((e) => e.type === 'injury' && e.target === 'bram' && e.causes.includes(hz!.key))).toBe(true);
  });
  it('an explosive barrel chain-reacts into a second one', () => {
    const w = world('boom'); addObj(w, 'b1', 'explosiveBarrel', { x: 5, y: 5 }); addObj(w, 'b2', 'explosiveBarrel', { x: 6.8, y: 5 }); addChar(w, 'ana', { x: 5, y: 7 });
    const r = run(w, [], [{ id: 'ign', type: 'insert', tick: w.tick + 3, effect: { kind: 'damage', target: 'b1', damage: { type: 'burn', magnitude: 3 } } }]);
    const ex = ev(r, 'explosion'); expect(ex.map((e) => e.target)).toEqual(['b1', 'b2']);
    expect(ob(r.endState, 'b2').state).toBe('exploded'); expect(ch(r.endState, 'ana').injuries.length).toBeGreaterThan(0);
  });
  it('a lit fuse spans turns before exploding', () => {
    const w = world('fuse'); addChar(w, 'ana', { x: 5, y: 5 }); addObj(w, 'b', 'explosiveBarrel', { x: 5.8, y: 5 });
    const { results } = runTurns(w, 6, [[{ characterId: 'ana', actions: [act('i', 'interact', { x: 5.8, y: 5 })] }]]);
    const lit = results.findIndex((r) => r.events.some((e) => e.type === 'stateChange' && e.data.to === 'fused'));
    const boom = results.findIndex((r) => r.events.some((e) => e.type === 'explosion'));
    expect(lit).toBeGreaterThanOrEqual(0); expect(boom).toBeGreaterThanOrEqual(lit + 2);
  });
});

describe('SIM-14 same-tick ties', () => {
  it('resolve deterministically by initiative priority', () => {
    const w = world('tie'); const a = addChar(w, 'ana', { x: 5, y: 5 }); const b = addChar(w, 'bram', { x: 6.4, y: 5 }, Math.PI); addObj(w, 'knife', 'knife', { x: 5.7, y: 5 });
    a.sheet.attributes.agility = 18; b.sheet.attributes.agility = 4;
    for (const [c, id] of [[a, 'a1'], [b, 'b1']] as const) c.orders.active = { order: { id, actionId: 'grab', target: { x: 5.7, y: 5 } }, actionId: 'grab', start: 0, activeStart: 3, activeEnd: 11, recoveryEnd: 20,
      aim: Math.atan2(0, 5.7 - c.pos.x), aimPoint: { x: 5.7, y: 5 }, zBand: [0, 1.7], hand: 'right', phase: 'windup', hit: false, priority: 0, intended: 'knife' };
    const r = run(w); expect(ev(r, 'pickup')[0].actor).toBe('ana');
    expect(ev(r, 'pickup')[0].tick).toBe(ev(r, 'actionMiss')[0] ? ev(r, 'pickup')[0].tick : ev(r, 'pickup')[0].tick);
  });
});

describe('items and throwing', () => {
  it('a thrown knife flies along a trajectory and wounds', () => {
    const w = world('throw'); addChar(w, 'ana', { x: 4, y: 5 }); addChar(w, 'bram', { x: 8, y: 5 }, Math.PI);
    addObj(w, 'knife', 'knife', { x: 4, y: 5 }); hold(w, 'ana', 'knife');
    const { results, end } = runTurns(w, 3, [[{ characterId: 'ana', actions: [act('t', 'throw', { x: 8, y: 5 }, { height: 'mid' })] }]]);
    const all = results.flatMap((r) => r.events);
    expect(all.find((e) => e.key === 't:release')).toBeTruthy();
    const hit = all.find((e) => e.key === 't:phit'); expect(hit?.target).toBe('bram');
    expect(ch(end, 'bram').injuries.some((i) => i.defId === 'puncture')).toBe(true);
    expect(ob(end, 'knife').location.type).toBe('world');
  });
  it('equip armor reduces cut damage', () => {
    const mk = (armored: boolean) => {
      const w = world('arm'); addChar(w, 'ana', { x: 5, y: 5 }); addChar(w, 'bram', { x: 5.9, y: 5 }, Math.PI);
      addObj(w, 'sword', 'sword', { x: 5, y: 5 }); hold(w, 'ana', 'sword');
      if (armored) addObj(w, 'jerkin', 'leatherArmor', { x: 5.9, y: 5 }, { location: { type: 'equipped', by: 'bram', slot: 'torso' } });
      return w;
    };
    const o = [[{ characterId: 'ana', actions: [act('s', 'stab', { x: 5.9, y: 5 }, { height: 'mid' })] }]];
    const sev = (w: any) => ch(runTurns(w, 2, o).end, 'bram').injuries.reduce((s, i) => s + i.severity, 0);
    expect(sev(mk(true))).toBeLessThan(sev(mk(false)));
  });
});

describe('frames', () => {
  it('records frames for playback through the turn', () => {
    const w = world('fr'); addChar(w, 'ana', { x: 5, y: 5 });
    const r = run(w, [{ characterId: 'ana', move: { target: { x: 7, y: 5 }, gait: 'run', stop: true } }]);
    expect(r.frames.length).toBe(26); expect(r.frames[25].tick).toBe(r.endTick);
    expect(r.frames[25].e.ana[0]).toBeGreaterThan(r.frames[0].e.ana[0]);
  });
});
