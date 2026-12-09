// Input validation & sanitisation shared by server (authoritative) and client (early feedback).
import type { ActionOrder, Content, Intervention, MoveOrder, TurnOrders, WorldState, CharacterEntity, BodyLoc, InsertEffect, EntityPatch } from './types';
import { BODY_LOCS } from './types';
import { isChar, isObj } from './engine/world';

/** Own-property lookup: user-supplied ids must never resolve to Object.prototype members ("__proto__", "constructor"…). */
export const has = (rec: Record<string, any> | undefined, k: any): boolean => !!rec && typeof k === 'string' && Object.prototype.hasOwnProperty.call(rec, k);
export class ValidationError extends Error { constructor(msg: string) { super(msg); this.name = 'ValidationError'; } }
const fail = (m: string): never => { throw new ValidationError(m); };
export const num = (x: any, lo = -1e6, hi = 1e6, name = 'number'): number => {
  const n = Number(x); if (!Number.isFinite(n)) fail(`${name} must be a finite number`); return Math.min(hi, Math.max(lo, n));
};
export const str = (x: any, max = 200, name = 'string'): string => { if (typeof x !== 'string') fail(`${name} must be text`); if (x.length > max) fail(`${name} too long`); return x; };
const vec = (p: any, w: WorldState, name = 'point') => { if (!p || typeof p !== 'object') fail(`${name} required`); return { x: num(p.x, 0, w.bounds.w, name), y: num(p.y, 0, w.bounds.h, name) }; };

/** Sanitise a player's (or DM's) orders for one character. Server assigns order ids. */
export function sanitizeOrders(raw: any, w: WorldState, content: Content, idPrefix: string): TurnOrders {
  if (!raw || typeof raw !== 'object') fail('orders must be an object');
  const characterId = str(raw.characterId, 80, 'characterId');
  const c = has(w.entities, characterId) ? w.entities[characterId] : undefined; if (!isChar(c) || c.removed) fail('unknown character');
  const ch = c as CharacterEntity;
  const out: TurnOrders = { characterId };
  if (raw.move === 'stop' || raw.move === 'keep') out.move = raw.move;
  else if (raw.move != null) {
    const m = raw.move; const gait = ['walk', 'run', 'sprint'].includes(m.gait) ? m.gait : 'run';
    out.move = { target: vec(m.target, w, 'move target'), gait, stop: m.stop !== false } as MoveOrder;
  }
  if (raw.actions != null) {
    if (!Array.isArray(raw.actions)) fail('actions must be a list');
    if (raw.actions.length > 6) fail('at most 6 queued actions');
    out.actions = raw.actions.map((a: any, i: number): ActionOrder => {
      const actionId = str(a?.actionId, 80, 'actionId'); if (!has(content.actions, actionId)) fail(`unknown action ${actionId}`); const def = content.actions[actionId];
      if (def.ability && !(ch.sheet.abilities || []).includes(actionId)) fail(`${ch.name} does not have the ability ${def.name}`);
      const o: ActionOrder = { id: `${idPrefix}.${i}`, actionId };
      if (a.target != null) o.target = vec(a.target, w, 'action target');
      if (a.height != null) o.height = ['low', 'mid', 'high'].includes(a.height) ? a.height : num(a.height, 0, 3, 'height');
      if (a.hand != null) { if (!['left', 'right'].includes(a.hand)) fail('hand must be left or right'); o.hand = a.hand; }
      if (a.itemId != null) {
        const iid = str(a.itemId, 80, 'itemId'); const it = has(w.entities, iid) ? w.entities[iid] : undefined;
        if (!isObj(it) || it.removed || it.location.type === 'world' || (it.location as any).by !== characterId) fail('item is not carried by this character');
        o.itemId = a.itemId;
      }
      if (a.healingId != null) { if (!has(content.healing, a.healingId)) fail('unknown healing method'); o.healingId = a.healingId; }
      return o;
    });
  }
  if (raw.cancelActive) out.cancelActive = true;
  return out;
}

