import { coreContent } from '../../src/shared/content/core';
import { simulateTurn } from '../../src/shared/engine/simulate';
import { makeCharacter, makeObject, newWorld } from '../../src/shared/engine/world';
import type { CharacterEntity, Content, Intervention, ObjectEntity, SimResult, TurnOrders, WorldState } from '../../src/shared/types';
import type { Vec2 } from '../../src/shared/math';

export const content: Content = coreContent();

export function world(seed = 'test-seed', w = 20, h = 14): WorldState { return newWorld('w1', 'Test', w, h, seed); }
export function addChar(wd: WorldState, id: string, pos: Vec2, facing = 0, extra: Partial<CharacterEntity> = {}): CharacterEntity {
  const c = makeCharacter(id, id[0].toUpperCase() + id.slice(1), pos, {}, { facing, ...extra }); wd.entities[id] = c; return c;
}
export function addObj(wd: WorldState, id: string, defId: string, pos: Vec2, extra: Partial<ObjectEntity> = {}): ObjectEntity {
  const o = makeObject(content, id, defId, pos, extra); wd.entities[id] = o; return o;
}
export function hold(wd: WorldState, charId: string, itemId: string, hand: 'left' | 'right' = 'right') {
  const c = wd.entities[charId] as CharacterEntity; const o = wd.entities[itemId] as ObjectEntity;
  o.location = { type: 'held', by: charId, hand }; c.hands[hand] = itemId;
}
export function run(wd: WorldState, orders: TurnOrders[] = [], ivs: Intervention[] = [], c: Content = content): SimResult {
  return simulateTurn(wd, orders, c, ivs);
}
/** Run several turns; `ordersByTurn[i]` applies at turn i. */
export function runTurns(wd: WorldState, n: number, ordersByTurn: TurnOrders[][] = []): { results: SimResult[]; end: WorldState } {
  const results: SimResult[] = []; let cur = wd;
  for (let i = 0; i < n; i++) { const r = simulateTurn(cur, ordersByTurn[i] || [], content); results.push(r); cur = r.endState; }
  return { results, end: cur };
}
export const act = (id: string, actionId: string, target?: Vec2, extra: Record<string, any> = {}) => ({ id, actionId, target, ...extra });
export const ev = (r: SimResult, type: string) => r.events.filter((e) => e.type === type);
export const ch = (w: WorldState, id: string) => w.entities[id] as CharacterEntity;
export const ob = (w: WorldState, id: string) => w.entities[id] as ObjectEntity;
export const dump = (r: SimResult) => r.events.map((e) => `${((e.tick - r.startTick) / 100).toFixed(2)}s [${e.type}] ${e.summary}${e.dm ? ' ' + JSON.stringify(e.dm) : ''}`).join('\n');
