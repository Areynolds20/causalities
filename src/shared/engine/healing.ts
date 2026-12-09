// Treatment application (in-encounter actions and downtime tools share this).
import { clamp } from '../math';
import type { CharacterEntity, Content, HealingDef, Injury } from '../types';
import { TICK_S, TREAT_ORDER, severityLabel } from './constants';
import { locName } from './physiology';

export function applicableInjuries(content: Content, c: CharacterEntity, h: HealingDef): Injury[] {
  const f = h.appliesTo || {};
  let list = c.injuries.filter((i) => {
    const d = content.injuries[i.defId]; if (!d) return false;
    if (f.tags && f.tags.length && !f.tags.some((t) => d.tags.includes(t))) return false;
    if (f.maxSeverity != null && i.severity > f.maxSeverity) return false;
    return true;
  });
  list = list.sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id));
  return f.mode === 'all' ? list : list.slice(0, 1);
}

/** Apply a healing method to a patient. Returns human-readable changes. Mutates the patient. */
export function applyHealing(content: Content, patient: CharacterEntity, healingId: string, tick: number): string[] {
  const h = content.healing[healingId]; if (!h) return ['unknown healing method'];
  const changes: string[] = [];
  const targets = applicableInjuries(content, patient, h);
  for (const eff of h.effects) {
    switch (eff.type) {
      case 'suppress':
        patient.timedStatuses.push({ id: eff.statusId, intensity: eff.intensity ?? 1, untilTick: tick + Math.round(eff.durationS / TICK_S), source: `healing:${healingId}` });
        changes.push(`${content.statuses[eff.statusId]?.name || eff.statusId} for ${Math.round(eff.durationS)} s`); break;
      case 'stabilize':
        for (const i of targets) if (TREAT_ORDER[i.treatment] < TREAT_ORDER.stabilized) { i.treatment = 'stabilized'; changes.push(`${name(content, i)} stabilized`); }
        if (!targets.length) changes.push('nothing to stabilize'); break;
      case 'treat': {
        for (const i of targets) {
          const d = content.injuries[i.defId];
          const need = d?.treatment?.minLevel || 'basic';
          if (TREAT_ORDER[eff.level] < TREAT_ORDER[need]) { i.treatment = TREAT_ORDER[i.treatment] < TREAT_ORDER.stabilized ? 'stabilized' : i.treatment; changes.push(`${name(content, i)} needs ${need} treatment (stabilized only)`); continue; }
          if (TREAT_ORDER[i.treatment] >= TREAT_ORDER[eff.level]) continue;
          i.treatment = eff.level;
          const days = (d?.treatment?.recoveryDaysPerSeverity ?? 7) * i.severity * (eff.level === 'advanced' ? 0.6 : 1);
          i.recoveryTotalS = Math.max(3600, days * 86400); i.recoveryS = i.recoveryTotalS; i.initialSeverity = i.severity;
          changes.push(`${name(content, i)} treated (${eff.level}); recovers in ~${Math.max(1, Math.round(days))} day(s)`);
        }
        if (!targets.length) changes.push('no treatable injury'); break;
      }
      case 'restore':
        for (const i of targets) {
          i.severity = clamp(i.severity - eff.amount, 0, 1);
          if (i.initialSeverity != null && i.recoveryTotalS) { i.initialSeverity = i.severity; }
          changes.push(i.severity < 0.01 ? `${name(content, i)} healed completely` : `${name(content, i)} reduced to ${severityLabel(i.severity)}`);
        }
        patient.injuries = patient.injuries.filter((i) => i.severity >= 0.01); break;
      case 'restoreCondition':
        patient.conditions[eff.condition] = clamp(patient.conditions[eff.condition] + eff.amount, 0, 100);
        changes.push(`${eff.condition} +${eff.amount}`); break;
      case 'removeStatus':
        patient.timedStatuses = patient.timedStatuses.filter((s) => s.id !== eff.statusId); changes.push(`${eff.statusId} removed`); break;
    }
  }
  if (patient.conditions.consciousness >= 20 && patient.conditions.blood >= 35 && patient.alive) patient.conscious = true;
  return changes;
}
const name = (content: Content, i: Injury) => `${content.injuries[i.defId]?.name || i.defId} (${locName(i.location)})`;
