// Momentum-based movement: anisotropic acceleration limits, steering controller, reachable region, prediction.
import { add, clamp, dot, len, norm, scale, sub, v, wrapAngle, angleOf, type Vec2, clampLen } from '../math';
import type { CharacterEntity, Content, Gait, MoveOrder, WorldState } from '../types';
import { GRAVITY, REF_FRICTION, TICKS_PER_TURN, TICK_S } from './constants';
import { computeCaps, type Caps } from './physiology';
import { clampToBounds, frictionAt } from './world';

export interface MoveParams { accel: number; brake: number; vmax: number; vcap: number; grip: number; friction: number; controlled: boolean }

export function moveParams(c: CharacterEntity, caps: Caps, friction: number, gait: Gait | null, actionPenalty = 1): MoveParams {
  const m = c.sheet.movement;
  const grip = clamp(friction / REF_FRICTION, 0.05, 1);
  let accel = m.accel * caps.accelMult * actionPenalty, brake = m.brake * caps.brakeMult;
  let vcap = m.sprint * caps.maxSpeedMult;
  let vmax = (gait ? m[gait] : m.run) * caps.maxSpeedMult;
  if (c.posture === 'crouching') { vmax *= 0.45; vcap *= 0.45; accel *= 0.7; }
  if (c.posture === 'prone') { vmax = Math.min(vmax, 0.45); vcap = 0.45; accel = Math.min(accel, 2); brake = Math.min(brake, 4); }
  const controlled = caps.canMove && c.conscious && c.alive && c.posture !== 'falling';
  return { accel, brake, vmax: Math.min(vmax, vcap), vcap, grip, friction, controlled };
}

/** Clamp a desired acceleration to the anisotropic envelope (forward thrust / braking / lateral turning). */
export function clampAccel(desired: Vec2, vel: Vec2, p: MoveParams): Vec2 {
  const speed = len(vel);
  let out: Vec2;
  if (speed < 0.05) out = clampLen(desired, p.accel);
  else {
    const dir = scale(vel, 1 / speed);
    let along = dot(desired, dir); let lat = sub(desired, scale(dir, along));
    const fwdMax = p.accel * Math.max(0.15, 1 - 0.85 * speed / Math.max(p.vcap, 0.1));
    const latMax = p.accel * Math.max(0.25, 1.1 - 0.7 * speed / Math.max(p.vcap, 0.1));
    along = along > 0 ? Math.min(along, fwdMax) : Math.max(along, -p.brake);
    lat = clampLen(lat, latMax);
    out = add(scale(dir, along), lat);
  }
  return scale(out, p.grip);
}

/** Steering ("arrive") controller: desired acceleration toward a move order, or braking when idle. */
export function controlAccel(c: CharacterEntity, order: MoveOrder | null, p: MoveParams): Vec2 {
  let vDes: Vec2 = v(0, 0);
  if (order) {
    const d = sub(order.target, c.pos); const dist = len(d);
    if (dist > 0.04) {
      let s = p.vmax;
      if (order.stop) s = Math.min(s, Math.sqrt(2 * p.brake * p.grip * 0.85 * Math.max(0, dist - 0.03)));
      vDes = scale(norm(d), s);
    }
  }
  return clampAccel(scale(sub(vDes, c.vel), 1 / 0.1), c.vel, p);
}

/** Integrate one tick of movement. `override` is used for lunges (tackle). Mutates c. */
export function stepMovement(c: CharacterEntity, order: MoveOrder | null, p: MoveParams, dt: number, override?: { dir: Vec2; speed: number; accel: number }) {
  if (override && p.controlled) {
    const vDes = scale(override.dir, override.speed);
    const a = clampLen(scale(sub(vDes, c.vel), 1 / 0.05), override.accel * p.grip);
    c.vel = add(c.vel, scale(a, dt));
  } else if (p.controlled) {
    const a = controlAccel(c, order, p);
    c.vel = add(c.vel, scale(a, dt));
    const sp = len(c.vel); if (sp > p.vcap * 1.02) c.vel = scale(c.vel, (p.vcap * 1.02) / sp);
  } else {
    // Uncontrolled body: only sliding friction.
    const sp = len(c.vel); const dec = p.friction * GRAVITY * 0.9 * dt;
    c.vel = sp <= dec ? v(0, 0) : scale(c.vel, (sp - dec) / sp);
  }
  c.pos = add(c.pos, scale(c.vel, dt));
}

export function turnToward(c: CharacterEntity, target: number, dt: number, rate = 10) {
  const d = wrapAngle(target - c.facing); const m = rate * dt; c.facing = wrapAngle(c.facing + clamp(d, -m, m));
}

/** Reachable region for one turn under maximum control effort (48 directions). */
export function reachableRegion(world: WorldState, content: Content, c: CharacterEntity, gait: Gait = 'sprint', dirs = 48): Vec2[] {
  const caps = computeCaps(c, content, world.tick);
  const pts: Vec2[] = [];
  for (let i = 0; i < dirs; i++) {
    const th = (i / dirs) * Math.PI * 2; const want = { x: Math.cos(th) * 1000, y: Math.sin(th) * 1000 };
    let pos = { ...c.pos }, vel = { ...c.vel };
    for (let t = 0; t < TICKS_PER_TURN; t++) {
      const p = moveParams({ ...c, pos, vel } as CharacterEntity, caps, frictionAt(world, content, pos), gait);
      if (!p.controlled) { const sp = len(vel); const dec = p.friction * GRAVITY * 0.9 * TICK_S; vel = sp <= dec ? v() : scale(vel, (sp - dec) / sp); }
      else { const a = clampAccel(want, vel, p); vel = add(vel, scale(a, TICK_S)); const sp = len(vel); if (sp > p.vmax) vel = scale(vel, p.vmax / sp); }
      pos = add(pos, scale(vel, TICK_S));
    }
    pts.push(clampToBounds(world, pos, c.sheet.body.radius).p);
  }
  return pts;
}

/** Predict a character's path under a move order (ignores other bodies). Samples every 5 ticks. */
export function predictPath(world: WorldState, content: Content, c0: CharacterEntity, order: MoveOrder | null, turns = 3) {
  const c: CharacterEntity = structuredClone(c0);
  const caps = computeCaps(c, content, world.tick);
  const samples: Vec2[] = [{ ...c.pos }]; const turnEnds: Vec2[] = [];
  let ord = order;
  for (let t = 1; t <= turns * TICKS_PER_TURN; t++) {
    const p = moveParams(c, caps, frictionAt(world, content, c.pos), ord?.gait || null);
    stepMovement(c, ord, p, TICK_S);
    c.pos = clampToBounds(world, c.pos, c.sheet.body.radius).p;
    if (ord && len(sub(ord.target, c.pos)) < 0.12 && (!ord.stop || len(c.vel) < 0.2)) ord = null;
    if (t % 5 === 0) samples.push({ ...c.pos });
    if (t % TICKS_PER_TURN === 0) turnEnds.push({ ...c.pos });
  }
  return { samples, turnEnds, finalVel: c.vel, facing: angleOf(c.vel) };
}
