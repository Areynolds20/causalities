// The causal simulation engine. Pure and deterministic: (start state, orders, content, interventions) -> timeline.
import {
  add, angleOf, circleCircleContact, circlePolyContact, clamp, dist, dot, fromAngle, len, norm, round, scale, shapesOverlap, sub, v,
  intervalOverlap, type Vec2, type WShape,
} from '../math';
import { hashId, keyedRandom } from '../rng';
import type {
  ActionDef, ActionOrder, ActiveAction, BehaviorDef, BodyLoc, CharacterEntity, Content, EffectDef, Entity, Frame, InsertEffect,
  Intervention, ObjectEntity, SimEvent, SimResult, TurnOrders, WorldState, Hand,
} from '../types';
import { checkRequirements, actionTiming, clampTarget, effectiveReach, volumeShape, weaponUse, zBand, type WeaponUse } from './actions';
import { hitLocation, mitigate, planInjuries, resolveLocationSpec } from './combat';
import { FRAME_EVERY, GRAVITY, MAX_EVENTS_PER_TURN, PHYS_EVERY, POSTURE_CODE, TICKS_PER_TURN, TICK_S, severityLabel } from './constants';
import { applyHealing } from './healing';
import { moveParams, stepMovement, turnToward } from './movement';
import { computeCaps, locName, newInjury, updatePhysiology, type Caps } from './physiology';
import {
  boundRadius, charHeight, charRadius, clampToBounds, cloneWorld, entityHeight, footprint, freeHand, frictionAt, handOf, heldItem, isChar, isObj,
  makeObject, objectDef, objectProps, putInHand, releaseFromHolder, setItemWorld, sortedIds, syncCarried, terrainAt,
} from './world';

export interface SimOptions { recordFrames?: boolean; frameEvery?: number }
type Summ = string | ((d: Record<string, any>) => string);
interface EmitSpec { key: string; type: string; actor?: string; target?: string; at?: Vec2; data?: Record<string, any>; causes?: string[]; summary: Summ; fx?: SimEvent['fx'] }

const PROJECTILE_DEF = '__projectile';

export function simulateTurn(start: WorldState, orders: TurnOrders[], content: Content, interventions: Intervention[] = [], opts: SimOptions = {}): SimResult {
  return new Simulation(start, orders, content, interventions, opts).run();
}

class Simulation {
  w: WorldState; c: Content; seed: string; turn: number; t = 0; startTick: number; endTick: number;
  events: SimEvent[] = []; frames: Frame[] = []; warnings: string[] = []; emitted = new Set<string>();
  keys = new Map<string, number>();
  suppress = new Set<string>(); modify = new Map<string, Record<string, any>>(); timed = new Map<number, Intervention[]>();
  scheduled: { tick: number; seq: number; fn: () => void }[] = []; seq = 0;
  readyAt: Record<string, number> = {}; priority: Record<string, number> = {};
  lastDisplace: Record<string, { key: string; tick: number; summary: string }> = {};
  contacts = new Set<string>(); prevContacts = new Set<string>(); pairCount = new Map<string, number>();
  capsCache = new Map<string, Caps>(); protectedUntilEnd = { uncon: new Set<string>(), death: new Set<string>() };
  opts: SimOptions;

  constructor(start: WorldState, private orders: TurnOrders[], content: Content, interventions: Intervention[], opts: SimOptions) {
    this.w = cloneWorld(start); this.c = content; this.opts = opts;
    if (!this.c.objects[PROJECTILE_DEF]) this.c = { ...content, objects: { ...content.objects, [PROJECTILE_DEF]: { name: 'Projectile', shape: { type: 'circle', r: 0.12 }, height: 0.2, mass: 0.2, solid: false, durability: 999, appearance: { color: '#ff7a1a', glyph: '•' } } } };
    this.seed = this.w.seed; this.turn = this.w.turn; this.startTick = this.w.tick; this.endTick = this.w.tick + TICKS_PER_TURN;
    for (const iv of interventions) {
      if (iv.type === 'suppress') this.suppress.add(iv.eventKey);
      else if (iv.type === 'modify') this.modify.set(iv.eventKey, { ...(this.modify.get(iv.eventKey) || {}), ...iv.changes });
      else { const tk = clamp(Math.round(iv.tick), this.startTick, this.endTick - 1); if (!this.timed.has(tk)) this.timed.set(tk, []); this.timed.get(tk)!.push(iv); }
    }
  }

  // ------------------------------------------------------------------ event plumbing
  emit(spec: EmitSpec, apply?: (d: Record<string, any>) => void): SimEvent | null {
    if (this.events.length >= MAX_EVENTS_PER_TURN) { if (!this.warnings.includes('event cap')) this.warnings.push('event cap reached; cascade truncated'); return null; }
    let key = spec.key; const n = this.keys.get(key) || 0; this.keys.set(spec.key, n + 1); if (n > 0) key = `${spec.key}#${n}`;
    const data = { ...(spec.data || {}) };
    // Causes may name intermediate steps (behavior effects, blast targets) that are not events themselves;
    // resolve each to its nearest recorded ancestor so the causal graph has no gaps.
    let causes = (spec.causes || []).filter(Boolean).map((c) => this.resolveCause(c)).filter((c): c is string => !!c);
    if (!causes.length) { const parent = this.resolveCause(key, true); if (parent) causes = [parent]; }
    causes = [...new Set(causes)];
    const ev: SimEvent = { key, tick: this.t, type: spec.type, actor: spec.actor, target: spec.target, at: spec.at ? { x: round(spec.at.x), y: round(spec.at.y) } : undefined,
      data, causes, summary: '', fx: spec.fx };
    this.emitted.add(key);
    if (this.suppress.has(key)) { ev.dm = { suppressed: true }; ev.summary = this.sum(spec.summary, data); this.events.push(ev); return null; }
    const mod = this.modify.get(key); if (mod) { Object.assign(data, mod); ev.dm = { modified: true }; }
    ev.summary = this.sum(spec.summary, data);
    this.events.push(ev);
    if (apply) apply(data);
    return ev;
  }
  resolveCause(k: string, skipSelf = false): string | null {
    let cur = k; let first = true;
    while (cur) {
      if (!(first && skipSelf) && this.emitted.has(cur)) return cur;
      first = false; const i = cur.lastIndexOf(':'); if (i < 0) return null; cur = cur.slice(0, i);
    }
    return null;
  }
  sum(s: Summ, d: Record<string, any>) { try { return typeof s === 'function' ? s(d) : s; } catch { return '(event)'; } }
  schedule(tick: number, fn: () => void) { this.scheduled.push({ tick, seq: this.seq++, fn }); }
  name(id?: string) { const e = id ? this.w.entities[id] : null; return e ? e.name : 'something'; }
  ent(id: string | undefined): Entity | undefined { return id ? this.w.entities[id] : undefined; }
  caps(c: CharacterEntity): Caps { let k = this.capsCache.get(c.id); if (!k) { k = computeCaps(c, this.c, this.t); this.capsCache.set(c.id, k); } return k; }
  rnd(...parts: (string | number)[]) { return keyedRandom(this.seed, this.turn, ...parts); }
  chars(): CharacterEntity[] { return sortedIds(this.w).map((id) => this.w.entities[id]).filter((e): e is CharacterEntity => isChar(e) && !e.removed); }
  objs(): ObjectEntity[] { return sortedIds(this.w).map((id) => this.w.entities[id]).filter((e): e is ObjectEntity => isObj(e) && !e.removed); }
  worldObjs() { return this.objs().filter((o) => o.location.type === 'world'); }
  displaced(id: string, key: string, summary: string) { this.lastDisplace[id] = { key, tick: this.t, summary }; }

  // ------------------------------------------------------------------ main loop
  run(): SimResult {
    for (const id of Object.keys(this.w.entities)) if (this.w.entities[id].removed) delete this.w.entities[id];
    this.t = this.startTick;
    this.applyOrders();
    this.computeInitiative();
    this.recordFrame();
    for (let t = this.startTick; t < this.endTick; t++) {
      this.t = t; this.capsCache.clear(); this.prevContacts = this.contacts; this.contacts = new Set();
      for (const iv of this.timed.get(t) || []) this.applyIntervention(iv);
      this.runScheduled();
      this.runTimers();
      this.postureTransitions();
      for (const c of this.chars().sort((a, b) => (this.priority[b.id] ?? 0) - (this.priority[a.id] ?? 0) || a.id.localeCompare(b.id))) this.processActions(c);
      this.moveBodies();
      this.collisions();
      this.projectiles();
      this.hazards();
      if ((t - this.startTick) % PHYS_EVERY === 0) this.physiology(PHYS_EVERY * TICK_S);
      syncCarried(this.w);
      if ((t + 1 - this.startTick) % (this.opts.frameEvery ?? FRAME_EVERY) === 0) { this.t = t + 1; this.recordFrame(); this.t = t; }
    }
    this.t = this.endTick; this.runScheduled(true);
    this.w.tick = this.endTick; this.w.turn = this.turn + 1;
    for (const c of this.chars()) { c.vel = { x: round(c.vel.x, 4), y: round(c.vel.y, 4) }; }
    return { events: this.events, frames: this.frames, endState: this.w, startTick: this.startTick, endTick: this.endTick, warnings: this.warnings };
  }

  recordFrame() {
    if (this.opts.recordFrames === false) return;
    const e: Frame['e'] = {};
    for (const id of sortedIds(this.w)) {
      const en = this.w.entities[id]; if (en.removed) continue;
      if (isObj(en) && en.location.type !== 'world') continue;
      e[id] = [round(en.pos.x), round(en.pos.y), round(isChar(en) ? en.facing : en.rot, 2), isChar(en) ? POSTURE_CODE[en.posture] : 0, round(en.z, 2)];
    }
    this.frames.push({ tick: this.t, e });
  }

  runScheduled(final = false) {
    const due = this.scheduled.filter((s) => s.tick <= this.t).sort((a, b) => a.tick - b.tick || a.seq - b.seq);
    if (!due.length) return;
    this.scheduled = this.scheduled.filter((s) => s.tick > this.t);
    for (const s of due) s.fn();
    if (final && this.scheduled.length) this.warnings.push(`${this.scheduled.length} delayed effects pending at end of turn were carried as timers`);
  }

