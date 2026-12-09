import React, { useMemo, useState } from 'react';
import type { ReviewView } from '../../shared/protocol';
import type { Content, SimEvent, WorldState } from '../../shared/types';
import { BODY_LOCS } from '../../shared/types';
import { consequencesOf } from '../../shared/engine/timeline';
import { isChar, isObj, objectDef } from '../../shared/engine/world';
import { run } from '../store';
import { EVENT_ICON, MINOR_EVENTS, fmtT } from '../util';
import type { Mode } from './Planner';

interface Props { review: ReviewView; world: WorldState; content: Content; worldId: string; selected: string | null; setSelected: (k: string | null) => void; scrub: number; setScrub: (t: number) => void; setMode: (m: Mode) => void }

export function TimelineEditor(p: Props) {
  const { review: r, world, content } = p;
  const [hideMinor, setHideMinor] = useState(true); const [who, setWho] = useState(''); const [reveal, setReveal] = useState(false);
  const [panel, setPanel] = useState<'none' | 'insert' | 'adjust'>('none');
  const all = useMemo(() => [...r.events.map((e) => ({ e, removed: false })), ...r.removedEvents.map((e) => ({ e, removed: true }))].sort((a, b) => a.e.tick - b.e.tick || Number(a.removed) - Number(b.removed)), [r]);
  const added = new Set(r.diff.added), changed = new Set(r.diff.changed);
  const shown = all.filter(({ e }) => (!hideMinor || !MINOR_EVENTS.has(e.type)) && (!who || e.actor === who || e.target === who));
  const sel = all.find((x) => x.e.key === p.selected)?.e;
  const name = (id?: string) => (id ? world.entities[id]?.name || r.endState.entities[id]?.name || id : '—');
  const ivFor = (key: string, type: string) => r.interventions.find((i) => (i as any).eventKey === key && i.type === type);
  const add = (intervention: any) => run({ type: 'timeline', worldId: p.worldId, op: 'add', intervention });
  const edits = r.interventions.length;
  const chars = Object.values(world.entities).filter(isChar);

  return (
    <div className="col" data-testid="timeline">
      <div className="row between"><h3 style={{ margin: 0 }}>Turn {world.turn} timeline</h3><span className={`pill ${edits ? 'changed' : 'ok'}`}>{edits ? `${edits} DM edit(s)` : 'unmodified'}</span></div>
      {r.error && <div className="err small">{r.error}</div>}
      {r.warnings.map((w) => <div key={w} className="small" style={{ color: '#f0a040' }}>⚠ {w}</div>)}
      <div className="row wrap">
        <button className="primary" data-testid="approve" disabled={!!r.error} onClick={() => run({ type: 'approve', worldId: p.worldId, reveal })}>{edits ? 'Approve edited turn' : 'Approve & play'}</button>
        <label className="row small"><input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} /> reveal DM edits</label>
      </div>
      <div className="row wrap">
        <button className="small" disabled={!r.canUndo} onClick={() => run({ type: 'timeline', worldId: p.worldId, op: 'undo' })}>↶ Undo</button>
        <button className="small" disabled={!r.canRedo} onClick={() => run({ type: 'timeline', worldId: p.worldId, op: 'redo' })}>↷ Redo</button>
        <button className="small" disabled={!edits} onClick={() => run({ type: 'timeline', worldId: p.worldId, op: 'reset' })}>Reset edits</button>
        <button className="small" onClick={() => setPanel(panel === 'insert' ? 'none' : 'insert')} aria-pressed={panel === 'insert'}>+ Insert event</button>
        <button className="small" onClick={() => setPanel(panel === 'adjust' ? 'none' : 'adjust')} aria-pressed={panel === 'adjust'}>Adjust state</button>
        <button className="small ghost" onClick={() => run({ type: 'reopen', worldId: p.worldId })} title="Discard this simulation and let players change orders">Reopen planning</button>
      </div>
      <div className="row"><span className="mono small">{fmtT(p.scrub, r.startTick)}</span><input className="grow" type="range" min={r.startTick} max={r.endTick} value={p.scrub} onChange={(e) => p.setScrub(Number(e.target.value))} aria-label="Preview time" /></div>
      {panel === 'insert' && <InsertForm {...p} tick={sel ? sel.tick : p.scrub} defaultTarget={sel?.target || sel?.actor || ''} onDone={() => setPanel('none')} add={add} />}
      {panel === 'adjust' && <AdjustForm {...p} tick={sel ? sel.tick : p.scrub} defaultTarget={sel?.target || sel?.actor || ''} onDone={() => setPanel('none')} add={add} />}
      <div className="row"><label className="row small"><input type="checkbox" checked={hideMinor} onChange={(e) => setHideMinor(e.target.checked)} /> hide minor</label>
        <select className="grow" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Filter by character"><option value="">All characters</option>{chars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <div className="col" style={{ gap: 1, maxHeight: '34vh', overflow: 'auto' }} data-testid="event-list">
        {shown.map(({ e, removed }) => (
          <div key={(removed ? 'r:' : '') + e.key} className={`tl-event ${p.selected === e.key ? 'sel' : ''} ${removed ? 'removed' : ''} ${e.dm?.suppressed ? 'suppressed' : ''}`} onClick={() => { p.setSelected(e.key); p.setScrub(e.tick); }}>
            <span className="t">{fmtT(e.tick, r.startTick)}</span><span>{EVENT_ICON[e.type] || '•'}</span><span className="sum">{e.summary}</span>
            <span className="row" style={{ gap: 2 }}>{removed && <span className="pill removed">removed</span>}{added.has(e.key) && <span className="pill new">new</span>}{changed.has(e.key) && !e.dm && <span className="pill changed">changed</span>}{e.dm?.suppressed && <span className="pill dm">suppressed</span>}{e.dm?.modified && <span className="pill dm">edited</span>}{e.type.startsWith('dm') && <span className="pill dm">DM</span>}</span>
          </div>))}
        {shown.length === 0 && <div className="muted small">Nothing happened this turn.</div>}
      </div>
      {sel && <EventDetail ev={sel} all={r.events} p={p} name={name} ivFor={ivFor} add={add} removed={r.removedEvents.some((x) => x.key === sel.key)} />}
      {edits > 0 && <><h4>DM edits</h4><div className="list">{r.interventions.map((iv) => (
        <div key={iv.id} className="list-item small"><span className="grow">{iv.type === 'insert' ? `Insert ${iv.effect.kind} at ${fmtT(iv.tick, r.startTick)}` : iv.type === 'setEntity' ? `Adjust ${name(iv.target)} at ${fmtT(iv.tick, r.startTick)}` : `${iv.type} ${iv.eventKey}${iv.type === 'modify' ? ' ' + JSON.stringify(iv.changes) : ''}`}</span>
          <button className="small ghost" onClick={() => run({ type: 'timeline', worldId: p.worldId, op: 'remove', interventionId: iv.id })} aria-label="Remove edit">✕</button></div>))}</div></>}
    </div>
  );
}

