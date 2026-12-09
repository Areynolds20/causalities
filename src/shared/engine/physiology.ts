// Conditions, derived status effects and capabilities.
import { clamp, clamp01 } from '../math';
import type { BodyLoc, CharacterEntity, Content, Hand, Injury, StatusDef, StatusModifiers } from '../types';
import { TICK_S, TREAT_BLEED, TREAT_ORDER, TREAT_PAIN, TREAT_STATUS, severityLabel } from './constants';

export interface StatusInstance { id: string; name: string; intensity: number; limb?: BodyLoc; sources: string[]; color?: string }
export interface Caps {
  accelMult: number; maxSpeedMult: number; brakeMult: number; reactionAdd: number; strikeMult: number; actionSpeedMult: number;
  aimJitter: number; balanceRegenMult: number; painMult: number; staminaRegenMult: number; bleedMult: number;
  canAct: boolean; canMove: boolean; forceProne: boolean;
  grip: Record<Hand, number>; armStrike: Record<Hand, number>; legStrike: number; statuses: StatusInstance[];
}

const ARM_LOCS: BodyLoc[] = ['leftArm', 'rightArm'];
const LEG_LOCS: BodyLoc[] = ['leftLeg', 'rightLeg'];
const limbType = (l: BodyLoc) => (ARM_LOCS.includes(l) ? 'arm' : LEG_LOCS.includes(l) ? 'leg' : null);

export function bleedRate(c: CharacterEntity, content: Content, bleedMult = 1): number {
  let r = 0;
  for (const inj of c.injuries) {
    const d = content.injuries[inj.defId]; if (!d?.bleed) continue;
    r += d.bleed * inj.severity * inj.bleedFactor * (TREAT_BLEED[inj.treatment] ?? 1);
  }
  return r * bleedMult;
}

export function computeStatuses(c: CharacterEntity, content: Content, tick: number): StatusInstance[] {
  const map = new Map<string, StatusInstance>();
  const addS = (id: string, intensity: number, source: string, limb?: BodyLoc) => {
    const def = content.statuses[id]; if (!def || intensity <= 0.001) return;
    const key = limb ? `${id}@${limb}` : id;
    const cur = map.get(key) || { id, name: def.name, intensity: 0, limb, sources: [], color: def.color };
    cur.intensity += intensity; if (!cur.sources.includes(source)) cur.sources.push(source); map.set(key, cur);
  };
  for (const inj of c.injuries) {
    const d = content.injuries[inj.defId]; if (!d?.statuses) continue;
    for (const s of d.statuses) {
      const sd = content.statuses[s.id]; if (!sd) continue;
      if (s.locations && !s.locations.includes(inj.location)) continue;
      const w = s.weight * inj.severity * (TREAT_STATUS[inj.treatment] ?? 1);
      if (sd.limbScoped) { if (limbType(inj.location) === sd.limbScoped) addS(s.id, w, inj.id, inj.location); }
      else addS(s.id, w, inj.id);
    }
  }
  for (const [id, sd] of Object.entries(content.statuses)) {
    const th = sd.threshold; if (!th || id === 'unconscious') continue;
    const val = c.conditions[th.condition];
    if (th.below != null && val < th.below) addS(id, th.graded ? clamp01((th.below - val) / th.below + 0.2) : 1, `condition:${th.condition}`);
    if (th.above != null && val > th.above) addS(id, th.graded ? clamp01((val - th.above) / (100 - th.above) + 0.2) : 1, `condition:${th.condition}`);
  }
  if (!c.conscious && c.alive) addS('unconscious', 1, 'condition:consciousness');
  const br = bleedRate(c, content); if (br > 0.05) addS('bleeding', clamp01(br / 3), 'injuries');
  for (const t of c.timedStatuses) if (t.untilTick == null || t.untilTick > tick) addS(t.id, t.intensity, t.source || 'effect');
  for (const s of map.values()) s.intensity = Math.round(s.intensity * 1000) / 1000;
  return [...map.values()].sort((a, b) => (a.id + (a.limb || '')).localeCompare(b.id + (b.limb || '')));
}