  // ------------------------------------------------------------------ orders & initiative
  applyOrders() {
    const sorted = [...this.orders].sort((a, b) => a.characterId.localeCompare(b.characterId));
    for (const o of sorted) {
      const c = this.w.entities[o.characterId]; if (!isChar(c) || c.removed) continue;
      if (o.move === 'stop') c.orders.move = null;
      else if (o.move && o.move !== 'keep') {
        const r = c.sheet.body.radius;
        c.orders.move = { target: clampToBounds(this.w, o.move.target, r).p, gait: (['walk', 'run', 'sprint'] as const).includes(o.move.gait) ? o.move.gait : 'run', stop: o.move.stop !== false };
      }
      if (o.actions) c.orders.queue = o.actions.slice(0, 6).map((a) => ({ ...a, intended: a.target ? this.occupantNear(a.target, c.id)?.id : undefined }));
      if (o.cancelActive && c.orders.active && c.orders.active.phase === 'windup') {
        const a = c.orders.active; const def = this.c.actions[a.actionId];
        if (def?.interruptible !== false) this.emit({ key: `${a.order.id}:cancel`, type: 'actionCancelled', actor: c.id, summary: `${c.name} abandons ${def?.name?.toLowerCase() || 'the action'}` }, () => { c.orders.active = null; });
      }
    }
  }
  computeInitiative() {
    for (const c of this.chars()) {
      const caps = this.caps(c); const r = this.rnd('init', c.id);
      this.priority[c.id] = round(c.sheet.attributes.agility + r * 4 - c.conditions.pain / 25, 3);
      const base = 0.18 - 0.006 * (c.sheet.attributes.agility - 10) + caps.reactionAdd;
      const delay = Math.max(0.02, base * (0.7 + 0.6 * this.rnd('react', c.id)));
      this.readyAt[c.id] = this.startTick + Math.round(delay / TICK_S);
    }
  }

  // ------------------------------------------------------------------ interventions
  applyIntervention(iv: Intervention) {
    const key = `dm:${iv.id}`;
    if (iv.type === 'setEntity') {
      const e = this.ent(iv.target); if (!e) return;
      if (e.removed) { this.emit({ key, type: 'dmAdjust', target: e.id, data: { patch: iv.patch, noEffect: true }, summary: `DM adjusts ${e.name} — no effect (no longer present)` }); return; }
      this.emit({ key, type: 'dmAdjust', target: e.id, data: { patch: iv.patch, note: iv.note }, causes: [], summary: `DM adjusts ${e.name}${iv.note ? `: ${iv.note}` : ''}` }, () => {
        const p = iv.patch;
        if (p.pos) e.pos = clampToBounds(this.w, p.pos, 0.1).p; if (p.vel) e.vel = { ...p.vel }; if (p.facing != null) e.facing = p.facing;
        if (p.hidden != null) e.hidden = p.hidden;
        if (isChar(e)) {
          if (p.posture) { e.posture = p.posture; if (p.posture !== 'falling') e.postureUntil = undefined; }
          if (p.conditions) { Object.assign(e.conditions, p.conditions); if (e.conditions.consciousness >= 1 && e.alive) e.conscious = true; if (e.conditions.consciousness < 1) this.collapse(e, key, 'unconscious'); }
          if (p.clearOrders) { e.orders = { move: null, queue: [], active: null }; }
          this.displaced(e.id, key, 'the DM moved them');
        } else {
          if (p.durability != null) e.durability = p.durability;
          if (p.state && p.state !== e.state) this.setObjState(e, p.state, key);
        }
      });
      return;
    }
    if (iv.type !== 'insert') return;
    const ef = iv.effect; const tgt = 'target' in ef ? this.ent(ef.target) : undefined;
    const desc = insertSummary(ef, (id) => this.name(id));
    if ('target' in ef && (!tgt || tgt.removed)) { this.emit({ key, type: 'dmInsert', data: { effect: ef, note: iv.note, noEffect: true }, summary: `${desc} — no effect (no longer present)` }); return; }
    this.emit({ key, type: 'dmInsert', target: tgt?.id, at: tgt?.pos, data: { effect: ef, note: iv.note }, summary: `${desc}${iv.note ? ` — ${iv.note}` : ''}` }, () => this.applyInsert(ef, key));
  }
  applyInsert(ef: InsertEffect, key: string) {
    const e = 'target' in ef ? this.ent(ef.target) : undefined;
    switch (ef.kind) {
      case 'injure': if (isChar(e)) this.addInjury(e, ef.injury, ef.location, ef.severity, key, 0, key); break;
      case 'damage': if (isChar(e)) this.damageChar(e, ef.damage.type, ef.damage.magnitude, resolveLocationSpec(ef.damage.location, this.seed, key), key); else if (isObj(e)) this.damageObject(e, ef.damage.magnitude, ef.damage.type, key); break;
      case 'incapacitate': if (isChar(e)) { e.conditions.consciousness = 0; this.collapse(e, key, 'unconscious'); } break;
      case 'knockdown': if (isChar(e)) this.knockdown(e, key, 'a sudden loss of footing'); break;
      case 'impulse': if (e) { e.vel = add(e.vel, ef.vec); this.displaced(e.id, key, 'a sudden force'); } break;
      case 'setState': if (isObj(e)) this.setObjState(e, ef.state, key); break;
      case 'trigger': if (isObj(e)) this.runBehavior(e, ef.behavior, key, undefined); break;
      case 'spawn': this.spawn(ef.assetId, ef.pos, key, 0, v()); break;
      case 'remove': if (e) this.removeEntity(e, key); break;
      case 'status': if (isChar(e)) e.timedStatuses.push({ id: ef.statusId, intensity: ef.intensity ?? 1, untilTick: this.t + Math.round(ef.durationS / TICK_S), source: key }); break;
      case 'kill': if (isChar(e)) { e.alive = false; e.conscious = false; this.collapse(e, key, 'dead'); } break;
      case 'narrate': break;
    }
  }

  // ------------------------------------------------------------------ actions
  processActions(c: CharacterEntity) {
    if (!c.alive) return;
    let a = c.orders.active;
    if (!a) { if (c.orders.queue.length && this.t >= (this.readyAt[c.id] ?? this.startTick)) this.startNext(c); a = c.orders.active; if (!a) return; }
    const def = this.c.actions[a.actionId]; if (!def) { c.orders.active = null; return; }
    if (a.phase === 'windup' && this.t >= a.activeStart) {
      const caps = this.caps(c);
      const av = checkRequirements(this.w, this.c, c, a.actionId, a.order, caps);
      if (!av.ok) {
        if (def.kind === 'posture' && (av.reason || '').startsWith('already')) { c.orders.active = null; return; }
        this.interrupt(c, a, av.reason || 'unable', []); return;
      }
      a.phase = 'active';
      this.onActiveStart(c, a, def, av.weapon || null);
      if (!c.orders.active) return;
    }
    if (a.phase === 'active') {
      if (this.t < a.activeEnd && !a.hit) this.onActiveTick(c, a, def);
      if (c.orders.active !== a) return;
      if (this.t >= a.activeEnd || (a.hit && def.kind !== 'guard')) { a.phase = 'recovery'; this.onActiveEnd(c, a, def); }
    }
    if (a.phase === 'recovery' && this.t >= a.recoveryEnd) {
      c.orders.active = null;
      this.emit({ key: `${a.order.id}:done`, type: 'actionComplete', actor: c.id, data: { action: a.actionId }, summary: `${c.name} recovers from ${def.name.toLowerCase()}` });
      if (c.orders.queue.length) { this.readyAt[c.id] = this.t + 1; }
    }
  }

  startNext(c: CharacterEntity) {
    const order = c.orders.queue.shift()!; const def = this.c.actions[order.actionId]; const caps = this.caps(c);
    const av = checkRequirements(this.w, this.c, c, order.actionId, order, caps);
    if (!def || !av.ok) {
      this.emit({ key: `${order.id}:fail`, type: 'actionFailed', actor: c.id, data: { action: order.actionId, reason: av.reason }, summary: `${c.name} cannot ${def?.name?.toLowerCase() || order.actionId}: ${av.reason}` });
      this.readyAt[c.id] = this.t + 1; return;
    }
    const healing = order.healingId || def.healingId || (av.item ? objectDef(this.c, av.item.defId).consumable?.healingId : undefined);
    const timing = actionTiming(def, c, caps, av.weapon || null, healing ? this.c.healing[healing]?.durationS : undefined);
    const reach = effectiveReach(def, av.weapon || null);
    const rawTarget = order.target || add(c.pos, fromAngle(c.facing, Math.max(0.5, Math.min(reach, 1))));
    const aimPoint = def.kind === 'throw' || def.kind === 'projectile' ? rawTarget : clampTarget(c.pos, rawTarget, def.volume.shape === 'circle' ? def.reach : Math.max(reach, 0.3));
    const jitter = caps.aimJitter * (this.rnd('aim', order.id) - 0.5);
    const aim = angleOf(sub(aimPoint, c.pos)) + jitter;
    const intended = (order.intended ? this.ent(order.intended) : undefined) || this.occupantNear(aimPoint, c.id);
    const a: ActiveAction = {
      order, actionId: order.actionId, start: this.t, activeStart: this.t + timing.windup, activeEnd: this.t + timing.windup + timing.active,
      recoveryEnd: this.t + timing.windup + timing.active + timing.recovery, aim, aimPoint, zBand: zBand(def, c, order.height), hand: av.hand ?? null,
      phase: 'windup', hit: false, intended: intended?.id, priority: this.priority[c.id] ?? 0,
    };
    if (def.staminaCost) c.conditions.stamina = Math.max(0, c.conditions.stamina - def.staminaCost);
    c.orders.active = a;
    const tgtTxt = intended ? ` toward ${intended.name}` : '';
    this.emit({ key: `${order.id}:start`, type: 'actionStart', actor: c.id, at: aimPoint, data: { action: order.actionId, height: order.height ?? def.defaultHeight, intended: intended?.id, activeAt: a.activeStart, item: av.item?.id },
      summary: `${c.name} begins ${def.name.toLowerCase()}${order.height ? ` (${typeof order.height === 'number' ? order.height + ' m' : order.height})` : ''}${tgtTxt}` });
  }