function EventDetail({ ev, all, p, name, ivFor, add, removed }: { ev: SimEvent; all: SimEvent[]; p: Props; name: (id?: string) => string; ivFor: (k: string, t: string) => any; add: (iv: any) => void; removed: boolean }) {
  const { content, world } = p; const r = p.review;
  const cons = consequencesOf(all, ev.key, false).map((k) => all.find((e) => e.key === k)!).filter(Boolean);
  const causes = ev.causes.map((k) => all.find((e) => e.key === k) || r.removedEvents.find((e) => e.key === k)).filter(Boolean) as SimEvent[];
  const sup = ivFor(ev.key, 'suppress'); const mod = ivFor(ev.key, 'modify');
  const [form, setForm] = useState<Record<string, any>>({ ...ev.data });
  React.useEffect(() => setForm({ ...ev.data }), [ev.key]);
  const target = world.entities[ev.target || ''] || r.endState.entities[ev.target || ''];
  const modifiable = ['injury', 'hit', 'collision', 'pickup', 'stateChange', 'status', 'explosion'].includes(ev.type);
  const changes = (): Record<string, any> => {
    const c: Record<string, any> = {};
    for (const k of ['severity', 'injury', 'location', 'forceMult', 'knockdown', 'success', 'to', 'durationS', 'intensity', 'magnitude', 'radius']) if (k in form && JSON.stringify(form[k]) !== JSON.stringify(ev.data[k])) c[k] = form[k];
    return c;
  };
  const link = (e: SimEvent) => <a key={e.key} href="#" onClick={(x) => { x.preventDefault(); p.setSelected(e.key); p.setScrub(e.tick); }}>{EVENT_ICON[e.type]} {e.summary}</a>;
  return (
    <div className="subform" data-testid="event-detail">
      <div className="row between"><b>{EVENT_ICON[ev.type]} {ev.type}</b><span className="mono small muted">{fmtT(ev.tick, r.startTick)}</span></div>
      <div className="small">{ev.summary}</div>
      <div className="small muted">Actor: {name(ev.actor)} · Target: {name(ev.target)} · key <span className="mono">{ev.key}</span></div>
      {causes.length > 0 && <div className="small col" style={{ gap: 2 }}><b>Caused by</b>{causes.map(link)}</div>}
      {cons.length > 0 && <div className="small col" style={{ gap: 2 }}><b>Led to</b>{cons.slice(0, 12).map(link)}</div>}
      {removed ? <div className="small muted">This event no longer happens after your edits.</div> : <>
        <div className="row wrap">
          {sup ? <button className="small" onClick={() => run({ type: 'timeline', worldId: p.worldId, op: 'remove', interventionId: sup.id })}>Restore event</button>
            : !ev.type.startsWith('dm') && <button className="small danger" data-testid="suppress" onClick={() => add({ type: 'suppress', eventKey: ev.key })}>Suppress (it doesn't happen)</button>}
          {mod && <button className="small" onClick={() => run({ type: 'timeline', worldId: p.worldId, op: 'remove', interventionId: mod.id })}>Undo modification</button>}
        </div>
        {modifiable && !sup && (
          <div className="form">
            {ev.type === 'injury' && <>
              <label>Severity</label><div className="row"><input type="range" min={0} max={1} step={0.01} value={form.severity ?? 0} onChange={(e) => setForm({ ...form, severity: Number(e.target.value) })} /><span className="mono small">{Number(form.severity).toFixed(2)}</span></div>
              <label>Injury</label><select value={form.injury} onChange={(e) => setForm({ ...form, injury: e.target.value })}>{Object.entries(content.injuries).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}</select>
              <label>Location</label><select value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })}>{BODY_LOCS.map((l) => <option key={l}>{l}</option>)}</select>
            </>}
            {(ev.type === 'hit' || ev.type === 'collision') && <>
              <label>Force ×</label><div className="row"><input type="range" min={0} max={3} step={0.05} value={form.forceMult ?? 1} onChange={(e) => setForm({ ...form, forceMult: Number(e.target.value) })} /><span className="mono small">{Number(form.forceMult ?? 1).toFixed(2)}</span></div>
              {ev.type === 'hit' && isChar(target) && <><label>Location</label><select value={form.location || ''} onChange={(e) => setForm({ ...form, location: e.target.value })}>{BODY_LOCS.map((l) => <option key={l}>{l}</option>)}</select>
                <label>Knockdown</label><select value={form.knockdown === true ? 'yes' : form.knockdown === false ? 'no' : 'auto'} onChange={(e) => setForm({ ...form, knockdown: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null })}><option value="auto">decided by balance</option><option value="yes">always knocks down</option><option value="no">never knocks down</option></select></>}
            </>}
            {ev.type === 'pickup' && <><label>Succeeds</label><input type="checkbox" checked={!!form.success} onChange={(e) => setForm({ ...form, success: e.target.checked })} /></>}
            {ev.type === 'stateChange' && isObj(target) && <><label>New state</label><select value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })}>{(objectDef(content, target.defId).states || []).map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}</select></>}
            {ev.type === 'status' && <><label>Duration (s)</label><input type="number" value={form.durationS} onChange={(e) => setForm({ ...form, durationS: Number(e.target.value) })} /><label>Intensity</label><input type="number" step={0.1} value={form.intensity} onChange={(e) => setForm({ ...form, intensity: Number(e.target.value) })} /></>}
            {ev.type === 'explosion' && <><label>Magnitude</label><input type="number" value={form.magnitude} onChange={(e) => setForm({ ...form, magnitude: Number(e.target.value) })} /><label>Radius (m)</label><input type="number" step={0.1} value={form.radius} onChange={(e) => setForm({ ...form, radius: Number(e.target.value) })} /></>}
            <span /><button className="small" data-testid="apply-modify" disabled={!Object.keys(changes()).length} onClick={() => add({ type: 'modify', eventKey: ev.key, changes: changes() })}>Apply change & regenerate</button>
          </div>)}
      </>}
    </div>
  );
}