const EFFECT_KINDS = ['injure', 'damage', 'incapacitate', 'knockdown', 'impulse', 'setState', 'trigger', 'spawn', 'remove', 'status', 'kill', 'narrate'];
export function sanitizeIntervention(raw: any, w: WorldState, content: Content, startTick: number, endTick: number, id: string): Intervention {
  if (!raw || typeof raw !== 'object') fail('intervention required');
  const tick = () => Math.round(num(raw.tick ?? startTick, startTick, endTick - 1, 'tick'));
  const ent = (x: any) => { const id = str(x, 80, 'target'); if (!has(w.entities, id)) fail('unknown target'); return id; };
  const note = raw.note != null ? str(raw.note, 300, 'note') : undefined;
  switch (raw.type) {
    case 'suppress': return { id, type: 'suppress', eventKey: str(raw.eventKey, 300, 'eventKey'), note };
    case 'modify': {
      const ch = raw.changes; if (!ch || typeof ch !== 'object') fail('changes required');
      const allowed: Record<string, (v: any) => any> = {
        severity: (v) => num(v, 0, 1, 'severity'), forceMult: (v) => num(v, 0, 5, 'forceMult'), magnitude: (v) => num(v, 0, 100, 'magnitude'),
        location: (v) => { if (!BODY_LOCS.includes(v)) fail('bad location'); return v; }, injury: (v) => { if (!has(content.injuries, v)) fail('unknown injury'); return v; },
        knockdown: (v) => (v === null ? null : !!v), success: (v) => !!v, to: (v) => str(v, 60, 'state'), radius: (v) => num(v, 0, 20, 'radius'),
        durationS: (v) => num(v, 0, 3600, 'duration'), intensity: (v) => num(v, 0, 5, 'intensity'), amount: (v) => num(v, 0, 1000, 'amount'), impulse: (v) => num(v, 0, 5000, 'impulse'),
      };
      const changes: Record<string, any> = {};
      for (const [k, v] of Object.entries(ch)) { if (!has(allowed, k)) fail(`cannot modify ${k}`); changes[k] = allowed[k](v); }
      return { id, type: 'modify', eventKey: str(raw.eventKey, 300, 'eventKey'), changes, note };
    }
    case 'insert': {
      const e = raw.effect || {}; if (!EFFECT_KINDS.includes(e.kind)) fail('unknown effect kind');
      let effect: InsertEffect;
      switch (e.kind) {
        case 'injure': if (!has(content.injuries, e.injury)) fail('unknown injury'); if (!BODY_LOCS.includes(e.location)) fail('bad location');
          effect = { kind: 'injure', target: ent(e.target), injury: e.injury, location: e.location as BodyLoc, severity: num(e.severity, 0.01, 1, 'severity') }; break;
        case 'damage': effect = { kind: 'damage', target: ent(e.target), damage: { type: str(e.damage?.type ?? 'blunt', 30, 'type'), magnitude: num(e.damage?.magnitude, 0, 50, 'magnitude'), location: e.damage?.location } }; break;
        case 'impulse': effect = { kind: 'impulse', target: ent(e.target), vec: { x: num(e.vec?.x, -30, 30), y: num(e.vec?.y, -30, 30) } }; break;
        case 'setState': effect = { kind: 'setState', target: ent(e.target), state: str(e.state, 60, 'state') }; break;
        case 'trigger': effect = { kind: 'trigger', target: ent(e.target), behavior: Math.round(num(e.behavior, 0, 100)) }; break;
        case 'spawn': if (!has(content.objects, e.assetId)) fail('unknown asset'); effect = { kind: 'spawn', assetId: e.assetId, pos: vec(e.pos, w) }; break;
        case 'status': if (!has(content.statuses, e.statusId)) fail('unknown status'); effect = { kind: 'status', target: ent(e.target), statusId: e.statusId, durationS: num(e.durationS, 0.1, 3600), intensity: num(e.intensity ?? 1, 0, 5) }; break;
        case 'narrate': effect = { kind: 'narrate', text: str(e.text, 500, 'text') }; break;
        default: effect = { kind: e.kind, target: ent(e.target) } as InsertEffect;
      }
      return { id, type: 'insert', tick: tick(), effect, note };
    }
    case 'setEntity': {
      const p = raw.patch || {}; const patch: EntityPatch = {};
      if (p.pos) patch.pos = vec(p.pos, w); if (p.vel) patch.vel = { x: num(p.vel.x, -30, 30), y: num(p.vel.y, -30, 30) };
      if (p.facing != null) patch.facing = num(p.facing, -10, 10);
      if (p.posture) { if (!['standing', 'crouching', 'prone', 'falling'].includes(p.posture)) fail('bad posture'); patch.posture = p.posture; }
      if (p.conditions) { patch.conditions = {}; for (const k of ['consciousness', 'blood', 'stamina', 'pain', 'balance'] as const) if (p.conditions[k] != null) (patch.conditions as any)[k] = num(p.conditions[k], -200, 100, k); }
      if (p.state) patch.state = str(p.state, 60, 'state'); if (p.durability != null) patch.durability = num(p.durability, 0, 10000);
      if (p.hidden != null) patch.hidden = !!p.hidden; if (p.clearOrders) patch.clearOrders = true;
      return { id, type: 'setEntity', tick: tick(), target: ent(raw.target), patch, note };
    }
  }
  return fail('unknown intervention type');
}

