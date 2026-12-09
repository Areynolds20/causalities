// World/entity helpers shared by the engine and UI.
import { add, fromAngle, rectPoly, type Vec2, type WShape } from '../math';
import type {
  CharacterEntity, CharacterSheet, Conditions, Content, Entity, Hand, ObjectDef, ObjectEntity, ObjectStateDef, ShapeDef, WorldState,
} from '../types';
import { POSTURE_HEIGHT, POSTURE_RADIUS_MULT } from './constants';

export const cloneWorld = (w: WorldState): WorldState => structuredClone(w);
export const isChar = (e: Entity | undefined | null): e is CharacterEntity => !!e && e.kind === 'character';
export const isObj = (e: Entity | undefined | null): e is ObjectEntity => !!e && e.kind === 'object';

export function sortedIds(w: WorldState): string[] { return Object.keys(w.entities).sort(); }
export function liveEntities(w: WorldState): Entity[] { return sortedIds(w).map((id) => w.entities[id]).filter((e) => !e.removed); }
export function characters(w: WorldState): CharacterEntity[] { return liveEntities(w).filter(isChar); }
export function objects(w: WorldState): ObjectEntity[] { return liveEntities(w).filter(isObj); }

export const DEFAULT_SHEET = (): CharacterSheet => ({
  attributes: { strength: 10, agility: 10, toughness: 10, willpower: 10 }, skills: {},
  body: { radius: 0.3, height: 1.8, mass: 75 }, movement: { accel: 8, brake: 12, walk: 1.6, run: 4.2, sprint: 7 },
  appearance: { color: '#3a7bd5', glyph: '' }, abilities: [], dominant: 'right',
});
export const FULL_CONDITIONS = (): Conditions => ({ consciousness: 100, blood: 100, stamina: 100, pain: 0, balance: 100 });

export function makeCharacter(id: string, name: string, pos: Vec2, sheet: Partial<CharacterSheet> = {}, extra: Partial<CharacterEntity> = {}): CharacterEntity {
  const base = DEFAULT_SHEET();
  const s: CharacterSheet = { ...base, ...sheet, attributes: { ...base.attributes, ...(sheet.attributes || {}) }, body: { ...base.body, ...(sheet.body || {}) },
    movement: { ...base.movement, ...(sheet.movement || {}) }, appearance: { ...base.appearance, ...(sheet.appearance || {}) } };
  return {
    id, kind: 'character', name, pos: { ...pos }, vel: { x: 0, y: 0 }, z: 0, vz: 0, facing: 0, controller: { type: 'npc' },
    sheet: s, posture: 'standing', conditions: FULL_CONDITIONS(), injuries: [], timedStatuses: [], hands: { left: null, right: null },
    orders: { move: null, queue: [], active: null }, alive: true, conscious: true, ...extra,
  };
}

export function objectDef(content: Content, defId: string): ObjectDef & { name: string } {
  const d = content.objects[defId];
  if (d) return d;
  return { name: `Missing asset (${defId})`, shape: { type: 'circle', r: 0.3 }, height: 0.5, mass: 20, solid: true, durability: 10, appearance: { color: '#ff00ff', glyph: '?' } };
}
export function stateDef(def: ObjectDef, state: string): ObjectStateDef | undefined { return def.states?.find((s) => s.id === state); }

/** Resolved physical properties of an object in its current state. */
export function objectProps(content: Content, o: ObjectEntity) {
  const def = objectDef(content, o.defId); const st = stateDef(def, o.state);
  return {
    def, st, shape: (st?.shape || def.shape) as ShapeDef, height: st?.height ?? def.height, solid: st?.solid ?? def.solid,
    hazard: st?.hazard, friction: st?.friction, appearance: { ...def.appearance, ...(st?.appearance || {}) },
    fixed: !!def.fixed || def.mass >= 1000, mass: def.mass,
  };
}

export function makeObject(content: Content, id: string, defId: string, pos: Vec2, extra: Partial<ObjectEntity> = {}): ObjectEntity {
  const def = objectDef(content, defId);
  return {
    id, kind: 'object', name: def.name, defId, pos: { ...pos }, vel: { x: 0, y: 0 }, z: 0, vz: 0, facing: 0, rot: 0,
    state: def.initialState || 'default', durability: def.durability, location: { type: 'world' }, timers: [],
    hidden: !!def.hiddenByDefault, ...extra,
  };
}

export function charHeight(c: CharacterEntity): number { return c.sheet.body.height * (POSTURE_HEIGHT[c.posture] ?? 1); }
export function charRadius(c: CharacterEntity): number { return c.sheet.body.radius * (POSTURE_RADIUS_MULT[c.posture] ?? 1); }