const EFFECTS = ['injure', 'damage', 'incapacitate', 'knockdown', 'impulse', 'setState', 'trigger', 'spawn', 'remove', 'status', 'kill', 'narrate'];
function InsertForm(p: Props & { tick: number; defaultTarget: string; onDone: () => void; add: (iv: any) => void }) {
  const { content, world } = p;
  const [f, setF] = useState<any>({ kind: 'injure', target: p.defaultTarget || Object.keys(world.entities)[0], injury: 'bruise', location: 'torso', severity: 0.4, dtype: 'blunt', magnitude: 4, vx: 3, vy: 0, state: '', behavior: 0, assetId: 'debris', statusId: 'stunned', durationS: 1, text: '', tick: p.tick, note: '' });
  const tgt = world.entities[f.target];
  const effect = () => {
    switch (f.kind) {
      case 'injure': return { kind: 'injure', target: f.target, injury: f.injury, location: f.location, severity: Number(f.severity) };
      case 'damage': return { kind: 'damage', target: f.target, damage: { type: f.dtype, magnitude: Number(f.magnitude), location: f.location } };
      case 'impulse': return { kind: 'impulse', target: f.target, vec: { x: Number(f.vx), y: Number(f.vy) } };
      case 'setState': return { kind: 'setState', target: f.target, state: f.state };
      case 'trigger': return { kind: 'trigger', target: f.target, behavior: Number(f.behavior) };
      case 'spawn': return { kind: 'spawn', assetId: f.assetId, pos: f.pos || (tgt ? tgt.pos : { x: 1, y: 1 }) };
      case 'status': return { kind: 'status', target: f.target, statusId: f.statusId, durationS: Number(f.durationS) };
      case 'narrate': return { kind: 'narrate', text: f.text };
      default: return { kind: f.kind, target: f.target };
    }
  };
  const needsTarget = !['spawn', 'narrate'].includes(f.kind);
  return (
    <div className="subform" data-testid="insert-form"><b>Insert event</b>
      <div className="form">
        <label>Effect</label><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Effect kind">{EFFECTS.map((k) => <option key={k}>{k}</option>)}</select>
        <label>At</label><div className="row"><input type="range" min={p.review.startTick} max={p.review.endTick - 1} value={f.tick} onChange={(e) => setF({ ...f, tick: Number(e.target.value) })} /><span className="mono small">{fmtT(f.tick, p.review.startTick)}</span></div>
        {needsTarget && <><label>Target</label><select value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} aria-label="Target">{Object.values(world.entities).filter((e) => !(isObj(e) && e.location.type !== 'world')).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></>}
        {f.kind === 'injure' && <><label>Injury</label><select value={f.injury} onChange={(e) => setF({ ...f, injury: e.target.value })}>{Object.entries(content.injuries).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}</select><label>Location</label><select value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}>{BODY_LOCS.map((l) => <option key={l}>{l}</option>)}</select><label>Severity</label><input type="number" step={0.05} min={0.01} max={1} value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })} /></>}
        {f.kind === 'damage' && <><label>Type</label><select value={f.dtype} onChange={(e) => setF({ ...f, dtype: e.target.value })}>{Object.keys(content.damageRules).map((k) => <option key={k}>{k}</option>)}</select><label>Magnitude</label><input type="number" value={f.magnitude} onChange={(e) => setF({ ...f, magnitude: e.target.value })} /></>}
        {f.kind === 'impulse' && <><label>Velocity Δ (m/s)</label><div className="row"><input type="number" value={f.vx} onChange={(e) => setF({ ...f, vx: e.target.value })} /><input type="number" value={f.vy} onChange={(e) => setF({ ...f, vy: e.target.value })} /></div></>}
        {f.kind === 'setState' && isObj(tgt) && <><label>State</label><select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}><option value="">—</option>{(objectDef(content, tgt.defId).states || []).map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}</select></>}
        {f.kind === 'trigger' && isObj(tgt) && <><label>Behavior</label><select value={f.behavior} onChange={(e) => setF({ ...f, behavior: e.target.value })}>{(objectDef(content, tgt.defId).behaviors || []).map((b, i) => <option key={i} value={i}>{b.name || b.trigger.type}</option>)}</select></>}
        {f.kind === 'spawn' && <><label>Asset</label><select value={f.assetId} onChange={(e) => setF({ ...f, assetId: e.target.value })}>{Object.entries(content.objects).filter(([k]) => !k.startsWith('__')).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}</select>
          <label>Position</label><button className="small" onClick={() => p.setMode({ kind: 'pick', label: 'Click where it appears', cb: (pos) => { setF((x: any) => ({ ...x, pos })); p.setMode({ kind: 'idle' }); } })}>{f.pos ? `(${f.pos.x.toFixed(1)}, ${f.pos.y.toFixed(1)})` : 'Pick on map'}</button></>}
        {f.kind === 'status' && <><label>Status</label><select value={f.statusId} onChange={(e) => setF({ ...f, statusId: e.target.value })}>{Object.entries(content.statuses).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}</select><label>Duration (s)</label><input type="number" value={f.durationS} onChange={(e) => setF({ ...f, durationS: e.target.value })} /></>}
        {f.kind === 'narrate' && <><label>Text</label><input value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></>}
        <label>Note</label><input value={f.note} placeholder="optional" onChange={(e) => setF({ ...f, note: e.target.value })} />
      </div>
      <div className="row"><button className="small primary" data-testid="insert-add" onClick={() => { p.add({ type: 'insert', tick: f.tick, effect: effect(), note: f.note || undefined }); p.onDone(); }}>Insert & regenerate</button><button className="small ghost" onClick={p.onDone}>Cancel</button></div>
    </div>
  );
}