  occupantNear(p: Vec2, exclude: string): Entity | undefined {
    let best: Entity | undefined, bd = 0.7;
    for (const id of sortedIds(this.w)) {
      const e = this.w.entities[id]; if (id === exclude || e.removed || (isObj(e) && e.location.type !== 'world')) continue;
      if (isObj(e) && !objectProps(this.c, e).solid && !objectDef(this.c, e.defId).pickup) continue;
      if (e.hidden) continue; // never name hidden things in a player's own action summaries
      const d = dist(e.pos, p); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  interrupt(c: CharacterEntity, a: ActiveAction, reason: string, causes: string[]) {
    const def = this.c.actions[a.actionId];
    this.emit({ key: `${a.order.id}:interrupt`, type: 'actionInterrupted', actor: c.id, data: { action: a.actionId, reason, phase: a.phase }, causes,
      summary: `${c.name}'s ${def?.name?.toLowerCase() || 'action'} is interrupted (${reason})` }, () => { if (c.orders.active === a) c.orders.active = null; });
  }

  onActiveStart(c: CharacterEntity, a: ActiveAction, def: ActionDef, weapon: WeaponUse | null) {
    const key = `${a.order.id}`;
    if (def.balanceCost) c.conditions.balance -= def.balanceCost;
    switch (def.kind) {
      case 'posture': {
        const to = def.posture!;
        this.emit({ key: `${key}:posture`, type: 'posture', actor: c.id, data: { from: c.posture, to }, summary: `${c.name} is now ${to}` }, (d) => { c.posture = d.to; });
        break;
      }
      case 'throw': {
        const hand = a.hand!; const item = heldItem(this.w, c, hand); if (!item) { this.interrupt(c, a, 'item no longer held', []); return; }
        const d = objectDef(this.c, item.defId); const str = c.sheet.attributes.strength;
        const speed = clamp((6 + str * 0.5) / Math.sqrt(Math.max(0.5, d.mass)), 3, 17) * this.caps(c).grip[hand] ** 0.3;
        this.launch(c, item, a, speed, { damageType: d.throwable?.damageType || 'blunt', mult: d.throwable?.damageMult ?? 0.6 });
        break;
      }
      case 'projectile': {
        const pj = def.projectile!; const id = `pj-${hashId(key)}`;
        const o = makeObject(this.c, id, PROJECTILE_DEF, c.pos, { name: def.name });
        this.w.entities[id] = o;
        this.launch(c, o, a, pj.speed, { damageType: pj.damageType, mult: 1, magnitude: pj.magnitude, radius: pj.radius, spentOnHit: true, projectileOnly: true });
        break;
      }
      case 'drop': {
        const item = heldItem(this.w, c, a.hand!); if (!item) break;
        this.emit({ key: `${key}:drop`, type: 'drop', actor: c.id, target: item.id, at: c.pos, summary: `${c.name} drops ${item.name}` }, () => setItemWorld(this.w, item, add(c.pos, fromAngle(c.facing, 0.35))));
        break;
      }
      case 'stow': {
        const item = heldItem(this.w, c, a.hand!); if (!item) break;
        this.emit({ key: `${key}:stow`, type: 'stow', actor: c.id, target: item.id, summary: `${c.name} stows ${item.name}` }, () => { releaseFromHolder(this.w, item); item.location = { type: 'inventory', by: c.id }; });
        break;
      }
      case 'draw': {
        const item = this.ent(a.order.itemId) as ObjectEntity; const hand = freeHand(c, a.order.hand); if (!item || !hand) { this.interrupt(c, a, 'no free hand', []); return; }
        this.emit({ key: `${key}:draw`, type: 'draw', actor: c.id, target: item.id, summary: `${c.name} draws ${item.name}` }, () => putInHand(this.w, c, item, hand));
        break;
      }
      case 'equip': {
        const item = this.ent(a.order.itemId) as ObjectEntity; const ar = item && objectDef(this.c, item.defId).armor; if (!item || !ar) break;
        this.emit({ key: `${key}:equip`, type: 'equip', actor: c.id, target: item.id, summary: `${c.name} puts on ${item.name}` }, () => {
          for (const o of this.objs()) if (o.location.type === 'equipped' && o.location.by === c.id && o.location.slot === ar.slot) o.location = { type: 'inventory', by: c.id };
          releaseFromHolder(this.w, item); item.location = { type: 'equipped', by: c.id, slot: ar.slot };
        });
        break;
      }
      case 'unequip': {
        const item = this.ent(a.order.itemId) as ObjectEntity; if (!item) break;
        this.emit({ key: `${key}:unequip`, type: 'unequip', actor: c.id, target: item.id, summary: `${c.name} takes off ${item.name}` }, () => { item.location = { type: 'inventory', by: c.id }; });
        break;
      }
      case 'use': {
        const item = heldItem(this.w, c, a.hand!); const hid = item && objectDef(this.c, item.defId).consumable?.healingId; if (!item || !hid) break;
        this.emit({ key: `${key}:use`, type: 'treatment', actor: c.id, target: c.id, data: { healing: hid, item: item.id }, summary: (d) => `${c.name} uses ${item.name}: ${(d.changes || []).join('; ')}` }, (d) => {
          d.changes = applyHealing(this.c, c, hid, this.t); this.removeEntity(item, `${key}:use`, true);
        });
        break;
      }
      case 'treat': {
        const hid = a.order.healingId || def.healingId!; const h = this.c.healing[hid];
        const area: WShape = { kind: 'circle', c: clampTarget(c.pos, a.aimPoint, def.reach), r: (def.volume as any).radius ?? 0.35 };
        const patient = dist(a.aimPoint, c.pos) < 0.25 || h?.selfOnly ? c : this.chars().find((x) => x.id !== c.id && shapesOverlap(area, footprint(this.c, x)));
        if (!patient) { this.emit({ key: `${key}:miss`, type: 'actionMiss', actor: c.id, data: { reason: 'no patient in reach' }, summary: `${c.name}'s ${h?.name?.toLowerCase() || 'treatment'} finds no patient within reach` }); a.hit = true; break; }
        this.emit({ key: `${key}:treat`, type: 'treatment', actor: c.id, target: patient.id, data: { healing: hid }, summary: (d) => `${c.name} applies ${h?.name?.toLowerCase()} to ${patient.id === c.id ? 'themself' : patient.name}: ${(d.changes || []).join('; ') || 'no effect'}` }, (d) => {
          d.changes = applyHealing(this.c, patient, hid, this.t);
          if (h?.consumesItem) { const it = this.objs().find((o) => o.defId === h.consumesItem && o.location.type !== 'world' && (o.location as any).by === c.id); if (it) this.removeEntity(it, `${key}:treat`, true); }
        });
        a.hit = true; break;
      }
      case 'wait': case 'guard': break;
      default: break;
    }
  }

  launch(c: CharacterEntity, item: ObjectEntity, a: ActiveAction, speed: number, air: Partial<NonNullable<ObjectEntity['airborne']>>) {
    const key = `${a.order.id}:release`;
    const dir = fromAngle(a.aim); const d = Math.max(0.5, dist(c.pos, a.aimPoint)); const T = d / speed;
    const z0 = charHeight(c) * 0.78; const tz = (a.zBand[0] + a.zBand[1]) / 2;
    const vz = (tz - z0 + 0.5 * GRAVITY * T * T) / T;
    this.emit({ key, type: 'throw', actor: c.id, target: item.id, at: a.aimPoint, data: { speed: round(speed, 2), item: item.id }, summary: `${c.name} ${air.projectileOnly ? 'casts' : 'throws'} ${item.name}` }, () => {
      releaseFromHolder(this.w, item);
      item.location = { type: 'world' }; item.pos = add(c.pos, scale(dir, charRadius(c) + 0.15)); item.z = z0; item.vel = add(scale(dir, speed), scale(c.vel, 0.5)); item.vz = vz;
      item.airborne = { by: c.id, orderId: a.order.id, damageType: air.damageType || 'blunt', mult: air.mult ?? 1, magnitude: air.magnitude, radius: air.radius, spentOnHit: air.spentOnHit, projectileOnly: air.projectileOnly };
    });
    a.hit = true;
  }

  onActiveTick(c: CharacterEntity, a: ActiveAction, def: ActionDef) {
    if (!['strike', 'push', 'grab', 'give', 'interact'].includes(def.kind)) return;
    const weapon = def.requires?.weaponAction ? weaponUse(this.w, this.c, c, a.actionId, a.order) : null;
    const span = Math.max(1, a.activeEnd - a.activeStart);
    const from = (this.t - a.activeStart) / span, to = (this.t + 1 - a.activeStart) / span;
    const shape = volumeShape(def, c, a.aim, a.aimPoint, weapon, a.hand, from, to);
    if (!shape) return;
    const target = this.firstInVolume(c, a, def, shape);
    if (!target) return;
    if (def.kind === 'grab') return this.resolveGrab(c, a, def, target);
    if (def.kind === 'give') return this.resolveGive(c, a, target);
    if (def.kind === 'interact') return this.resolveInteract(c, a, target);
    this.resolveStrike(c, a, def, target, weapon);
  }

  /** Entities intersecting the volume and z band, nearest to the actor first. */
  candidates(c: CharacterEntity, a: ActiveAction, def: ActionDef, shape: WShape): Entity[] {
    const out: [Entity, number][] = [];
    for (const id of sortedIds(this.w)) {
      const e = this.w.entities[id]; if (id === c.id || e.removed) continue;
      if (isObj(e)) {
        if (e.location.type !== 'world' || e.airborne) continue;
        const p = objectProps(this.c, e);
        const grabbable = def.kind === 'grab' && !!p.def.pickup;
        const interactable = def.kind === 'interact' && (p.def.interactable || p.def.behaviors?.some((b) => b.trigger.type === 'interact'));
        if (!p.solid && !grabbable && !interactable) continue;
        if (def.kind === 'give') continue;
      }
      const h = entityHeight(this.c, e);
      if (intervalOverlap(a.zBand[0], a.zBand[1], 0, Math.max(h, 0.05)) <= 0 && !(isObj(e) && def.kind === 'grab')) continue;
      if (!shapesOverlap(shape, footprint(this.c, e))) continue;
      const ref = def.volume.shape === 'circle' ? (shape as any).c : c.pos;
      out.push([e, dist(ref, e.pos) - (isChar(e) ? 0 : 0.01)]);
    }
    return out.sort((x, y) => x[1] - y[1] || x[0].id.localeCompare(y[0].id)).map((x) => x[0]);
  }
  firstInVolume(c: CharacterEntity, a: ActiveAction, def: ActionDef, shape: WShape): Entity | undefined { return this.candidates(c, a, def, shape)[0]; }

  resolveStrike(c: CharacterEntity, a: ActiveAction, def: ActionDef, target: Entity, weapon: WeaponUse | null) {
    a.hit = true;
    const caps = this.caps(c); const key = `${a.order.id}:hit`;
    const str = c.sheet.attributes.strength; const dmg = def.damage || { type: 'blunt', base: 1 };
    const type = dmg.type === 'weapon' ? weapon?.weapon.damageType || 'blunt' : dmg.type;
    const limbMult = def.limb === 'arm' && a.hand ? caps.armStrike[a.hand] : def.limb === 'leg' ? caps.legStrike : 1;
    const dir = fromAngle(a.aim);
    const closing = Math.max(0, dot(sub(c.vel, target.vel), dir));
    const magnitude = round(dmg.base * (1 + (str - 10) * (dmg.strScale ?? 0.05)) * (weapon ? weapon.weapon.damageMult : 1) * limbMult * caps.strikeMult * (1 + closing * 0.12), 2);
    const impulse = (def.impulse || 0) * (1 + (str - 10) * 0.04) * (0.6 + 0.4 * limbMult);
    let loc: BodyLoc | undefined, guarded = false;
    if (isChar(target)) {
      const ta = target.orders.active; const isGuard = !!ta && this.c.actions[ta.actionId]?.kind === 'guard' && ta.phase === 'active';
      const band: [number, number] = [a.zBand[0], Math.min(a.zBand[1], charHeight(target))];
      const r = hitLocation(target, band, c.pos, this.seed, [this.turn, a.order.id], isGuard); loc = r.loc; guarded = r.guardedHit;
    }
    const tn = target.name; const intendedOther = a.intended && a.intended !== target.id ? this.name(a.intended) : null;
    this.emit({ key, type: 'hit', actor: c.id, target: target.id, at: target.pos, causes: [`${a.order.id}:start`],
      data: { action: a.actionId, damageType: type, magnitude, forceMult: 1, impulse: round(impulse, 1), location: loc, guarded, knockdown: null, intended: a.intended, weapon: weapon?.item.id },
      fx: { sfx: def.sfx, text: 'HIT', color: '#ffd040' },
      summary: (d) => `${c.name}'s ${def.name.toLowerCase()} hits ${tn}${d.location ? ` in the ${locName(d.location)}` : ''}${d.guarded ? ' (blocked by guard)' : ''}${intendedOther ? ` (meant for ${intendedOther})` : ''}` },
    (d) => {
      const fm = Number(d.forceMult ?? 1); const mag = d.magnitude * fm * (d.guarded ? 0.5 : 1);
      if (isChar(target)) {
        const dv = (d.impulse * fm) / target.sheet.body.mass;
        target.vel = add(target.vel, scale(dir, dv));
        const bal = dv * 26 + mag * (type === 'blunt' ? 4 : 1.5);
        target.conditions.balance -= bal * (d.guarded ? 0.6 : 1);
        this.displaced(target.id, key, `struck by ${c.name}'s ${def.name.toLowerCase()}`);
        this.damageChar(target, type, mag, d.location || 'torso', key);
        if (def.statusOnHit) target.timedStatuses.push({ id: def.statusOnHit.id, intensity: def.statusOnHit.intensity ?? 1, untilTick: this.t + Math.round(def.statusOnHit.durationS / TICK_S), source: key });
        this.interruptOnHit(target, key, 'struck', mag);
        if (d.knockdown === true) this.knockdown(target, key, 'the blow');
        else if (d.knockdown !== false) this.checkBalance(target, key, 'the blow');
        else target.conditions.balance = Math.max(target.conditions.balance, 1);
      } else if (isObj(target)) {
        if (!objectProps(this.c, target).fixed) target.vel = add(target.vel, scale(dir, (d.impulse * fm) / Math.max(1, objectDef(this.c, target.defId).mass)));
        this.damageObject(target, mag, type, key, c.id);
      }
    });
  }

  interruptOnHit(t: CharacterEntity, key: string, reason: string, mag: number) {
    const ta = t.orders.active;
    if (ta && ta.phase === 'windup' && this.c.actions[ta.actionId]?.interruptible !== false && mag >= 2.5) this.interrupt(t, ta, reason, [key]);
  }

  resolveGrab(c: CharacterEntity, a: ActiveAction, def: ActionDef, target: Entity) {
    a.hit = true; const key = `${a.order.id}:grab`;
    if (isObj(target)) {
      const hand = a.hand && !c.hands[a.hand] ? a.hand : freeHand(c);
      const intendedOther = a.intended && a.intended !== target.id ? ` (reaching for ${this.name(a.intended)})` : '';
      this.emit({ key, type: 'pickup', actor: c.id, target: target.id, at: target.pos, causes: [`${a.order.id}:start`], data: { hand, success: !!hand },
        summary: (d) => d.success ? `${c.name} picks up ${target.name}${intendedOther}` : `${c.name} cannot take ${target.name} (hands full)` },
      (d) => { if (d.success && hand) { putInHand(this.w, c, target, hand); this.displaced(target.id, key, `taken by ${c.name}`); } });
    } else if (isChar(target)) {
      this.emit({ key, type: 'grabCharacter', actor: c.id, target: target.id, at: target.pos, causes: [`${a.order.id}:start`], data: { durationS: def.statusOnHit?.durationS ?? 1 },
        summary: `${c.name} seizes ${target.name}` }, (d) => {
        target.timedStatuses.push({ id: def.statusOnHit?.id || 'held', intensity: 1, untilTick: this.t + Math.round(Number(d.durationS) / TICK_S), source: key });
        target.vel = scale(target.vel, 0.5); this.displaced(target.id, key, `seized by ${c.name}`);
        const ta = target.orders.active; if (ta && ta.phase === 'windup' && this.c.actions[ta.actionId]?.interruptible !== false) this.interrupt(target, ta, 'grabbed', [key]);
      });
    }
  }
  resolveGive(c: CharacterEntity, a: ActiveAction, target: Entity) {
    if (!isChar(target)) return; a.hit = true;
    const item = heldItem(this.w, c, a.hand!); const hand = freeHand(target); const key = `${a.order.id}:give`;
    if (!item) return;
    this.emit({ key, type: 'give', actor: c.id, target: target.id, data: { item: item.id, success: !!hand && target.conscious }, summary: (d) => d.success ? `${c.name} hands ${item.name} to ${target.name}` : `${target.name} cannot take ${item.name}` },
      (d) => { if (d.success && hand) putInHand(this.w, target, item, hand); });
  }
  resolveInteract(c: CharacterEntity, a: ActiveAction, target: Entity) {
    if (!isObj(target)) return; a.hit = true;
    const key = `${a.order.id}:interact`;
    this.emit({ key, type: 'interact', actor: c.id, target: target.id, summary: `${c.name} operates ${target.name}` }, () => this.runBehaviors(target, 'interact', key, c.id, {}));
  }

  onActiveEnd(c: CharacterEntity, a: ActiveAction, def: ActionDef) {
    if (a.hit || !['strike', 'push', 'grab', 'tackle', 'give', 'interact'].includes(def.kind)) return;
    const key = `${a.order.id}:miss`;
    if (def.kind === 'tackle') c.conditions.balance -= 70;
    const why = this.explainMiss(c, a, def);
    this.emit({ key, type: 'actionMiss', actor: c.id, target: a.intended, at: a.aimPoint, causes: [`${a.order.id}:start`, ...(why.cause ? [why.cause] : [])], data: { action: a.actionId, reason: why.reason, intended: a.intended },
      fx: { text: 'MISS', color: '#a0a0a0' }, summary: `${c.name}'s ${def.name.toLowerCase()} ${def.kind === 'grab' ? 'closes on nothing' : 'misses'} — ${why.reason}` },
    () => { if (def.kind === 'tackle') this.checkBalance(c, key, 'overextending the lunge'); });
  }

  explainMiss(c: CharacterEntity, a: ActiveAction, def: ActionDef): { reason: string; cause?: string } {
    const it = a.intended ? this.ent(a.intended) : undefined;
    if (!it) return { reason: def.kind === 'grab' ? 'nothing was there' : 'nothing was in the strike area' };
    if (it.removed || (isObj(it) && it.location.type !== 'world')) {
      const by = isObj(it) && it.location.type !== 'world' ? this.name((it.location as any).by) : null;
      return { reason: by ? `${by} already took ${it.name}` : `${it.name} was gone`, cause: this.lastDisplace[it.id]?.key };
    }
    const disp = this.lastDisplace[it.id]; const moved = disp && disp.tick >= a.start ? disp : undefined;
    const weapon = def.requires?.weaponAction ? weaponUse(this.w, this.c, c, a.actionId, a.order) : null;
    const shape = volumeShape(def, c, a.aim, a.aimPoint, weapon, a.hand);
    if (shape && shapesOverlap(shape, footprint(this.c, it))) {
      const h = entityHeight(this.c, it);
      if (a.zBand[0] >= h) return { reason: `the blow passed over ${it.name}${isChar(it) ? ` (${it.posture})` : ''}`, cause: moved?.key };
    }
    if (moved) return { reason: `${it.name} was no longer there (${moved.summary})`, cause: moved.key };
    return { reason: `${it.name} moved out of the way`, cause: undefined };
  }

  // ------------------------------------------------------------------ bodies, falls, damage
  knockdown(c: CharacterEntity, cause: string, reason: string) {
    if (c.posture === 'prone' || c.posture === 'falling' || c.removed) return;
    const key = `${cause}:kd:${c.id}`;
    this.emit({ key, type: 'knockdown', actor: c.id, target: c.id, at: c.pos, causes: [cause], data: { reason }, fx: { text: 'DOWN', color: '#ff6040' }, summary: `${c.name} is knocked off their feet by ${reason}` }, () => {
      this.startFall(c, key);
    });
  }
  startFall(c: CharacterEntity, key: string) {
    c.posture = 'falling'; c.postureUntil = this.t + 30; c.fallKey = key; this.displaced(c.id, key, 'they went down');
    const a = c.orders.active; if (a && !a.hit) this.interrupt(c, a, 'fell', [key]); else if (a) c.orders.active = null;
    c.orders.queue = []; c.orders.move = null;
  }
  collapse(c: CharacterEntity, cause: string, why: 'unconscious' | 'dead') {
    if (c.posture === 'prone' || c.posture === 'falling') { const a = c.orders.active; if (a) this.interrupt(c, a, why, [cause]); c.orders.queue = []; c.orders.move = null; return; }
    this.emit({ key: `${cause}:collapse:${c.id}`, type: 'collapse', actor: c.id, target: c.id, at: c.pos, causes: [cause], data: { why }, summary: `${c.name} collapses` }, () => this.startFall(c, `${cause}:collapse:${c.id}`));
  }
  land(c: CharacterEntity, cause: string) {
    if (c.posture !== 'falling') return;
    c.posture = 'prone'; c.postureUntil = undefined; c.fallKey = undefined; c.conditions.balance = Math.max(c.conditions.balance, 40);
    const key = `${cause}:land`; const speed = len(c.vel);
    this.emit({ key, type: 'land', actor: c.id, at: c.pos, causes: [cause], data: { speed: round(speed, 2) }, summary: `${c.name} hits the ground${speed > 2.5 ? ' hard' : ''}` }, () => {
      if (speed > 2.5) this.damageChar(c, 'blunt', (speed - 2) * 1.4, resolveLocationSpec('random', this.seed, this.turn, key), key);
      // Falling onto hazards.
      for (const o of this.worldObjs()) {
        const p = objectProps(this.c, o); const fp = footprint(this.c, o);
        if (!shapesOverlap({ kind: 'circle', c: c.pos, r: charRadius(c) * 0.8 }, fp)) continue;
        const hz = p.hazard?.onFall; const hasBeh = p.def.behaviors?.some((b) => b.trigger.type === 'fallOnto');
        if (!hz && !hasBeh) continue;
        const hk = `${key}:onto:${o.id}`;
        this.emit({ key: hk, type: 'hazard', actor: c.id, target: o.id, at: c.pos, causes: [key], data: { hazard: 'fall', damage: hz }, summary: `${c.name} falls onto ${o.name}` }, () => {
          if (hz) this.damageChar(c, hz.type, hz.magnitude, resolveLocationSpec(hz.location, this.seed, this.turn, hk), hk);
          if (hasBeh) this.runBehaviors(o, 'fallOnto', hk, c.id, {});
        });
      }
      const tr = terrainAt(this.w, c.pos); if (tr?.hazard?.onFall) { const hk = `${key}:terrain`; const hz = tr.hazard.onFall;
        this.emit({ key: hk, type: 'hazard', actor: c.id, causes: [key], data: { hazard: 'fall', terrain: tr.id }, summary: `${c.name} falls onto ${tr.label || 'hazardous ground'}` }, () => this.damageChar(c, hz.type, hz.magnitude, resolveLocationSpec(hz.location, this.seed, this.turn, hk), hk)); }
    });
  }
  /** Falling bodies land after ~0.3 s; persisted in state so falls can straddle turn boundaries. */
  postureTransitions() {
    for (const c of this.chars()) if (c.posture === 'falling' && (c.postureUntil ?? 0) <= this.t) this.land(c, c.fallKey || `${c.id}:fall`);
  }
  checkBalance(c: CharacterEntity, cause: string, reason: string) { if (c.conditions.balance < 0) this.knockdown(c, cause, reason); }

  damageChar(c: CharacterEntity, type: string, magnitude: number, location: BodyLoc, cause: string) {
    const mit = mitigate(this.w, this.c, c, { type, magnitude, location });
    if (mit.armor.items.length && mit.magnitude < magnitude) {
      this.emit({ key: `${cause}:armor:${c.id}`, type: 'armor', actor: c.id, target: c.id, causes: [cause], data: { absorbed: round(magnitude - mit.magnitude, 2), items: mit.armor.items },
        summary: `${this.name(mit.armor.items[0])} absorbs part of the ${type} damage` });
    }
    const plans = planInjuries(this.c, this.seed, [this.turn, cause, c.id], type, mit.magnitude, location);
    if (!plans.length && mit.magnitude > 0) {
      this.emit({ key: `${cause}:graze:${c.id}`, type: 'graze', actor: c.id, target: c.id, causes: [cause], data: { magnitude: round(mit.magnitude, 2), location }, summary: `${c.name} shrugs off a glancing ${type} blow` });
    }
    plans.forEach((p, i) => this.addInjury(c, p.defId, p.location, p.severity, `${cause}:inj${i}:${c.id}`, mit.magnitude, cause));
  }

  addInjury(c: CharacterEntity, defId: string, location: BodyLoc, severity: number, key: string, magnitude: number, cause: string) {
    const d = this.c.injuries[defId]; if (!d) return;
    this.emit({ key, type: 'injury', actor: c.id, target: c.id, at: c.pos, causes: cause === key ? [] : [cause], data: { injury: defId, location, severity, magnitude: round(magnitude, 2) },
      fx: { text: `${d.name}`, color: '#ff4040' },
      summary: (dd) => {
        const nm = (this.c.injuries[dd.injury]?.name || dd.injury).toLowerCase();
        const ex = this.c.injuries[dd.injury]?.stacking === 'separate' ? undefined : c.injuries.find((i) => i.defId === dd.injury && i.location === dd.location && i.treatment === 'none');
        if (ex) { const after = 1 - (1 - ex.severity) * (1 - Number(dd.severity)); return `${c.name}'s ${nm} (${locName(dd.location)}) worsens to ${severityLabel(after)}`; }
        return `${c.name} suffers a ${severityLabel(dd.severity)} ${nm} (${locName(dd.location)})`;
      } },
    (dd) => {
      const def = this.c.injuries[dd.injury] || d; const sev = clamp(Number(dd.severity), 0, 1); if (sev <= 0) return;
      // Repeated trauma to the same place escalates the existing untreated injury instead of adding another record.
      const existing = def.stacking === 'separate' ? undefined : c.injuries.find((i) => i.defId === dd.injury && i.location === dd.location && i.treatment === 'none');
      let inj: ReturnType<typeof newInjury>;
      if (existing) { dd.mergedInto = existing.id; dd.previous = existing.severity; existing.severity = Math.round((1 - (1 - existing.severity) * (1 - sev)) * 1000) / 1000; existing.bleedFactor = 1; inj = existing; }
      else { inj = newInjury(`inj-${hashId(this.seed, key)}`, dd.injury, dd.location, sev, this.t, key); c.injuries.push(inj); }
      dd.resulting = inj.severity;
      const im = def.immediate || {};
      c.conditions.pain = clamp(c.conditions.pain + (im.pain || 0) * sev, 0, 100);
      c.conditions.stamina = clamp(c.conditions.stamina - (im.stamina || 0) * sev, 0, 100);
      c.conditions.balance -= (im.balance || 0) * sev;
      if (im.consciousness) c.conditions.consciousness = clamp(c.conditions.consciousness - im.consciousness * sev, 0, 100);
      this.capsCache.delete(c.id);
      // Grip loss on arm injuries.
      if (dd.location === 'leftArm' || dd.location === 'rightArm') {
        const hand: Hand = dd.location === 'leftArm' ? 'left' : 'right'; const it = heldItem(this.w, c, hand);
        if (it && this.rnd('griploss', key) < sev * 1.3) this.emit({ key: `${key}:drop`, type: 'drop', actor: c.id, target: it.id, at: c.pos, causes: [key], summary: `${c.name} loses grip and drops ${it.name}` }, () => setItemWorld(this.w, it, add(c.pos, fromAngle(c.facing + (hand === 'left' ? 0.8 : -0.8), 0.4))));
      }
      if (c.conscious && c.conditions.consciousness < 1 && !this.protectedUntilEnd.uncon.has(c.id)) this.knockOut(c, key);
      if (def.lethalAt != null && inj.severity >= def.lethalAt) this.die(c, key, def.name.toLowerCase());
    });
  }

  knockOut(c: CharacterEntity, cause: string) {
    const key = `${c.id}:uncon:${this.turn}`;
    const ev = this.emit({ key, type: 'unconscious', actor: c.id, target: c.id, at: c.pos, causes: [cause], data: { consciousness: round(c.conditions.consciousness, 1), blood: round(c.conditions.blood, 1) },
      fx: { text: 'KO', color: '#808080' }, summary: `${c.name} loses consciousness` }, () => { c.conscious = false; c.conditions.consciousness = 0; this.collapse(c, key, 'unconscious'); });
    if (!ev) { this.protectedUntilEnd.uncon.add(c.id); c.conscious = true; c.conditions.consciousness = Math.max(1, c.conditions.consciousness); }
  }
  die(c: CharacterEntity, cause: string, what: string) {
    if (!c.alive) return;
    const key = `${c.id}:death`;
    const ev = this.emit({ key, type: 'death', actor: c.id, target: c.id, at: c.pos, causes: [cause], data: { cause: what }, fx: { text: 'DEAD', color: '#ff0000' }, summary: `${c.name} dies (${what})` },
      () => { c.alive = false; c.conscious = false; this.collapse(c, key, 'dead'); });
    if (!ev) { this.protectedUntilEnd.death.add(c.id); c.alive = true; c.conditions.blood = Math.max(c.conditions.blood, 21); }
  }

  // ------------------------------------------------------------------ objects & behaviors
  damageObject(o: ObjectEntity, magnitude: number, type: string, cause: string, triggerer?: string) {
    const def = objectDef(this.c, o.defId); if (magnitude <= 0 || o.removed) return;
    const indestructible = def.durability >= 900;
    if (indestructible && !def.behaviors?.some((b) => b.trigger.type === 'damaged')) return;
    const key = `${cause}:od:${o.id}`;
    const before = o.durability;
    this.emit({ key, type: 'objectDamaged', actor: triggerer, target: o.id, at: o.pos, causes: [cause], data: { amount: round(magnitude, 2), damageType: type, from: round(before, 2) },
      summary: (d) => `${o.name} takes ${round(Number(d.amount), 1)} ${type} damage${indestructible ? '' : ` (${Math.max(0, round(before - Number(d.amount), 1))}/${def.durability})`}` },
    (d) => {
      if (!indestructible) o.durability = Math.max(0, o.durability - Number(d.amount));
      this.runBehaviors(o, 'damaged', key, triggerer, { magnitude: Number(d.amount), damageType: type });
      if (!indestructible) this.runBehaviors(o, 'durabilityBelow', key, triggerer, { durability: o.durability, before });
    });
  }

  runBehaviors(o: ObjectEntity, trig: string, cause: string, triggerer: string | undefined, info: Record<string, any>) {
    const def = objectDef(this.c, o.defId);
    (def.behaviors || []).forEach((b, i) => {
      if (o.removed || b.trigger.type !== trig) return;
      const tr: any = b.trigger;
      if (trig === 'damaged' && ((tr.minMagnitude && info.magnitude < tr.minMagnitude) || (tr.damageTypes?.length && !tr.damageTypes.includes(info.damageType)))) return;
      if (trig === 'durabilityBelow' && !(info.durability < tr.value && info.before >= tr.value)) return;
      if (trig === 'stateEnter' && tr.state !== info.state) return;
      if (trig === 'contact' && tr.minSpeed && (info.speed ?? 0) < tr.minSpeed) return;
      this.runBehavior(o, i, cause, triggerer);
    });
  }

  runBehavior(o: ObjectEntity, i: number, cause: string, triggerer: string | undefined) {
    const b: BehaviorDef | undefined = objectDef(this.c, o.defId).behaviors?.[i]; if (!b || o.removed) return;
    if (b.conditions?.inStates?.length && !b.conditions.inStates.includes(o.state)) return;
    const key = `${cause}:b${i}:${o.id}`;
    if (b.conditions?.chance != null && this.rnd('beh', key) >= b.conditions.chance) return;
    this.emit({ key, type: 'behavior', actor: triggerer, target: o.id, at: o.pos, causes: [cause], data: { behavior: i, name: b.name }, summary: `${o.name}: ${b.name || b.trigger.type}` }, () => {
      b.effects.forEach((ef, j) => {
        const ek = `${key}:e${j}`;
        if (ef.delayS && ef.delayS > 0) o.timers.push({ key: ek, atTick: this.t + Math.round(ef.delayS / TICK_S), behavior: i, effect: j, cause: key, triggerer });
        else this.runEffect(o, ef, ek, triggerer);
      });
    });
  }

  areaTargets(center: Vec2, radius: number, exclude?: string): Entity[] {
    return sortedIds(this.w).map((id) => this.w.entities[id]).filter((e) => e.id !== exclude && !e.removed && (isChar(e) || e.location.type === 'world') && dist(e.pos, center) <= radius + boundRadius(this.c, e));
  }

  runEffect(o: ObjectEntity, ef: EffectDef, key: string, triggerer: string | undefined) {
    if (o.removed && ef.type !== 'vfx' && ef.type !== 'sfx' && ef.type !== 'spawn') return;
    const trg = triggerer ? this.ent(triggerer) : undefined;
    const targets = (target: 'triggerer' | 'area', radius?: number): Entity[] => target === 'triggerer' ? (trg ? [trg] : []) : this.areaTargets(o.pos, radius ?? 1, o.id);
    switch (ef.type) {
      case 'setState': this.setObjState(o, ef.state, key); break;
      case 'damageSelf': this.damageObject(o, ef.amount, 'blunt', key, triggerer); break;
      case 'remove': this.removeEntity(o, key); break;
      case 'spawn': { const n = ef.count ?? 1; for (let k = 0; k < n; k++) { const ang = (k / n) * Math.PI * 2 + this.rnd('spawnang', key) * 6.28; const p = add(o.pos, fromAngle(ang, (ef.radius ?? 0) * (n > 1 ? 1 : 0))); this.spawn(ef.assetId, p, key, k, fromAngle(ang, ef.impulse ?? 0)); } break; }
      case 'explode': {
        this.emit({ key, type: 'explosion', actor: triggerer, target: o.id, at: o.pos, data: { radius: ef.radius, magnitude: ef.magnitude, damageType: ef.damageType || 'blunt', impulse: ef.impulse ?? 200 },
          fx: { vfx: { preset: 'burst', color: '#ff8020', radius: ef.radius, durationS: 0.8 }, sfx: 'boom', text: 'BOOM', color: '#ff8020' }, summary: (d) => `${o.name} explodes (radius ${d.radius} m)` },
        (d) => {
          for (const e of this.areaTargets(o.pos, Number(d.radius), o.id)) {
            const dd = Math.max(0, dist(e.pos, o.pos) - boundRadius(this.c, e)); const f = clamp(1 - dd / Number(d.radius), 0, 1); if (f <= 0) continue;
            const xk = `${key}:x:${e.id}`; const dir = norm(sub(e.pos, o.pos));
            if (isChar(e)) {
              const dv = (Number(d.impulse) * f) / e.sheet.body.mass; e.vel = add(e.vel, scale(dir, dv)); e.conditions.balance -= dv * 35;
              this.displaced(e.id, xk, `blasted by ${o.name}`);
              this.damageChar(e, d.damageType, Number(d.magnitude) * f, resolveLocationSpec('upper', this.seed, this.turn, xk), xk);
              if (d.damageType !== 'blunt') this.damageChar(e, 'blunt', Number(d.magnitude) * f * 0.5, resolveLocationSpec('random', this.seed, this.turn, xk, 'b'), `${xk}:blast`);
              this.checkBalance(e, xk, 'the blast');
            } else if (isObj(e)) {
              if (!objectProps(this.c, e).fixed) e.vel = add(e.vel, scale(dir, (Number(d.impulse) * f) / Math.max(5, objectDef(this.c, e.defId).mass)));
              this.damageObject(e, Number(d.magnitude) * f, d.damageType, xk, triggerer);
            }
          }
        });
        break;
      }
      case 'injure': for (const e of targets(ef.target, ef.radius)) if (isChar(e)) this.damageChar(e, ef.damage.type, ef.damage.magnitude, resolveLocationSpec(ef.damage.location, this.seed, this.turn, key, e.id), `${key}:${e.id}`); break;
      case 'applyStatus': for (const e of targets(ef.target, ef.radius)) if (isChar(e)) {
        this.emit({ key: `${key}:${e.id}`, type: 'status', target: e.id, causes: [key], data: { status: ef.statusId, durationS: ef.durationS, intensity: ef.intensity ?? 1 }, summary: (d) => `${e.name} is ${(this.c.statuses[d.status]?.name || d.status).toLowerCase()} for ${d.durationS} s` },
          (d) => e.timedStatuses.push({ id: d.status, intensity: Number(d.intensity), untilTick: this.t + Math.round(Number(d.durationS) / TICK_S), source: key }));
      } break;
      case 'impulse': for (const e of targets(ef.target, ef.radius)) { const dir = norm(sub(e.pos, o.pos)); const m = isChar(e) ? e.sheet.body.mass : Math.max(5, objectDef(this.c, (e as ObjectEntity).defId).mass); e.vel = add(e.vel, scale(dir, ef.magnitude / m)); this.displaced(e.id, key, `pushed by ${o.name}`); } break;
      case 'vfx': this.emit({ key, type: 'fx', target: o.id, at: o.pos, data: {}, fx: { vfx: ef.vfxId || { preset: (ef.preset as any) || 'ring', color: ef.color || '#ffffff', radius: ef.radius ?? 1, durationS: 0.6 } }, summary: `(visual effect at ${o.name})` }); break;
      case 'sfx': this.emit({ key, type: 'fx', target: o.id, at: o.pos, data: {}, fx: { sfx: ef.sfxId || ef.preset || 'thud' }, summary: `(sound at ${o.name})` }); break;
    }
  }

  setObjState(o: ObjectEntity, state: string, cause: string) {
    if (o.state === state || o.removed) return;
    const from = o.state; const def = objectDef(this.c, o.defId);
    const label = def.states?.find((s) => s.id === state)?.label || state;
    this.emit({ key: `${cause}:state:${o.id}`, type: 'stateChange', target: o.id, at: o.pos, causes: [cause], data: { from, to: state }, summary: (d) => `${o.name} becomes ${(def.states?.find((s) => s.id === d.to)?.label || d.to).toLowerCase()}` }, (d) => {
      o.state = d.to;
      (def.behaviors || []).forEach((b, i) => { if (b.trigger.type === 'timer' && (!(b.trigger as any).state || (b.trigger as any).state === d.to)) o.timers.push({ key: `${cause}:timer${i}:${o.id}`, atTick: this.t + Math.round((b.trigger as any).afterS / TICK_S), behavior: i, cause }); });
      this.runBehaviors(o, 'stateEnter', `${cause}:state:${o.id}`, undefined, { state: d.to });
    });
    void label;
  }

  runTimers() {
    for (const o of this.objs()) {
      if (!o.timers?.length) continue;
      const due = o.timers.filter((tm) => tm.atTick <= this.t); if (!due.length) continue;
      o.timers = o.timers.filter((tm) => tm.atTick > this.t);
      for (const tm of due) {
        if (tm.effect != null) { const ef = objectDef(this.c, o.defId).behaviors?.[tm.behavior]?.effects[tm.effect]; if (ef) this.runEffect(o, ef, tm.key, tm.triggerer); }
        else this.runBehavior(o, tm.behavior, tm.key, undefined);
      }
    }
  }

  spawn(assetId: string, p: Vec2, cause: string, k: number, vel: Vec2) {
    if (!this.c.objects[assetId]) { this.warnings.push(`spawn of unknown asset ${assetId}`); return; }
    const id = `sp-${hashId(this.seed, cause, k)}`; if (this.w.entities[id]) return;
    this.emit({ key: `${cause}:spawn${k}`, type: 'spawn', target: id, at: p, causes: [cause], data: { assetId }, summary: `${this.c.objects[assetId].name} appears` }, () => {
      const o = makeObject(this.c, id, assetId, clampToBounds(this.w, p, 0.1).p); o.vel = { ...vel }; o.hidden = false; this.w.entities[id] = o;
      (objectDef(this.c, assetId).behaviors || []).forEach((b, i) => { if (b.trigger.type === 'timer' && (!(b.trigger as any).state || (b.trigger as any).state === o.state)) o.timers.push({ key: `${cause}:spawn${k}:timer${i}`, atTick: this.t + Math.round((b.trigger as any).afterS / TICK_S), behavior: i, cause }); });
    });
  }
  removeEntity(e: Entity, cause: string, silent = false) {
    const fn = () => { if (isObj(e)) { releaseFromHolder(this.w, e); e.location = { type: 'world' }; } e.removed = true; };
    if (silent) { fn(); return; }
    this.emit({ key: `${cause}:remove:${e.id}`, type: 'remove', target: e.id, at: e.pos, causes: [cause], summary: `${e.name} is removed` }, fn);
  }

  // ------------------------------------------------------------------ motion & collisions
  moveBodies() {
    const dt = TICK_S;
    for (const c of this.chars()) {
      const caps = this.caps(c);
      if (c.alive && (caps.forceProne || !c.conscious) && (c.posture === 'standing' || c.posture === 'crouching')) this.collapse(c, `${c.id}:forceprone:${this.turn}`, c.alive ? 'unconscious' : 'dead');
      const a = c.orders.active; const def = a ? this.c.actions[a.actionId] : undefined;
      const committed = a && (a.phase === 'windup' || a.phase === 'active') && def && ['strike', 'push', 'grab', 'throw', 'projectile'].includes(def.kind);
      const lunge = a && def?.kind === 'tackle' && a.phase === 'active' && !a.hit && def.lunge ? { dir: fromAngle(a.aim), speed: def.lunge.speed * caps.maxSpeedMult, accel: def.lunge.accel * caps.accelMult } : undefined;
      const p = moveParams(c, caps, frictionAt(this.w, this.c, c.pos), c.orders.move?.gait ?? null, committed ? 0.6 : 1);
      stepMovement(c, c.orders.move, p, dt, lunge);
      const mo = c.orders.move;
      if (mo && dist(mo.target, c.pos) < 0.12 && (!mo.stop || len(c.vel) < 0.25)) c.orders.move = null;
      if (a && (a.phase === 'windup' || a.phase === 'active') && def && def.volume.shape !== 'none') turnToward(c, a.aim, dt, 20);
      else if (len(c.vel) > 0.4 && p.controlled) turnToward(c, angleOf(c.vel), dt, 10);
      this.boundsCheck(c);
    }
    for (const o of this.worldObjs()) {
      if (o.airborne) continue;
      const sp = len(o.vel); if (sp < 1e-4) { o.vel = v(); continue; }
      const mu = objectDef(this.c, o.defId).friction ?? 0.6; const dec = mu * GRAVITY * dt;
      o.vel = sp <= dec ? v() : scale(o.vel, (sp - dec) / sp); o.pos = add(o.pos, scale(o.vel, dt));
      const b = clampToBounds(this.w, o.pos, boundRadius(this.c, o)); if (b.nx) o.vel.x = -o.vel.x * 0.2; if (b.ny) o.vel.y = -o.vel.y * 0.2; o.pos = b.p;
    }
  }
  boundsCheck(c: CharacterEntity) {
    const b = clampToBounds(this.w, c.pos, charRadius(c)); if (!b.nx && !b.ny) return;
    const n = v(b.nx, b.ny); const vn = -dot(c.vel, norm(n)); c.pos = b.p;
    if (vn > 0) { c.vel = add(c.vel, scale(norm(n), vn * 1.05)); if (vn > 1.2) this.impactChar(c, vn, `edge:${this.turn}:${c.id}`, 'the map edge', 'edge'); }
  }

  pairKey(a: string, b: string) { return a < b ? `${a}|${b}` : `${b}|${a}`; }
  newContact(a: string, b: string) { const k = this.pairKey(a, b); this.contacts.add(k); return !this.prevContacts.has(k); }
  colKey(a: string, b: string) { const k = this.pairKey(a, b); const n = this.pairCount.get(k) || 0; this.pairCount.set(k, n + 1); return `col:${this.turn}:${k}:${n}`; }

  collisions() {
    const chars = this.chars(); const objs = this.worldObjs().filter((o) => !o.airborne && objectProps(this.c, o).solid);
    for (let iter = 0; iter < 2; iter++) {
      // Characters vs solid objects.
      for (const c of chars) for (const o of objs) {
        const fp = footprint(this.c, o); const r = charRadius(c);
        const ct = fp.kind === 'circle' ? circleCircleContact(c.pos, r, fp.c, fp.r) : circlePolyContact(c.pos, r, fp.pts);
        if (!ct.hit) continue;
        const pr = objectProps(this.c, o); const n = ct.normal; // from object toward character
        const rel = sub(c.vel, o.vel); const vn = -dot(rel, n);
        if (pr.fixed) { c.pos = add(c.pos, scale(n, ct.depth)); if (vn > 0) c.vel = add(c.vel, scale(n, vn * 1.05)); }
        else {
          const mc = c.sheet.body.mass, mo = pr.mass; const tot = mc + mo;
          c.pos = add(c.pos, scale(n, ct.depth * mo / tot)); o.pos = sub(o.pos, scale(n, ct.depth * mc / tot));
          if (vn > 0) { const J = (1.1 * vn) / (1 / mc + 1 / mo); c.vel = add(c.vel, scale(n, J / mc)); o.vel = sub(o.vel, scale(n, J / mo)); }
        }
        const fresh = iter === 0 && this.newContact(c.id, o.id);
        if (this.tackling(c) || (fresh && vn > 0.6)) this.contactEvent(c, o, Math.max(vn, 0), pr.fixed);
      }
      // Characters vs characters.
      for (let i = 0; i < chars.length; i++) for (let j = i + 1; j < chars.length; j++) {
        const a = chars[i], b = chars[j];
        const ct = circleCircleContact(a.pos, charRadius(a), b.pos, charRadius(b)); if (!ct.hit) continue;
        const n = ct.normal; const ma = a.sheet.body.mass, mb = b.sheet.body.mass;
        const lowA = a.posture === 'prone' || a.posture === 'falling', lowB = b.posture === 'prone' || b.posture === 'falling';
        const vn = -dot(sub(a.vel, b.vel), n); // closing speed (measured before the impulse exchange)
        const closingA = this.tackling(a) ? Math.max(0, dot(sub(a.vel, b.vel), fromAngle(this.tackling(a)!.aim))) : 0;
        const closingB = this.tackling(b) ? Math.max(0, dot(sub(b.vel, a.vel), fromAngle(this.tackling(b)!.aim))) : 0;
        const first = iter === 0 && this.newContact(a.id, b.id);
        if (lowA !== lowB) { // stepping over / tripping on a body on the ground
          const up = lowA ? b : a, down = lowA ? a : b;
          if (first && len(up.vel) > 1.6) this.trip(up, down, len(up.vel));
          up.vel = scale(up.vel, 0.985); continue;
        }
        a.pos = add(a.pos, scale(n, ct.depth * mb / (ma + mb))); b.pos = sub(b.pos, scale(n, ct.depth * ma / (ma + mb)));
        if (vn > 0) { const J = (1.1 * vn) / (1 / ma + 1 / mb); a.vel = add(a.vel, scale(n, J / ma)); b.vel = sub(b.vel, scale(n, J / mb)); }
        const ta = this.tackling(a), tb = this.tackling(b);
        if (ta) this.resolveTackle(a, b, ta, closingA); else if (tb) this.resolveTackle(b, a, tb, closingB);
        else if (first && vn > 1.0) this.bodyCollision(a, b, vn);
      }
      // Dynamic objects vs solids.
      for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) {
        const a = objs[i], b = objs[j]; const pa = objectProps(this.c, a), pb = objectProps(this.c, b);
        if (pa.fixed && pb.fixed) continue;
        const ct = circleCircleContact(a.pos, boundRadius(this.c, a), b.pos, boundRadius(this.c, b)); if (!ct.hit) continue;
        const ma = pa.fixed ? 1e9 : pa.mass, mb = pb.fixed ? 1e9 : pb.mass; const n = ct.normal;
        a.pos = add(a.pos, scale(n, ct.depth * mb / (ma + mb))); b.pos = sub(b.pos, scale(n, ct.depth * ma / (ma + mb)));
        const vn = -dot(sub(a.vel, b.vel), n);
        if (vn > 0) { const J = (1.2 * vn) / (1 / ma + 1 / mb); a.vel = add(a.vel, scale(n, J / ma)); b.vel = sub(b.vel, scale(n, J / mb)); }
        if (iter === 0 && this.newContact(a.id, b.id) && vn > 2.5) {
          const k = this.colKey(a.id, b.id);
          this.emit({ key: k, type: 'collision', actor: a.id, target: b.id, at: a.pos, data: { speed: round(vn, 2) }, summary: `${a.name} slams into ${b.name}` }, () => {
            if (!pa.fixed) this.damageObject(a, vn * mb / (ma + mb) * 0.25 * Math.min(mb, 200) / 20, 'blunt', k);
            if (!pb.fixed) this.damageObject(b, vn * ma / (ma + mb) * 0.25 * Math.min(ma, 200) / 20, 'blunt', k);
          });
        }
      }
    }
  }

  tackling(c: CharacterEntity): ActiveAction | null {
    const a = c.orders.active; if (!a || a.phase !== 'active' || a.hit) return null; return this.c.actions[a.actionId]?.kind === 'tackle' ? a : null;
  }

  contactEvent(c: CharacterEntity, o: ObjectEntity, vn: number, fixed: boolean) {
    const tk = this.tackling(c);
    const key = tk ? `${tk.order.id}:hit` : this.colKey(c.id, o.id);
    if (tk) tk.hit = true;
    this.emit({ key, type: tk ? 'hit' : 'collision', actor: c.id, target: o.id, at: c.pos, data: { speed: round(vn, 2), forceMult: 1, action: tk?.actionId },
      summary: (d) => tk ? `${c.name}'s tackle slams into ${o.name}` : `${c.name} runs into ${o.name} at ${d.speed} m/s` }, (d) => {
      const fm = Number(d.forceMult ?? 1);
      if (vn > 1.5) this.damageObject(o, (vn * c.sheet.body.mass) / 40 * fm, 'blunt', key, c.id);
      this.runBehaviors(o, 'contact', key, c.id, { speed: vn });
      if (vn > 1.2) this.impactChar(c, vn * fm, key, o.name, 'object', true);
      if (tk) { c.conditions.balance -= 40 * fm; this.checkBalance(c, key, `hitting ${o.name}`); }
    });
    void fixed;
  }

  impactChar(c: CharacterEntity, speed: number, cause: string, what: string, kind: string, inline = false) {
    const fn = () => {
      c.conditions.balance -= speed * speed * 4 * (1 - (c.sheet.attributes.toughness - 10) * 0.02);
      if (speed > 3) this.damageChar(c, 'blunt', (speed - 2.5) * 1.8, resolveLocationSpec('upper', this.seed, this.turn, cause, c.id), cause);
      this.displaced(c.id, cause, `collided with ${what}`);
      this.checkBalance(c, cause, `the impact with ${what}`);
    };
    if (inline) return fn();
    const key = `${cause}:impact`;
    this.emit({ key, type: 'collision', actor: c.id, at: c.pos, data: { speed: round(speed, 2), kind }, summary: `${c.name} slams into ${what} at ${round(speed, 1)} m/s` }, fn);
  }

  bodyCollision(a: CharacterEntity, b: CharacterEntity, vn: number) {
    const key = this.colKey(a.id, b.id);
    this.emit({ key, type: 'collision', actor: a.id, target: b.id, at: a.pos, data: { speed: round(vn, 2), forceMult: 1 }, summary: `${a.name} and ${b.name} collide (${round(vn, 1)} m/s)` }, (d) => {
      const fm = Number(d.forceMult ?? 1); const ma = a.sheet.body.mass, mb = b.sheet.body.mass;
      for (const [x, share] of [[a, mb / (ma + mb)], [b, ma / (ma + mb)]] as [CharacterEntity, number][]) {
        const s = vn * share * 2 * fm;
        x.conditions.balance -= s * s * 5; this.displaced(x.id, key, `collided with ${x === a ? b.name : a.name}`);
        if (s > 3.2) this.damageChar(x, 'blunt', (s - 2.8) * 1.5, resolveLocationSpec('upper', this.seed, this.turn, key, x.id), key);
        this.interruptOnHit(x, key, 'collision', s * 1.2);
        this.checkBalance(x, key, 'the collision');
      }
    });
  }

  trip(up: CharacterEntity, down: CharacterEntity, speed: number) {
    const key = this.colKey(up.id, down.id);
    this.emit({ key, type: 'collision', actor: up.id, target: down.id, at: up.pos, data: { speed: round(speed, 2), trip: true }, summary: `${up.name} stumbles over ${down.name}` }, () => {
      up.conditions.balance -= speed * 28; this.displaced(up.id, key, `tripped over ${down.name}`);
      if (speed > 2) this.damageChar(down, 'blunt', speed * 0.8, resolveLocationSpec('random', this.seed, this.turn, key), key);
      this.checkBalance(up, key, `tripping over ${down.name}`);
    });
  }

  resolveTackle(t: CharacterEntity, target: CharacterEntity, a: ActiveAction, closing: number) {
    a.hit = true; const def = this.c.actions[a.actionId]; const key = `${a.order.id}:hit`;
    const mag = round((def.damage?.base ?? 2) * (0.6 + closing * 0.25), 2);
    const loc = resolveLocationSpec(this.rnd('tloc', key) < 0.5 ? 'legs' : 'upper', this.seed, this.turn, key);
    this.emit({ key, type: 'hit', actor: t.id, target: target.id, at: target.pos, causes: [`${a.order.id}:start`], data: { action: a.actionId, magnitude: mag, closing: round(closing, 2), location: loc, forceMult: 1, knockdown: null, intended: a.intended },
      fx: { text: 'TACKLE', color: '#ffd040', sfx: 'thud' },
      summary: (d) => `${t.name} tackles ${target.name} at ${round(closing, 1)} m/s${a.intended && a.intended !== target.id ? ` (was aiming for ${this.name(a.intended)})` : ''}` },
    (d) => {
      const fm = Number(d.forceMult ?? 1);
      const ratio = t.sheet.body.mass / target.sheet.body.mass;
      const dv = ((def.impulse ?? 200) * fm * (0.5 + closing * 0.15)) / target.sheet.body.mass;
      target.vel = add(target.vel, scale(fromAngle(a.aim), dv)); this.displaced(target.id, key, `tackled by ${t.name}`);
      target.conditions.balance -= (60 + closing * 25) * ratio * fm;
      this.damageChar(target, 'blunt', d.magnitude * fm, d.location, key);
      const ta = target.orders.active; if (ta && ta.phase !== 'recovery') this.interrupt(target, ta, `tackled by ${t.name}`, [key]);
      if (d.knockdown === true) this.knockdown(target, key, `${t.name}'s tackle`);
      else if (d.knockdown !== false) this.checkBalance(target, key, `${t.name}'s tackle`);
      if (target.posture === 'falling') this.knockdown(t, `${key}:self`, 'their own tackle'); else t.conditions.balance -= 45;
    });
  }

  projectiles() {
    const dt = TICK_S;
    for (const o of this.worldObjs()) {
      const air = o.airborne; if (!air) continue;
      o.pos = add(o.pos, scale(o.vel, dt)); o.z += o.vz * dt; o.vz -= GRAVITY * dt;
      const pr = air.radius ?? Math.max(0.05, boundRadius(this.c, o));
      const age = this.t; void age;
      // Hit characters.
      let hit: Entity | undefined;
      for (const c of this.chars()) {
        if (c.id === air.by && dist(c.pos, o.pos) < charRadius(c) + 0.3 && o.z > 0.3) continue; // leaving the thrower's hand
        if (dist(c.pos, o.pos) <= charRadius(c) + pr && o.z >= -0.05 && o.z <= charHeight(c) + 0.05) { hit = c; break; }
      }
      if (!hit) for (const s of this.worldObjs()) {
        if (s.id === o.id || s.airborne || !objectProps(this.c, s).solid) continue;
        if (o.z > objectProps(this.c, s).height + 0.05) continue;
        const fp = footprint(this.c, s);
        if (shapesOverlap({ kind: 'circle', c: o.pos, r: pr }, fp)) { hit = s; break; }
      }
      const b = clampToBounds(this.w, o.pos, pr);
      if (hit) this.projectileHit(o, hit);
      else if (b.nx || b.ny) { o.pos = b.p; o.vel = scale(o.vel, -0.2); if (air.spentOnHit) this.fizzle(o); }
      else if (o.z <= 0) this.projectileLand(o);
    }
  }
  projectileHit(o: ObjectEntity, target: Entity) {
    const air = o.airborne!; const key = `${air.orderId}:phit`; const thrower = this.ent(air.by) as CharacterEntity | undefined;
    const speed = Math.hypot(o.vel.x, o.vel.y, o.vz); const mass = objectDef(this.c, o.defId).mass;
    const magnitude = round(air.magnitude ?? ((0.5 * mass * speed * speed) / 6) * air.mult, 2);
    let loc: BodyLoc | undefined;
    if (isChar(target)) { const r = hitLocation(target, [o.z - 0.1, o.z + 0.1], sub(o.pos, o.vel), this.seed, [this.turn, key], false); loc = r.loc; }
    const intended = (thrower?.orders.active?.order.id === air.orderId ? thrower.orders.active.intended : undefined);
    this.emit({ key, type: 'hit', actor: air.by, target: target.id, at: o.pos, causes: [`${air.orderId}:release`], data: { projectile: o.id, magnitude, damageType: air.damageType, location: loc, forceMult: 1, speed: round(speed, 2) },
      fx: { text: 'HIT', color: '#ffd040', sfx: 'thud' }, summary: (d) => `${o.name} strikes ${target.name}${d.location ? ` in the ${locName(d.location)}` : ''} at ${round(speed, 1)} m/s` }, (d) => {
      const fm = Number(d.forceMult ?? 1); const mag = Number(d.magnitude) * fm;
      if (isChar(target)) {
        this.damageChar(target, air.damageType, mag, d.location || 'torso', key);
        target.conditions.balance -= mass * speed * 3 * fm; this.displaced(target.id, key, `hit by ${o.name}`);
        const def = thrower?.orders.active ? undefined : undefined; void def;
        const act = this.c.actions[this.findOrderAction(air.orderId) || '']; if (act?.statusOnHit) target.timedStatuses.push({ id: act.statusOnHit.id, intensity: act.statusOnHit.intensity ?? 1, untilTick: this.t + Math.round(act.statusOnHit.durationS / TICK_S), source: key });
        this.interruptOnHit(target, key, `hit by ${o.name}`, mag);
        this.checkBalance(target, key, o.name);
      } else if (isObj(target)) this.damageObject(target, mag, air.damageType, key, air.by);
    });
    void intended;
    if (air.spentOnHit) this.removeEntity(o, key, true);
    else { o.vel = scale(o.vel, -0.15); o.vz = 0; o.z = 0; o.airborne = undefined; }
  }
  orderActions = new Map<string, string>();
  findOrderAction(orderId: string): string | undefined {
    for (const e of this.events) if (e.key === `${orderId}:start`) return e.data.action; return undefined;
  }
  projectileLand(o: ObjectEntity) {
    const air = o.airborne!; o.z = 0; o.vz = 0;
    if (air.spentOnHit) return this.fizzle(o);
    this.emit({ key: `${air.orderId}:land`, type: 'land', target: o.id, at: o.pos, causes: [`${air.orderId}:release`], summary: `${o.name} lands on the ground` }, () => { o.vel = scale(o.vel, 0.25); o.airborne = undefined; });
    if (o.airborne) { o.airborne = undefined; }
  }
  fizzle(o: ObjectEntity) {
    const air = o.airborne!;
    this.emit({ key: `${air.orderId}:fizzle`, type: 'fx', target: o.id, at: o.pos, causes: [`${air.orderId}:release`], data: {}, fx: { vfx: { preset: 'ring', color: '#ff9040', radius: 0.4, durationS: 0.3 } }, summary: `${o.name} dissipates` });
    this.removeEntity(o, `${air.orderId}:fizzle`, true);
  }

  hazards() {
    const areas = this.worldObjs().filter((o) => { const p = objectProps(this.c, o); return !p.solid && (p.hazard || p.def.behaviors?.some((b) => b.trigger.type === 'enterArea')); });
    for (const c of this.chars()) {
      const foot: WShape = { kind: 'circle', c: c.pos, r: charRadius(c) * 0.6 };
      for (const o of areas) {
        if (!shapesOverlap(foot, footprint(this.c, o))) continue;
        const p = objectProps(this.c, o);
        o.hazardTicks = o.hazardTicks || {};
        const prev = o.hazardTicks[c.id]; const entered = prev == null || prev < this.t - 1;
        o.hazardTicks[c.id] = this.t;
        if (entered) this.runBehaviors(o, 'enterArea', `${o.id}:enter:${c.id}:${this.t}`, c.id, {});
        this.applyEnterHazard(c, p.hazard, `hz:${o.id}`, o.name, entered);
      }
      const tr = terrainAt(this.w, c.pos);
      if (tr?.hazard) this.applyEnterHazard(c, tr.hazard, `hz:${tr.id}`, tr.label || 'the ground', false);
    }
  }
  applyEnterHazard(c: CharacterEntity, hz: any, src: string, what: string, entered: boolean) {
    const on = hz?.onEnter; if (!on && !hz?.status) return;
    const hzState = ((c as any).hz = (c as any).hz || {}) as Record<string, number>;
    const last = hzState[src]; const interval = Math.round((on?.intervalS ?? 1e9) / TICK_S);
    if (!(entered || last == null || this.t - last >= interval)) return;
    if (!entered && last != null && this.t - last < interval) return;
    if (on?.minSpeed && len(c.vel) < on.minSpeed) return;
    hzState[src] = this.t;
    const key = `${src}:${c.id}:${this.t}`;
    this.emit({ key, type: 'hazard', actor: c.id, at: c.pos, data: { source: src, damage: on, status: hz.status?.id }, summary: `${c.name} is hurt by ${what}` }, () => {
      if (on) this.damageChar(c, on.type, on.magnitude, resolveLocationSpec(on.location, this.seed, this.turn, key), key);
      if (hz.status) c.timedStatuses.push({ id: hz.status.id, intensity: hz.status.intensity ?? 1, untilTick: this.t + Math.round(hz.status.durationS / TICK_S), source: key });
    });
  }

  physiology(dt: number) {
    for (const c of this.chars()) {
      if (!c.alive) continue;
      const wasConscious = c.conscious;
      const sprinting = len(c.vel) > c.sheet.movement.run * 1.1;
      const notes = updatePhysiology(c, this.c, this.t, dt, { sprinting, acting: !!c.orders.active });
      this.capsCache.delete(c.id);
      for (const n of notes) {
        if (n.kind === 'progress') this.emit({ key: `${n.injuryId}:prog${n.data.rule}:${(c.injuries.find((i) => i.id === n.injuryId)?.lastFired[n.data.rule] ?? 0)}`, type: 'injuryProgress', actor: c.id, target: c.id, data: n.data, summary: n.summary });
        else if (n.kind === 'unconscious') {
          if (this.protectedUntilEnd.uncon.has(c.id)) { c.conscious = true; c.conditions.consciousness = Math.max(1, c.conditions.consciousness); continue; }
          c.conscious = wasConscious; this.knockOut(c, `${c.id}:physiology`);
        } else if (n.kind === 'wake') this.emit({ key: `${c.id}:wake:${this.turn}`, type: 'wake', actor: c.id, summary: n.summary });
        else if (n.kind === 'death') {
          if (this.protectedUntilEnd.death.has(c.id)) { c.alive = true; c.conditions.blood = Math.max(21, c.conditions.blood); continue; }
          c.alive = true; this.die(c, `${c.id}:physiology`, n.data.cause ? this.c.injuries[c.injuries.find((i) => i.id === n.data.cause)?.defId || '']?.name?.toLowerCase() || 'injuries' : 'blood loss');
        }
      }
    }
  }
}

export function insertSummary(ef: InsertEffect, name: (id: string) => string): string {
  switch (ef.kind) {
    case 'injure': return `DM: ${name(ef.target)} suffers ${ef.injury} (${ef.location}, severity ${ef.severity})`;
    case 'damage': return `DM: ${name(ef.target)} takes ${ef.damage.magnitude} ${ef.damage.type} damage`;
    case 'incapacitate': return `DM: ${name(ef.target)} is incapacitated`;
    case 'knockdown': return `DM: ${name(ef.target)} is knocked down`;
    case 'impulse': return `DM: ${name(ef.target)} is shoved`;
    case 'setState': return `DM: ${name(ef.target)} → ${ef.state}`;
    case 'trigger': return `DM: triggers behavior #${ef.behavior} of ${name(ef.target)}`;
    case 'spawn': return `DM: spawns ${ef.assetId}`;
    case 'remove': return `DM: removes ${name(ef.target)}`;
    case 'status': return `DM: ${name(ef.target)} gains ${ef.statusId} for ${ef.durationS}s`;
    case 'kill': return `DM: ${name(ef.target)} is killed`;
    case 'narrate': return `DM: ${ef.text}`;
  }
}
export type { ActionOrder };