/** World-space footprint of an entity (only meaningful for world-located entities). */
export function footprint(content: Content, e: Entity): WShape {
  if (isChar(e)) return { kind: 'circle', c: e.pos, r: charRadius(e) };
  const p = objectProps(content, e);
  if (p.shape.type === 'circle') return { kind: 'circle', c: e.pos, r: p.shape.r };
  return { kind: 'poly', pts: rectPoly(e.pos, p.shape.w, p.shape.h, e.rot) };
}
/** Bounding radius for dynamic-object physics (documented simplification). */
export function boundRadius(content: Content, e: Entity): number {
  if (isChar(e)) return charRadius(e);
  const s = objectProps(content, e).shape; return s.type === 'circle' ? s.r : Math.hypot(s.w, s.h) / 2;
}
export function entityHeight(content: Content, e: Entity): number { return isChar(e) ? charHeight(e) : objectProps(content, e).height; }

export function inWorld(e: Entity): boolean { return !e.removed && (isChar(e) || e.location.type === 'world'); }

/** Items carried by a character (held, inventory, equipped). */
export function carriedItems(w: WorldState, charId: string): ObjectEntity[] {
  return objects(w).filter((o) => o.location.type !== 'world' && (o.location as any).by === charId);
}
export function heldItem(w: WorldState, c: CharacterEntity, hand: Hand): ObjectEntity | null {
  const id = c.hands[hand]; const o = id ? w.entities[id] : null; return isObj(o) && !o.removed ? o : null;
}
export function freeHand(c: CharacterEntity, prefer?: Hand): Hand | null {
  const order: Hand[] = prefer ? [prefer, prefer === 'left' ? 'right' : 'left'] : [c.sheet.dominant || 'right', c.sheet.dominant === 'left' ? 'right' : 'left'];
  for (const h of order) if (!c.hands[h]) return h; return null;
}
export function handOf(c: CharacterEntity, itemId: string): Hand | null {
  return c.hands.left === itemId ? 'left' : c.hands.right === itemId ? 'right' : null;
}

/** Keep carried item positions attached to their carrier. */
export function syncCarried(w: WorldState) {
  for (const o of objects(w)) {
    if (o.location.type === 'world') continue;
    const by = w.entities[(o.location as any).by];
    if (!by || by.removed) { o.location = { type: 'world' }; continue; }
    const side = o.location.type === 'held' ? (o.location.hand === 'left' ? 1 : -1) : 0;
    o.pos = add(by.pos, fromAngle(by.facing + side * 0.9, o.location.type === 'held' ? 0.28 : 0));
    o.vel = { ...by.vel };
  }
}

export function setItemWorld(w: WorldState, o: ObjectEntity, pos: Vec2) {
  releaseFromHolder(w, o); o.location = { type: 'world' }; o.pos = { ...pos };
}
export function releaseFromHolder(w: WorldState, o: ObjectEntity) {
  const loc = o.location;
  if (loc.type === 'held') { const c = w.entities[loc.by]; if (isChar(c) && c.hands[loc.hand] === o.id) c.hands[loc.hand] = null; }
}
export function putInHand(w: WorldState, c: CharacterEntity, o: ObjectEntity, hand: Hand) {
  releaseFromHolder(w, o); o.location = { type: 'held', by: c.id, hand }; c.hands[hand] = o.id; o.vel = { x: 0, y: 0 }; o.z = 0; o.vz = 0; o.airborne = undefined;
}

export function terrainAt(w: WorldState, p: Vec2) {
  // Later regions override earlier ones.
  let found = null as null | WorldState['terrain'][number];
  for (const t of w.terrain) {
    const s = t.shape;
    const inside = s.type === 'rect' ? p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h : pointInPolySimple(p, s.pts);
    if (inside) found = t;
  }
  return found;
}
function pointInPolySimple(p: Vec2, pts: Vec2[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

/** Effective surface friction under a point: terrain region, overridden by friction-bearing non-solid objects. */
export function frictionAt(w: WorldState, content: Content, p: Vec2): number {
  let f = terrainAt(w, p)?.friction ?? w.defaultFriction;
  for (const o of objects(w)) {
    if (o.location.type !== 'world') continue;
    const pr = objectProps(content, o); if (pr.solid || pr.friction == null) continue;
    const fp = footprint(content, o);
    const inside = fp.kind === 'circle' ? Math.hypot(p.x - fp.c.x, p.y - fp.c.y) <= fp.r : pointInPolySimple(p, fp.pts);
    if (inside) f = Math.min(f, pr.friction);
  }
  return f;
}

export function newWorld(id: string, name: string, w = 24, h = 16, seed = 'seed'): WorldState {
  return { id, name, tick: 0, turn: 1, seed, bounds: { w, h }, defaultFriction: 0.8, terrain: [], entities: {} };
}

/** Physical bounds walls are enforced by the engine (characters cannot leave the map). */
export function clampToBounds(w: WorldState, p: Vec2, r: number): { p: Vec2; nx: number; ny: number } {
  let nx = 0, ny = 0; const q = { ...p };
  if (q.x < r) { q.x = r; nx = 1; } else if (q.x > w.bounds.w - r) { q.x = w.bounds.w - r; nx = -1; }
  if (q.y < r) { q.y = r; ny = 1; } else if (q.y > w.bounds.h - r) { q.y = w.bounds.h - r; ny = -1; }
  return { p: q, nx, ny };
}
