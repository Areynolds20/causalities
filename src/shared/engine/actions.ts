// Action catalogue, requirements, timing and interaction volumes.
import { add, clamp, dist, fromAngle, len, rectPoly, sectorPoly, sub, angleOf, type Vec2, type WShape } from '../math';
import type { ActionDef, ActionOrder, CharacterEntity, Content, Hand, HeightSpec, ObjectEntity, WeaponDef, WorldState } from '../types';
import { HEIGHT_BANDS, TICK_S } from './constants';
import type { Caps } from './physiology';
import { charHeight, charRadius, heldItem, isObj, objectDef } from './world';

export interface WeaponUse { item: ObjectEntity; weapon: WeaponDef; hand: Hand }

export function zBand(def: ActionDef, c: CharacterEntity, height?: HeightSpec): [number, number] {
  const scaleH = charHeight(c) / 1.8;
  if (def.kind === 'grab' || def.kind === 'treat' || def.kind === 'interact' || def.kind === 'give') return [0, Math.max(0.6, charHeight(c) * 0.95)];
  if (def.kind === 'tackle') return [0, charHeight(c)];
  const h = height ?? def.defaultHeight ?? 'mid';
  if (typeof h === 'number') return [Math.max(0, h - 0.2), h + 0.2];
  const allowed = def.heights && def.heights.length ? def.heights : ['low', 'mid', 'high'];
  const name = allowed.includes(h) ? h : allowed[0];
  const [lo, hi] = HEIGHT_BANDS[name]; return [lo * scaleH, hi * scaleH];
}

export function weaponUse(world: WorldState, content: Content, c: CharacterEntity, actionId: string, order?: ActionOrder): WeaponUse | null {
  const hands: Hand[] = order?.hand ? [order.hand] : [c.sheet.dominant || 'right', c.sheet.dominant === 'left' ? 'right' : 'left'];
  for (const h of hands) {
    const it = heldItem(world, c, h); if (!it) continue;
    if (order?.itemId && it.id !== order.itemId) continue;
    const w = objectDef(content, it.defId).weapon; if (w && w.actions.includes(actionId)) return { item: it, weapon: w, hand: h };
  }
  return null;
}

export interface Availability { ok: boolean; reason?: string; hand?: Hand | null; item?: ObjectEntity | null; weapon?: WeaponUse | null }

/** Check whether character c can start this action now (used at start time and for UI). */
export function checkRequirements(world: WorldState, content: Content, c: CharacterEntity, actionId: string, order: ActionOrder | undefined, caps: Caps): Availability {
  const def = content.actions[actionId];
  if (!def) return { ok: false, reason: 'unknown action' };
  if (!c.alive) return { ok: false, reason: 'dead' };
  if (!c.conscious || !caps.canAct) return { ok: false, reason: 'incapacitated' };
  if (c.posture === 'falling') return { ok: false, reason: 'falling' };
  const req = def.requires || {};
  if (req.postures && !req.postures.includes(c.posture)) return { ok: false, reason: `must be ${req.postures.join(' or ')}` };
  let hand: Hand | null = null, item: ObjectEntity | null = null, weapon: WeaponUse | null = null;
  if (req.freeHand) {
    const pref = order?.hand;
    const candidates: Hand[] = pref ? [pref] : [c.sheet.dominant || 'right', c.sheet.dominant === 'left' ? 'right' : 'left'];
    hand = candidates.find((h) => !c.hands[h] && caps.grip[h] > 0.25) || null;
    if (!hand) return { ok: false, reason: 'no usable free hand' };
  }
  if (req.weaponAction) {
    weapon = weaponUse(world, content, c, actionId, order);
    if (!weapon) return { ok: false, reason: 'needs a suitable weapon in hand' };
    if (caps.grip[weapon.hand] < 0.2) return { ok: false, reason: 'cannot grip weapon' };
    hand = weapon.hand; item = weapon.item;
  }
  if (req.heldItem) {
    const hands: Hand[] = order?.hand ? [order.hand] : ['right', 'left'];
    for (const h of hands) { const it = heldItem(world, c, h); if (it && (!order?.itemId || it.id === order.itemId)) { hand = h; item = it; break; } }
    if (!item) return { ok: false, reason: 'not holding that item' };
  }
  if (def.kind === 'draw') {
    const it = order?.itemId ? world.entities[order.itemId] : null;
    if (!isObj(it) || it.location.type !== 'inventory' || it.location.by !== c.id) return { ok: false, reason: 'item not in inventory' };
    item = it;
  }
  if (def.kind === 'equip') {
    const it = order?.itemId ? world.entities[order.itemId] : null;
    if (!isObj(it) || !objectDef(content, it.defId).armor || !['held', 'inventory'].includes(it.location.type) || (it.location as any).by !== c.id) return { ok: false, reason: 'needs carried armor' };
    item = it;
  }
  if (def.kind === 'unequip') {
    const it = order?.itemId ? world.entities[order.itemId] : null;
    if (!isObj(it) || it.location.type !== 'equipped' || it.location.by !== c.id) return { ok: false, reason: 'not wearing that' };
    item = it;
  }
  if (def.kind === 'use') {
    if (!item || !objectDef(content, item.defId).consumable) return { ok: false, reason: 'not a usable item' };
  }
  if (def.kind === 'throw' && item) {
    const d = objectDef(content, item.defId); if (d.mass > 12) return { ok: false, reason: 'too heavy to throw' };
  }
  if (def.kind === 'treat') {
    const hid = order?.healingId || def.healingId; const h = hid ? content.healing[hid] : null;
    if (!h) return { ok: false, reason: 'choose a healing method' };
    if (h.consumesItem) {
      const has = Object.values(world.entities).some((e) => isObj(e) && !e.removed && e.defId === h.consumesItem && e.location.type !== 'world' && (e.location as any).by === c.id);
      if (!has) return { ok: false, reason: `needs ${content.objects[h.consumesItem]?.name || h.consumesItem}` };
    }
  }
  if (def.kind === 'posture') {
    if (def.posture === c.posture) return { ok: false, reason: `already ${c.posture}` };
  }
  if (def.kind === 'projectile' && !def.projectile) return { ok: false, reason: 'ability has no projectile' };
  if (def.staminaCost && c.conditions.stamina < def.staminaCost * 0.5) return { ok: false, reason: 'too exhausted' };
  return { ok: true, hand, item, weapon };
}