function AdjustForm(p: Props & { tick: number; defaultTarget: string; onDone: () => void; add: (iv: any) => void }) {
  const { world, content } = p; const [f, setF] = useState<any>({ target: p.defaultTarget || Object.keys(world.entities)[0], tick: p.tick, posture: '', consciousness: '', blood: '', balance: '', state: '' });
  const tgt = world.entities[f.target];
  const patch = () => { const x: any = {}; if (f.pos) x.pos = f.pos; if (f.posture) x.posture = f.posture; const c: any = {}; for (const k of ['consciousness', 'blood', 'balance']) if (f[k] !== '') c[k] = Number(f[k]); if (Object.keys(c).length) x.conditions = c; if (f.state) x.state = f.state; if (f.stop) x.vel = { x: 0, y: 0 }; if (f.clear) x.clearOrders = true; return x; };
  return (
    <div className="subform"><b>Adjust state at a moment</b>
      <div className="form">
        <label>Entity</label><select value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })}>{Object.values(world.entities).filter((e) => !(isObj(e) && e.location.type !== 'world')).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        <label>At</label><div className="row"><input type="range" min={p.review.startTick} max={p.review.endTick - 1} value={f.tick} onChange={(e) => setF({ ...f, tick: Number(e.target.value) })} /><span className="mono small">{fmtT(f.tick, p.review.startTick)}</span></div>
        <label>Position</label><button className="small" onClick={() => p.setMode({ kind: 'pick', label: 'Click the new position', cb: (pos) => { setF((x: any) => ({ ...x, pos })); p.setMode({ kind: 'idle' }); } })}>{f.pos ? `(${f.pos.x.toFixed(1)}, ${f.pos.y.toFixed(1)})` : 'unchanged — pick'}</button>
        <label>Stop motion</label><input type="checkbox" checked={!!f.stop} onChange={(e) => setF({ ...f, stop: e.target.checked })} />
        {isChar(tgt) && <><label>Posture</label><select value={f.posture} onChange={(e) => setF({ ...f, posture: e.target.value })}><option value="">unchanged</option>{['standing', 'crouching', 'prone'].map((x) => <option key={x}>{x}</option>)}</select>
          {(['consciousness', 'blood', 'balance'] as const).map((k) => <React.Fragment key={k}><label>{k}</label><input type="number" placeholder={String(Math.round(tgt.conditions[k]))} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></React.Fragment>)}
          <label>Clear orders</label><input type="checkbox" checked={!!f.clear} onChange={(e) => setF({ ...f, clear: e.target.checked })} /></>}
        {isObj(tgt) && <><label>State</label><select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}><option value="">unchanged</option>{(objectDef(content, tgt.defId).states || []).map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}</select></>}
      </div>
      <div className="row"><button className="small primary" disabled={!Object.keys(patch()).length} onClick={() => { p.add({ type: 'setEntity', tick: f.tick, target: f.target, patch: patch() }); p.onDone(); }}>Apply & regenerate</button><button className="small ghost" onClick={p.onDone}>Cancel</button></div>
    </div>
  );
}
