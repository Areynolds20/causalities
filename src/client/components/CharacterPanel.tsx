import React from 'react';
import type { CharacterEntity, Content, WorldState } from '../../shared/types';
import { computeCaps, bleedRate, locName } from '../../shared/engine/physiology';
import { carriedItems, objectDef } from '../../shared/engine/world';
import { TICK_S } from '../../shared/engine/constants';
import { COND_COLORS, sevColor, severityLabel } from '../util';

export function CharacterPanel({ c, world, content, full }: { c: CharacterEntity; world: WorldState; content: Content; full: boolean }) {
  const caps = computeCaps(c, content, world.tick); const br = bleedRate(c, content);
  const items = carriedItems(world, c.id);
  const a = c.orders.active; const ad = a ? content.actions[a.actionId] : null;
  return (
    <div className="col" data-testid="character-panel">
      <div className="row between"><h3 style={{ margin: 0 }}>{c.name}</h3>
        <span className={`pill ${!c.alive ? 'bad' : !c.conscious ? 'warn' : 'ok'}`}>{!c.alive ? 'dead' : !c.conscious ? 'unconscious' : c.posture}</span></div>
      {full && (
        <div className="col" style={{ gap: 4 }}>
          {(['consciousness', 'blood', 'stamina', 'pain', 'balance'] as const).map((k) => (
            <div className="cond" key={k} title={k === 'pain' ? 'Higher is worse' : undefined}>
              <span className="muted">{k}</span><div className="bar"><div style={{ width: `${Math.max(0, Math.min(100, c.conditions[k]))}%`, background: COND_COLORS[k] }} /></div>
              <span className="mono small">{Math.round(c.conditions[k])}</span>
            </div>))}
          {br > 0.05 && <div className="small" style={{ color: '#ff8080' }}>Bleeding {br.toFixed(2)}% blood/s — about {Math.max(0, Math.round((c.conditions.blood - 35) / br))} s until collapse</div>}
        </div>)}
      {ad && <div className="small"><b>Doing:</b> {ad.name} — {a!.phase}{a!.phase === 'windup' ? ` (active in ${((a!.activeStart - world.tick) * TICK_S).toFixed(2)} s)` : ''}</div>}
      {c.orders.move && <div className="small"><b>Moving</b> {c.orders.move.gait} to ({c.orders.move.target.x.toFixed(1)}, {c.orders.move.target.y.toFixed(1)}){c.orders.move.stop ? ', stopping there' : ''}</div>}
      <h4>Injuries</h4>
      {c.injuries.length === 0 ? <div className="muted small">None</div> : (
        <div className="list" data-testid="injury-list">{[...c.injuries].sort((x, y) => y.severity - x.severity).map((i) => {
          const d = content.injuries[i.defId]; const contributes = (d?.statuses || []).filter((s) => !s.locations || s.locations.includes(i.location)).map((s) => content.statuses[s.id]?.name).filter(Boolean);
          return (
            <div key={i.id} className="list-item" title={d?.description}>
              <div className="inj-sev" style={{ background: sevColor(i.severity) }} />
              <div className="grow col" style={{ gap: 1 }}>
                <div className="row between"><b>{d?.name || i.defId}</b><span className="small muted">{locName(i.location)}</span></div>
                <div className="small muted">{severityLabel(i.severity)}{full ? ` (${Math.round(i.severity * 100)}%)` : ''} · {i.treatment === 'none' ? 'untreated' : i.treatment}
                  {i.recoveryS != null && full ? ` · heals in ~${Math.max(1, Math.round(i.recoveryS / 86400))} d` : ''}{d?.bleed && i.treatment !== 'basic' && i.treatment !== 'advanced' && i.bleedFactor > 0.05 ? ' · bleeding' : ''}</div>
                {full && contributes.length > 0 && <div className="small" style={{ color: '#c9a8ff' }}>→ {contributes.join(', ')}</div>}
              </div>
            </div>);
        })}</div>)}
      {full && <>
        <h4>Status effects</h4>
        {caps.statuses.length === 0 ? <div className="muted small">None</div> : <div className="row wrap" style={{ gap: 4 }}>{caps.statuses.map((s) => (
          <span key={s.id + (s.limb || '')} className="pill" style={{ borderColor: s.color, color: s.color }} title={content.statuses[s.id]?.description}>{s.name}{s.limb ? ` (${locName(s.limb)})` : ''} {Math.round(Math.min(1, s.intensity) * 100)}%</span>))}</div>}
        <div className="small muted">Move ×{caps.accelMult.toFixed(2)} · top speed ×{caps.maxSpeedMult.toFixed(2)} · reaction +{caps.reactionAdd.toFixed(2)} s · grip L {Math.round(caps.grip.left * 100)}% R {Math.round(caps.grip.right * 100)}%</div>
      </>}
      <h4>Equipment</h4>
      <div className="small col" style={{ gap: 2 }}>
        <div>Left hand: <b>{c.hands.left ? world.entities[c.hands.left]?.name : '—'}</b> · Right hand: <b>{c.hands.right ? world.entities[c.hands.right]?.name : '—'}</b></div>
        {items.filter((i) => i.location.type === 'equipped').map((i) => <div key={i.id}>Worn: {i.name} <span className="muted">({(i.location as any).slot})</span></div>)}
        {full && items.filter((i) => i.location.type === 'inventory').length > 0 && <div>Pack: {items.filter((i) => i.location.type === 'inventory').map((i) => i.name).join(', ')}</div>}
        {full && <div className="muted">Str {c.sheet.attributes.strength} · Agi {c.sheet.attributes.agility} · Tou {c.sheet.attributes.toughness} · Wil {c.sheet.attributes.willpower} · {c.sheet.body.mass} kg</div>}
        {full && c.sheet.abilities.length > 0 && <div>Abilities: {c.sheet.abilities.map((a) => content.actions[a]?.name || a).join(', ')}</div>}
      </div>
    </div>
  );
}

export function EntityTooltip({ id, world, content, dm }: { id: string; world: WorldState; content: Content; dm: boolean }) {
  const e = world.entities[id]; if (!e) return null;
  if (e.kind === 'character') return (
    <div><b>{e.name}</b> <span className="muted">{!e.alive ? 'dead' : !e.conscious ? 'unconscious' : e.posture}</span>
      {e.injuries.length > 0 && <div className="small">{e.injuries.slice(0, 5).map((i) => `${severityLabel(i.severity)} ${content.injuries[i.defId]?.name?.toLowerCase() || i.defId} (${locName(i.location)})`).join(', ')}</div>}
      {(e.hands.left || e.hands.right) && <div className="small muted">Holding {[e.hands.left, e.hands.right].filter(Boolean).map((x) => world.entities[x!]?.name).join(' & ')}</div>}
    </div>);
  const d = objectDef(content, e.defId); const st = d.states?.find((s) => s.id === e.state);
  return <div><b>{e.name}</b>{st?.label ? <span className="muted"> — {st.label}</span> : null}{dm && e.durability >= 0 && d.durability < 900 ? <div className="small muted">durability {Math.round(e.durability)}/{d.durability}</div> : null}{e.hidden && <div className="small" style={{ color: '#a989ff' }}>Hidden from players</div>}{d.pickup && <div className="small muted">Can be picked up</div>}</div>;
}
