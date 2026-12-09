// Calibration probe (QA cycle 1): median time to incapacitation for common duels.
// Run: npx tsx scripts/calibrate-duels.ts
import { world, addChar, addObj, hold, act, ch, content } from '../tests/unit/helpers';
import { simulateTurn } from '../src/shared/engine/simulate';
function duel(label: string, weaponA: string | null, weaponB: string | null, actA: string, actB: string, height: any, seeds = 12) {
  const out: number[] = []; const why: string[] = [];
  for (let s = 0; s < seeds; s++) {
    let w = world(`duel-${label}-${s}`); addChar(w, 'a', { x: 5, y: 5 }); addChar(w, 'b', { x: 5.75, y: 5 }, Math.PI);
    if (weaponA) { addObj(w, 'wa', weaponA, { x: 5, y: 5 }); hold(w, 'a', 'wa'); } if (weaponB) { addObj(w, 'wb', weaponB, { x: 5.75, y: 5 }); hold(w, 'b', 'wb'); }
    let t = 0; let done = '';
    for (; t < 120 && !done; t++) {
      const A = ch(w, 'a'), B = ch(w, 'b');
      const orders: any[] = [];
      if (!A.orders.active && A.orders.queue.length === 0) orders.push({ characterId: 'a', move: { target: B.pos, gait: 'walk', stop: true }, actions: [act(`a${t}`, A.posture === 'prone' ? 'stand' : actA, B.pos, { height })] });
      if (!B.orders.active && B.orders.queue.length === 0) orders.push({ characterId: 'b', move: { target: A.pos, gait: 'walk', stop: true }, actions: [act(`b${t}`, B.posture === 'prone' ? 'stand' : actB, A.pos, { height })] });
      const r = simulateTurn(w, orders, content); w = r.endState;
      for (const id of ['a', 'b']) { const c = ch(w, id); if (!c.alive || !c.conscious) done = `${id} ${!c.alive ? 'dead' : 'KO'} (blood ${Math.round(c.conditions.blood)}, inj ${c.injuries.length})`; }
    }
    out.push(t); why.push(done || 'none');
  }
  out.sort((x, y) => x - y);
  console.log(`${label}: turns to incapacitation median ${out[Math.floor(out.length / 2)]} (min ${out[0]}, max ${out[out.length - 1]}) =`, (out[Math.floor(out.length / 2)] * 0.5).toFixed(1) + 's', why.slice(0, 4).join(' | '));
}
duel('fists high', null, null, 'punch', 'punch', 'high');
duel('fists mid', null, null, 'punch', 'punch', 'mid');
duel('sword vs knife', 'sword', 'knife', 'swing', 'stab', 'mid');
duel('knife vs knife', 'knife', 'knife', 'stab', 'stab', 'mid');
duel('club vs fists', 'club', null, 'swing', 'punch', 'high');