const lerpMod = (m: number | undefined, i: number) => (m == null ? 1 : 1 + (m - 1) * clamp01(i));

export function computeCaps(c: CharacterEntity, content: Content, tick: number): Caps {
  const statuses = computeStatuses(c, content, tick);
  const caps: Caps = {
    accelMult: 1, maxSpeedMult: 1, brakeMult: 1, reactionAdd: 0, strikeMult: 1, actionSpeedMult: 1, aimJitter: 0, balanceRegenMult: 1,
    painMult: 1, staminaRegenMult: 1, bleedMult: 1, canAct: c.alive, canMove: c.alive, forceProne: !c.alive,
    grip: { left: 1, right: 1 }, armStrike: { left: 1, right: 1 }, legStrike: 1, statuses,
  };
  // Legs: combine per-leg intensities (one bad leg already hurts a lot; two is worse).
  const legI: Record<string, number> = {};
  for (const s of statuses) {
    const def = content.statuses[s.id] as StatusDef; const m: StatusModifiers = def.modifiers || {};
    if (def.limbScoped === 'arm' && s.limb) {
      const hand: Hand = s.limb === 'leftArm' ? 'left' : 'right';
      caps.grip[hand] *= lerpMod(m.gripMult, s.intensity); caps.armStrike[hand] *= lerpMod(m.strikeMult, s.intensity); continue;
    }
    if (def.limbScoped === 'leg' && s.limb) { legI[s.id] = (legI[s.id] || 0) + 0; (legI as any)[`${s.id}:${s.limb}`] = s.intensity; continue; }
    applyMods(caps, m, s.intensity);
  }
  // Leg statuses: max leg + half of the other.
  const legStatusIds = new Set(statuses.filter((s) => content.statuses[s.id]?.limbScoped === 'leg').map((s) => s.id));
  for (const id of legStatusIds) {
    const l = (legI as any)[`${id}:leftLeg`] || 0, r = (legI as any)[`${id}:rightLeg`] || 0;
    const combined = Math.max(l, r) + 0.5 * Math.min(l, r);
    applyMods(caps, content.statuses[id].modifiers, combined);
    caps.legStrike *= lerpMod(content.statuses[id].modifiers.strikeMult ?? 0.5, Math.max(l, r));
  }
  if (!c.alive) { caps.canAct = false; caps.canMove = false; }
  return caps;
}
function applyMods(caps: Caps, m: StatusModifiers, i: number) {
  caps.accelMult *= lerpMod(m.accelMult, i); caps.maxSpeedMult *= lerpMod(m.maxSpeedMult, i); caps.brakeMult *= lerpMod(m.brakeMult, i);
  caps.strikeMult *= lerpMod(m.strikeMult, i); caps.actionSpeedMult *= lerpMod(m.actionSpeedMult, i);
  caps.balanceRegenMult *= lerpMod(m.balanceRegenMult, i); caps.painMult *= lerpMod(m.painMult, i);
  caps.staminaRegenMult *= lerpMod(m.staminaRegenMult, i); caps.bleedMult *= lerpMod(m.bleedMult, i);
  caps.reactionAdd += (m.reactionAdd || 0) * clamp01(i); caps.aimJitter += (m.aimJitter || 0) * clamp01(i);
  if (m.canAct === false && i >= 0.5) caps.canAct = false;
  if (m.canMove === false && i >= 0.5) caps.canMove = false;
  if (m.forceProne && i >= 0.5) caps.forceProne = true;
  if (m.gripMult != null) { caps.grip.left *= lerpMod(m.gripMult, i); caps.grip.right *= lerpMod(m.gripMult, i); }
}

