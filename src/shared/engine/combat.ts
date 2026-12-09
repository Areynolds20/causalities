// Damage → injuries, armor and hit locations.
import { clamp, intervalOverlap, sub, angleOf, wrapAngle, type Vec2 } from '../math';
import { keyedRandom } from '../rng';
import type { BodyLoc, CharacterEntity, Content, DamageSpec, ObjectEntity, WorldState } from '../types';
import { REGION_BANDS } from './constants';
import { charHeight, isObj, objectDef } from './world';

export interface InjuryPlan { defId: string; location: BodyLoc; severity: number; rule: number }

export function armorAt(world: WorldState, content: Content, c: CharacterEntity, loc: BodyLoc, type: string): { reduction: number; items: string[] } {
  let reduction = 0; const items: string[] = [];
  for (const e of Object.values(world.entities)) {
    if (!isObj(e) || e.removed || e.location.type !== 'equipped' || e.location.by !== c.id) continue;
    const a = objectDef(content, e.defId).armor; if (!a || !a.covers.includes(loc)) continue;
    const r = a.protection[type] ?? 0; if (r > 0) { reduction += r; items.push(e.id); }
  }
  return { reduction, items };
}

/** Effective magnitude after armor and toughness. */
export function mitigate(world: WorldState, content: Content, c: CharacterEntity, dmg: { type: string; magnitude: number; location: BodyLoc }) {
  const armor = armorAt(world, content, c, dmg.location, dmg.type);
  const tough = 1 - clamp((c.sheet.attributes.toughness - 10) * 0.035, -0.3, 0.3);
  return { magnitude: Math.max(0, (dmg.magnitude - armor.reduction) * tough), armor };
}

export function planInjuries(content: Content, seed: string, idParts: (string | number)[], type: string, magnitude: number, location: BodyLoc): InjuryPlan[] {
  const rules = content.damageRules[type] || content.damageRules['blunt'] || [];
  const out: InjuryPlan[] = [];
  rules.forEach((r, i) => {
    if (magnitude < r.minMag || (r.maxMag != null && magnitude >= r.maxMag)) return;
    if (r.locations && !r.locations.includes(location)) return;
    if (r.chance != null && r.chance < 1 && keyedRandom(seed, ...idParts, 'rule', i) >= r.chance) return;
    const sev = clamp(r.severity.base + r.severity.perMag * magnitude, 0, r.severity.max ?? 1);
    if (sev < 0.02 || !content.injuries[r.injury]) return;
    out.push({ defId: r.injury, location, severity: Math.round(sev * 1000) / 1000, rule: i });
  });
  return out;
}

const LIMBS: BodyLoc[] = ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
export function resolveLocationSpec(spec: DamageSpec['location'], seed: string, ...parts: (string | number)[]): BodyLoc {
  const r = keyedRandom(seed, ...parts, 'loc');
  if (!spec || spec === 'random') return (['head', 'torso', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as BodyLoc[])[Math.floor(r * 7)];
  if (spec === 'legs') return r < 0.5 ? 'leftLeg' : 'rightLeg';
  if (spec === 'upper') return (['head', 'torso', 'leftArm', 'rightArm'] as BodyLoc[])[Math.floor(r * 4)];
  return spec;
}

/**
 * Hit location from the strike's vertical band and approach side.
 * Torso hits may land on the arm facing the attacker; guarded frontal head/torso blows land on arms.
 */
export function hitLocation(target: CharacterEntity, band: [number, number], from: Vec2, seed: string, idParts: (string | number)[], guarded: boolean): { loc: BodyLoc; guardedHit: boolean } {
  const h = charHeight(target);
  const r = keyedRandom(seed, ...idParts, 'hitloc');
  const toAtt = angleOf(sub(from, target.pos)); const rel = wrapAngle(toAtt - target.facing);
  const sideArm: BodyLoc = rel > 0 ? 'leftArm' : 'rightArm'; // +angle = attacker on target's left (y-down maps consistently)
  const frontal = Math.abs(rel) < 1.2;
  if (target.posture === 'prone') {
    const opts: BodyLoc[] = ['torso', 'torso', 'leftLeg', 'rightLeg', 'head', sideArm]; return { loc: opts[Math.floor(r * opts.length)], guardedHit: false };
  }
  const ov = (k: keyof typeof REGION_BANDS) => intervalOverlap(band[0], band[1], REGION_BANDS[k][0] * h, REGION_BANDS[k][1] * h);
  const scores: [BodyLoc | 'legs', number][] = [['head', ov('head')], ['torso', ov('torso')], ['legs', ov('legs')]];
  scores.sort((a, b) => b[1] - a[1]);
  let loc: BodyLoc;
  const best = scores[0][0];
  if (best === 'legs') loc = keyedRandom(seed, ...idParts, 'leg') < 0.5 ? 'leftLeg' : 'rightLeg';
  else if (best === 'torso' && r < 0.25) loc = sideArm; else loc = best as BodyLoc;
  if (guarded && frontal && (loc === 'head' || loc === 'torso')) return { loc: sideArm, guardedHit: true };
  return { loc, guardedHit: false };
}

export function objectDamageFrom(mag: number) { return mag; }
export function isFragile(content: Content, o: ObjectEntity) { return objectDef(content, o.defId).durability < 900; }
