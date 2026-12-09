import React from 'react';
import type { ActionOrder, CharacterEntity, Content, Gait, HeightName, MoveOrder, WorldState } from '../../shared/types';
import { checkRequirements, describeOrder } from '../../shared/engine/actions';
import { computeCaps } from '../../shared/engine/physiology';
import { carriedItems, objectDef } from '../../shared/engine/world';
import { HEIGHT_BANDS } from '../../shared/engine/constants';

export interface Draft { move: MoveOrder | 'stop' | null; actions: ActionOrder[] | null; cancelActive: boolean }
export const emptyDraft = (): Draft => ({ move: null, actions: null, cancelActive: false });
export type Mode = { kind: 'idle' } | { kind: 'action'; order: Omit<ActionOrder, 'id'> } | { kind: 'place'; what: any } | { kind: 'terrain'; terrainId: string } | { kind: 'pick'; label: string; cb: (p: { x: number; y: number }, id: string | null) => void };

const SELF_KINDS = new Set(['posture', 'drop', 'stow', 'draw', 'equip', 'unequip', 'use', 'wait', 'guard']);
const ITEM_KINDS = new Set(['throw', 'drop', 'stow', 'use', 'draw', 'equip', 'unequip', 'give']);

export interface PlannerProps {
  c: CharacterEntity; world: WorldState; content: Content; draft: Draft; setDraft: (d: Draft) => void; mode: Mode; setMode: (m: Mode) => void;
  height: HeightName; setHeight: (h: HeightName) => void; gait: Gait; setGait: (g: Gait) => void; stop: boolean; setStop: (s: boolean) => void;
  healingId: string; setHealingId: (h: string) => void; locked: boolean;
}