export function painTarget(c: CharacterEntity, content: Content, painMult: number): number {
  let p = 0;
  for (const inj of c.injuries) { const d = content.injuries[inj.defId]; if (d?.pain) p += d.pain * inj.severity * (TREAT_PAIN[inj.treatment] ?? 1); }
  return clamp(p * painMult, 0, 100);
}

export interface PhysNote { kind: 'unconscious' | 'wake' | 'death' | 'progress' | 'dot'; summary: string; data: any; injuryId?: string }

/** Advance conditions by dt seconds. Mutates c. Returns notable changes for the event log. */
export function updatePhysiology(c: CharacterEntity, content: Content, tick: number, dt: number, ctx: { sprinting: boolean; acting: boolean }): PhysNote[] {
  const notes: PhysNote[] = [];
  if (!c.alive) return notes;
  const caps = computeCaps(c, content, tick);
  const cond = c.conditions;
  // Bleeding & clotting.
  const br = bleedRate(c, content, caps.bleedMult);
  cond.blood = clamp(cond.blood - br * dt, 0, 100);
  for (const inj of c.injuries) { const d = content.injuries[inj.defId]; if (d?.clotting) inj.bleedFactor = Math.max(0, inj.bleedFactor * (1 - d.clotting * dt)); }
  // Pain.
  const pt = painTarget(c, content, caps.painMult);
  cond.pain = cond.pain > pt ? Math.max(pt, cond.pain - 12 * dt) : Math.min(pt, cond.pain + 60 * dt);
  // Consciousness.
  if (cond.blood < 35) cond.consciousness = 0;
  else if (cond.blood < 55) cond.consciousness -= (55 - cond.blood) * 0.6 * dt;
  else if (cond.pain > 85) cond.consciousness -= (cond.pain - 80) * 0.35 * dt; // overwhelming pain makes people pass out
  else cond.consciousness += 3 * dt;
  cond.consciousness = clamp(cond.consciousness, 0, 100);
  // Stamina & balance.
  if (ctx.sprinting) cond.stamina -= 5 * dt; else if (!ctx.acting) cond.stamina += 6 * caps.staminaRegenMult * dt;
  cond.stamina = clamp(cond.stamina, 0, 100);
  if (c.posture === 'standing' || c.posture === 'crouching') cond.balance = Math.min(100, cond.balance + 60 * caps.balanceRegenMult * dt);
  // Progression rules (immediate/delayed/ongoing consequences).
  for (const inj of c.injuries) {
    const d = content.injuries[inj.defId]; if (!d?.progression) continue;
    const elapsed = (tick - inj.createdTick) * TICK_S;
    d.progression.forEach((rule, idx) => {
      if (rule.unless && TREAT_ORDER[inj.treatment] >= TREAT_ORDER[rule.unless]) return;
      const firedCount = inj.lastFired[idx] ?? 0;
      const due = rule.everyS ? rule.afterS + firedCount * rule.everyS : rule.afterS;
      if (elapsed < due || (!rule.everyS && firedCount > 0)) return;
      inj.lastFired[idx] = firedCount + 1;
      const before = inj.severity;
      if (rule.severityDelta) inj.severity = clamp(inj.severity + rule.severityDelta, 0, rule.maxSeverity ?? 1);
      if (rule.status) c.timedStatuses.push({ id: rule.status.id, intensity: rule.status.intensity ?? 1, untilTick: rule.status.durationS ? tick + Math.round(rule.status.durationS / TICK_S) : null, source: inj.id });
      if (rule.consciousness) cond.consciousness = clamp(cond.consciousness - rule.consciousness, 0, 100);
      notes.push({ kind: 'progress', injuryId: inj.id, data: { injury: inj.id, defId: inj.defId, rule: idx, from: before, to: inj.severity, note: rule.note },
        summary: `${c.name}'s ${d.name.toLowerCase()} (${locName(inj.location)}) ${rule.severityDelta ? `worsens to ${severityLabel(inj.severity)}` : rule.note || 'develops'}` });
    });
  }
  // Damage-over-time statuses.
  for (const s of caps.statuses) {
    const sd = content.statuses[s.id]; if (!sd?.dot) continue;
    let inj = c.injuries.find((i) => i.defId === sd.dot!.injury && i.location === sd.dot!.location && i.treatment === 'none');
    if (!inj) { inj = newInjury(`${c.id}-dot-${sd.dot.injury}-${tick}`, sd.dot.injury, sd.dot.location, 0, tick, `status:${s.id}`); c.injuries.push(inj); }
    inj.severity = clamp(inj.severity + sd.dot.severityPerS * s.intensity * dt, 0, 1);
  }
  // Expire timed statuses.
  c.timedStatuses = c.timedStatuses.filter((t) => t.untilTick == null || t.untilTick > tick);
  // Threshold transitions.
  if (c.conscious && cond.consciousness < 1) { c.conscious = false; notes.push({ kind: 'unconscious', summary: `${c.name} loses consciousness`, data: { blood: round1(cond.blood), pain: round1(cond.pain) } }); }
  else if (!c.conscious && cond.consciousness >= 20 && cond.blood >= 35) { c.conscious = true; notes.push({ kind: 'wake', summary: `${c.name} comes to`, data: {} }); }
  const lethal = c.injuries.find((i) => { const d = content.injuries[i.defId]; return d?.lethalAt != null && i.severity >= d.lethalAt; });
  if (cond.blood < 20 || lethal) {
    c.alive = false; c.conscious = false;
    notes.push({ kind: 'death', summary: `${c.name} dies${lethal ? ` (${content.injuries[lethal.defId].name.toLowerCase()})` : ' from blood loss'}`, data: { blood: round1(cond.blood), cause: lethal?.id } });
  }
  return notes;
}