// ---------------------------------------------------------------- asset validation
export const ASSET_KINDS = ['object', 'terrain', 'injury', 'status', 'healing', 'ability', 'characterTemplate', 'skin', 'vfx', 'sfx', 'map'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_CATEGORIES: Record<AssetKind, string[]> = {
  object: ['Items & equipment', 'Weapons', 'Armor', 'Consumables', 'Environmental objects', 'Furniture', 'Obstacles', 'Traps', 'Hazards'],
  terrain: ['Terrain'], injury: ['Injuries'], status: ['Status effects'], healing: ['Healing methods'], ability: ['Abilities & actions'],
  characterTemplate: ['Character templates'], skin: ['Player token skins', 'NPC token skins'], vfx: ['Visual effects'], sfx: ['Sound effects'], map: ['Maps & encounters'],
};

/** Light structural validation that keeps the engine safe from malformed campaign data. Returns a normalised copy. */
export function validateAssetData(kind: AssetKind, data: any): any {
  if (!data || typeof data !== 'object') fail('asset data must be an object');
  const json = JSON.stringify(data); if (json.length > 1_500_000) fail('asset too large (max ~1.5 MB including images)');
  const d = structuredClone(data);
  const shape = (s: any, name: string) => {
    if (!s || (s.type !== 'circle' && s.type !== 'rect')) fail(`${name}: shape must be circle or rect`);
    if (s.type === 'circle') s.r = num(s.r, 0.01, 20, `${name} radius`); else { s.w = num(s.w, 0.01, 50, `${name} width`); s.h = num(s.h, 0.01, 50, `${name} depth`); }
  };
  switch (kind) {
    case 'object':
      shape(d.shape, 'object'); d.height = num(d.height ?? 1, 0, 50, 'height'); d.mass = num(d.mass ?? 10, 0.01, 1e6, 'mass');
      d.durability = num(d.durability ?? 10, 0, 1e6, 'durability'); d.solid = !!d.solid; d.appearance = d.appearance || {};
      if (d.states != null) { if (!Array.isArray(d.states)) fail('states must be a list'); const ids = new Set(); for (const s of d.states) { str(s.id, 60, 'state id'); if (ids.has(s.id)) fail(`duplicate state ${s.id}`); ids.add(s.id); if (s.shape) shape(s.shape, `state ${s.id}`); } }
      if (d.behaviors != null) {
        if (!Array.isArray(d.behaviors)) fail('behaviors must be a list');
        const trig = ['damaged', 'durabilityBelow', 'stateEnter', 'contact', 'fallOnto', 'enterArea', 'interact', 'timer'];
        const effs = ['setState', 'damageSelf', 'spawn', 'remove', 'explode', 'injure', 'applyStatus', 'impulse', 'vfx', 'sfx'];
        for (const b of d.behaviors) {
          if (!b?.trigger || !trig.includes(b.trigger.type)) fail(`behavior "${b?.name || '?'}": unknown trigger`);
          if (b.trigger.type === 'timer') b.trigger.afterS = num(b.trigger.afterS, 0.01, 86400, 'timer');
          if (!Array.isArray(b.effects)) fail('behavior effects must be a list');
          for (const e of b.effects) { if (!effs.includes(e?.type)) fail(`behavior "${b.name || '?'}": unknown effect ${e?.type}`); if (e.delayS != null) e.delayS = num(e.delayS, 0, 3600, 'delay'); if (e.type === 'explode') { e.radius = num(e.radius, 0.1, 30, 'radius'); e.magnitude = num(e.magnitude, 0, 100, 'magnitude'); } if (e.type === 'spawn') e.count = Math.round(num(e.count ?? 1, 1, 20, 'count')); }
          if (b.effects.length > 20) fail('too many effects');
        }
      }
      if (d.weapon) { d.weapon.damageMult = num(d.weapon.damageMult ?? 1, 0, 20); d.weapon.reach = num(d.weapon.reach ?? 0, 0, 5); d.weapon.speedMult = num(d.weapon.speedMult ?? 1, 0.2, 5); if (!Array.isArray(d.weapon.actions)) d.weapon.actions = []; }
      break;
    case 'terrain': d.friction = num(d.friction ?? 0.8, 0, 2, 'friction'); d.appearance = d.appearance || {}; break;
    case 'injury': if (!Array.isArray(d.tags)) d.tags = []; str(d.name ?? '', 80, 'name'); break;
    case 'status': d.modifiers = d.modifiers || {}; for (const [k, v] of Object.entries(d.modifiers)) if (typeof v === 'number') d.modifiers[k] = num(v, -10, 10, k); break;
    case 'healing': d.durationS = num(d.durationS ?? 1, 0, 86400, 'duration'); if (!Array.isArray(d.effects)) fail('healing effects must be a list'); break;
    case 'ability': {
      const kinds = ['strike', 'grab', 'tackle', 'push', 'throw', 'drop', 'posture', 'treat', 'use', 'equip', 'unequip', 'give', 'interact', 'wait', 'guard', 'projectile', 'stow', 'draw'];
      if (!kinds.includes(d.kind)) fail('unknown action kind'); d.timing = d.timing || {};
      for (const k of ['windup', 'active', 'recovery']) d.timing[k] = num(d.timing[k] ?? 0.1, 0, 60, k);
      if (!d.volume || !['box', 'arc', 'circle', 'body', 'projectile', 'none'].includes(d.volume.shape)) fail('volume shape required');
      d.reach = num(d.reach ?? 1, 0, 100, 'reach'); break;
    }
    case 'characterTemplate': d.attributes = d.attributes || {}; d.body = d.body || {}; d.movement = d.movement || {}; break;
    case 'skin': d.appearance = d.appearance || {}; break;
    case 'vfx': if (!['burst', 'ring', 'sparks', 'smoke', 'splinters', 'flash'].includes(d.preset)) fail('unknown vfx preset'); break;
    case 'sfx': if (!['thud', 'crack', 'boom', 'swish', 'clang', 'splash', 'tone'].includes(d.preset)) fail('unknown sfx preset'); break;
    case 'map': d.bounds = { w: num(d.bounds?.w ?? 20, 4, 200, 'width'), h: num(d.bounds?.h ?? 14, 4, 200, 'height') }; if (!Array.isArray(d.objects)) d.objects = []; if (!Array.isArray(d.terrain)) d.terrain = []; if (d.objects.length > 2000) fail('too many objects'); break;
  }
  return d;
}