export function Planner(p: PlannerProps) {
  const { c, world, content, draft } = p;
  const caps = computeCaps(c, content, world.tick);
  const queue = draft.actions ?? c.orders.queue;
  const items = carriedItems(world, c.id);
  const avail = (actionId: string, extra: Partial<ActionOrder> = {}) => checkRequirements(world, content, c, actionId, { id: 'probe', actionId, ...extra } as ActionOrder, caps);
  const addAction = (order: Omit<ActionOrder, 'id'>) => {
    const def = content.actions[order.actionId];
    if (SELF_KINDS.has(def.kind)) { p.setDraft({ ...draft, actions: [...queue, { ...order, id: `c${Date.now()}${Math.random()}` }] }); p.setMode({ kind: 'idle' }); }
    else p.setMode({ kind: 'action', order: { ...order, height: def.heights && !def.heights.includes(p.height) ? def.heights[0] : p.height } });
  };
  const btn = (key: string, actionId: string, label: string, icon: string, extra: Partial<ActionOrder> = {}) => {
    const def = content.actions[actionId]; if (!def) return null;
    const a = avail(actionId, extra); const enabled = !p.locked && (a.ok || queue.length > 0 || !!c.orders.active);
    const active = p.mode.kind === 'action' && p.mode.order.actionId === actionId && p.mode.order.itemId === extra.itemId;
    return <button key={key} className={`action-btn ${active ? 'on' : ''}`} disabled={!enabled} title={`${def.description || def.name}${a.ok ? '' : ` — currently: ${a.reason}`}`} onClick={() => addAction({ actionId, ...extra })} data-action={actionId}>
      <span className="ico">{icon}</span>{label}{!a.ok && enabled && <span className="small" style={{ color: '#f0a040' }}>later</span>}</button>;
  };
  const basic = Object.entries(content.actions).filter(([id, d]) => !d.hidden && !ITEM_KINDS.has(d.kind) && d.kind !== 'treat' && (!d.ability || c.sheet.abilities.includes(id)) && !(d.requires?.weaponAction));
  const weaponActs = new Set<string>(); for (const h of ['left', 'right'] as const) { const id = c.hands[h]; const it = id ? world.entities[id] : null; if (it && it.kind === 'object') for (const a of objectDef(content, it.defId).weapon?.actions || []) weaponActs.add(a); }
  const healings = Object.entries(content.healing).filter(([, h]) => !h.consumesItem || items.some((i) => i.defId === h.consumesItem));
  const hb = (h: HeightName, color: string) => { const [lo, hi] = HEIGHT_BANDS[h]; return <div key={h} className={`band ${p.height === h ? 'on' : ''}`} title={`${h} (${lo}–${hi} m)`} onClick={() => p.setHeight(h)} style={{ background: color, bottom: `${(lo / 1.9) * 100}%`, height: `${((hi - lo) / 1.9) * 100}%` }} />; };

  return (
    <div className="col" data-testid="planner">
      <h4>Movement</h4>
      <div className="row wrap">
        <div className="seg">{(['walk', 'run', 'sprint'] as Gait[]).map((g) => <button key={g} aria-pressed={p.gait === g} onClick={() => p.setGait(g)}>{g}</button>)}</div>
        <label className="row" title="Brake to stop on the destination, or keep momentum through it"><input type="checkbox" checked={p.stop} onChange={(e) => p.setStop(e.target.checked)} /> stop there</label>
      </div>
      <div className="row wrap small">
        <span className="muted grow">{draft.move === 'stop' ? 'Will try to stop.' : draft.move ? `To (${draft.move.target.x.toFixed(1)}, ${draft.move.target.y.toFixed(1)}) · ${draft.move.gait}${draft.move.stop ? '' : ' · run through'}` : c.orders.move ? 'Continuing current movement.' : 'Click the map to move.'}</span>
        <button className="small" disabled={p.locked} onClick={() => p.setDraft({ ...draft, move: 'stop' })}>Stop</button>
        {draft.move && <button className="small ghost" onClick={() => p.setDraft({ ...draft, move: null })}>Undo</button>}
      </div>
      <h4>Actions</h4>
      <div className="height-pick">
        <div className="silhouette" title="Strike height">{hb('high', '#e05555')}{hb('mid', '#f0a040')}{hb('low', '#5aa2ff')}</div>
        <div className="col" style={{ gap: 4 }}>
          <div className="seg">{(['low', 'mid', 'high'] as HeightName[]).map((h) => <button key={h} aria-pressed={p.height === h} onClick={() => p.setHeight(h)}>{h}</button>)}</div>
          <span className="small muted">High strikes pass over crouching or fallen targets. Low strikes hit the legs.</span>
        </div>
      </div>
      <div className="action-grid">
        {basic.map(([id, d]) => btn(id, id, d.name.replace(' / Pick up', '').replace('Drop prone', 'Prone'), d.icon || '•'))}
        {[...weaponActs].map((id) => content.actions[id] && btn(`w-${id}`, id, content.actions[id].name.replace(' weapon', ''), content.actions[id].icon || '•'))}
      </div>
      {items.length > 0 && <>
        <h4>Items</h4>
        <div className="col" style={{ gap: 4 }}>{items.map((it) => {
          const d = objectDef(content, it.defId); const loc = it.location;
          return (<div key={it.id} className="list-item" style={{ flexWrap: 'wrap' }}>
            <span>{d.appearance.glyph} {it.name}</span><span className="muted small grow">{loc.type === 'held' ? `${loc.hand} hand` : loc.type === 'equipped' ? 'worn' : 'pack'}</span>
            {loc.type === 'held' && <>{btn(`t${it.id}`, 'throw', 'Throw', '🎯', { itemId: it.id, hand: loc.hand })}{btn(`d${it.id}`, 'drop', 'Drop', '⬇️', { itemId: it.id, hand: loc.hand })}{btn(`s${it.id}`, 'stow', 'Stow', '🎒', { itemId: it.id, hand: loc.hand })}{btn(`g${it.id}`, 'give', 'Give', '🤝', { itemId: it.id, hand: loc.hand })}{d.consumable && btn(`u${it.id}`, 'use', 'Use', '🧪', { itemId: it.id, hand: loc.hand })}</>}
            {loc.type === 'inventory' && btn(`dr${it.id}`, 'draw', 'Draw', '📤', { itemId: it.id })}
            {d.armor && loc.type !== 'equipped' && btn(`e${it.id}`, 'equip', 'Wear', '🛡️', { itemId: it.id })}
            {loc.type === 'equipped' && btn(`ue${it.id}`, 'unequip', 'Remove', '🧥', { itemId: it.id })}
          </div>);
        })}</div>
      </>}
      {content.actions.treat && healings.length > 0 && <>
        <h4>Treatment</h4>
        <div className="row"><select className="grow" value={p.healingId} onChange={(e) => p.setHealingId(e.target.value)} aria-label="Healing method">{healings.map(([id, h]) => <option key={id} value={id}>{h.name} ({h.durationS}s{h.consumesItem ? `, uses ${content.objects[h.consumesItem]?.name || h.consumesItem}` : ''})</option>)}</select>
          {btn('treat', 'treat', 'Treat', '🩹', { healingId: p.healingId || healings[0][0] })}</div>
        <span className="small muted">Click your own token to treat yourself.</span>
      </>}
      <h4>Queue</h4>
      {c.orders.active && <label className="row small"><input type="checkbox" checked={draft.cancelActive} disabled={p.locked} onChange={(e) => p.setDraft({ ...draft, cancelActive: e.target.checked })} /> Abandon current {content.actions[c.orders.active.actionId]?.name?.toLowerCase()} (windup only)</label>}
      {queue.length === 0 ? <div className="muted small">No queued actions{c.orders.active ? ' after the current one' : ''}.</div> : (
        <div className="list" data-testid="queue">{queue.map((o, i) => (
          <div key={o.id} className="list-item"><span className="mono small">{i + 1}.</span><span className="grow">{content.actions[o.actionId]?.icon} {describeOrder(content, o)}{o.itemId ? ` — ${world.entities[o.itemId]?.name || ''}` : ''}</span>
            <button className="small ghost" disabled={p.locked} onClick={() => p.setDraft({ ...draft, actions: queue.filter((_, j) => j !== i) })} aria-label="Remove">✕</button></div>))}
          <button className="small ghost" disabled={p.locked} onClick={() => p.setDraft({ ...draft, actions: [] })}>Clear queue</button>
        </div>)}
      {p.mode.kind === 'action' && <div className="small" style={{ color: '#f0c46a' }}>Click the map to aim {content.actions[p.mode.order.actionId]?.name?.toLowerCase()}. Right-click or Esc cancels.</div>}
    </div>
  );
}