export function actionTiming(def: ActionDef, c: CharacterEntity, caps: Caps, weapon: WeaponUse | null, healingDuration?: number) {
  const speed = Math.max(0.2, caps.actionSpeedMult);
  const wm = weapon ? weapon.weapon.speedMult : 1;
  let windup = def.timing.windup * wm / speed;
  if (def.kind === 'treat' || def.kind === 'use') windup = (healingDuration ?? def.timing.windup) / speed;
  if (def.kind === 'posture' && def.posture === 'standing' && c.posture === 'prone') windup = 0.9 / speed;
  const t = (s: number) => Math.max(1, Math.round(s / TICK_S));
  return { windup: t(windup), active: def.timing.active > 0 ? t(def.timing.active) : 0, recovery: def.timing.recovery > 0 ? t(def.timing.recovery * wm / speed) : 0 };
}

export function effectiveReach(def: ActionDef, weapon: WeaponUse | null): number {
  if (def.volume.shape === 'box') return def.volume.far + (weapon ? weapon.weapon.reach : 0);
  if (def.volume.shape === 'arc') return def.volume.radius + (weapon ? weapon.weapon.reach : 0);
  return def.reach;
}

/** Clamp a target point to within reach of origin. */
export function clampTarget(origin: Vec2, target: Vec2, reach: number): Vec2 {
  const d = sub(target, origin); const l = len(d); return l <= reach ? target : add(origin, fromAngle(angleOf(d), reach));
}

/**
 * World-space interaction volume. For arcs, `from`/`to` (0..1) select the swept slice.
 * Arcs sweep from the weapon hand's side across the aim.
 */
export function volumeShape(def: ActionDef, c: CharacterEntity, aim: number, aimPoint: Vec2, weapon: WeaponUse | null, hand: Hand | null, from = 0, to = 1): WShape | null {
  const vol = def.volume; const o = c.pos;
  if (vol.shape === 'box') {
    const far = vol.far + (weapon ? weapon.weapon.reach : 0); const near = vol.near;
    const center = add(o, fromAngle(aim, (near + far) / 2));
    return { kind: 'poly', pts: rectPoly(center, far - near, vol.width, aim) };
  }
  if (vol.shape === 'arc') {
    const r = vol.radius + (weapon ? weapon.weapon.reach : 0); const half = (vol.arcDeg * Math.PI) / 360;
    const sgn = hand === 'left' ? -1 : 1; // right hand sweeps from +half (left side) to -half
    const a0 = aim + sgn * half, a1 = aim - sgn * half;
    const s0 = a0 + (a1 - a0) * from, s1 = a0 + (a1 - a0) * to;
    return { kind: 'poly', pts: sectorPoly(o, r, Math.min(s0, s1), Math.max(s0, s1), to - from > 0.5 ? 10 : 3) };
  }
  if (vol.shape === 'circle') return { kind: 'circle', c: clampTarget(o, aimPoint, def.reach), r: vol.radius };
  if (vol.shape === 'body') return { kind: 'circle', c: o, r: charRadius(c) + 0.06 };
  return null;
}

export function describeOrder(content: Content, o: ActionOrder): string {
  const d = content.actions[o.actionId]; const h = typeof o.height === 'string' ? ` (${o.height})` : typeof o.height === 'number' ? ` (${o.height.toFixed(1)} m)` : '';
  return `${d?.name || o.actionId}${h}`;
}

export function withinReach(c: CharacterEntity, p: Vec2, reach: number) { return dist(c.pos, p) <= reach + 1e-6; }
export { clamp };