export function newInjury(id: string, defId: string, location: BodyLoc, severity: number, tick: number, source?: string): Injury {
  return { id, defId, location, severity: clamp(severity, 0, 1), createdTick: tick, treatment: 'none', bleedFactor: 1, fired: [], lastFired: {}, source };
}

export const LOC_NAMES: Record<BodyLoc, string> = { head: 'head', torso: 'torso', leftArm: 'left arm', rightArm: 'right arm', leftLeg: 'left leg', rightLeg: 'right leg' };
export const locName = (l: BodyLoc) => LOC_NAMES[l] || l;
const round1 = (x: number) => Math.round(x * 10) / 10;

/** Out-of-combat time skip: bleeding, progression and recovery over long periods. */
export function advanceDowntime(c: CharacterEntity, content: Content, seconds: number, startTick: number): { summary: string[]; endTick: number } {
  const log: string[] = [];
  let t = 0, tick = startTick;
  while (t < seconds && c.alive) {
    const step = Math.min(seconds - t, t < 600 ? 5 : t < 7200 ? 60 : 600);
    const ticks = Math.round(step / TICK_S); tick += ticks; t += step;
    for (const n of updatePhysiology(c, content, tick, step, { sprinting: false, acting: false })) log.push(n.summary);
    // Recovery of treated injuries.
    for (const inj of c.injuries) {
      if (inj.recoveryS == null || inj.recoveryTotalS == null) continue;
      inj.recoveryS = Math.max(0, inj.recoveryS - step);
      inj.severity = (inj.initialSeverity ?? inj.severity) * (inj.recoveryS / inj.recoveryTotalS);
    }
    const healed = c.injuries.filter((i) => i.recoveryS != null && i.severity < 0.005);
    for (const h of healed) log.push(`${content.injuries[h.defId]?.name || h.defId} (${locName(h.location)}) has fully healed`);
    c.injuries = c.injuries.filter((i) => !healed.includes(i));
    if (bleedRate(c, content) < 0.01) c.conditions.blood = Math.min(100, c.conditions.blood + (2 / 3600) * step);
    c.conditions.balance = 100;
  }
  return { summary: log, endTick: tick };
}
