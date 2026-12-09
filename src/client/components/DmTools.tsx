import React, { useEffect, useState } from 'react';
import type { CampaignView, CharacterRecord } from '../../shared/protocol';
import type { CharacterEntity, Content, ObjectEntity, WorldState } from '../../shared/types';
import { BODY_LOCS } from '../../shared/types';
import { isChar, isObj, objectDef } from '../../shared/engine/world';
import { api, run, toast, tryApi } from '../store';
import { SchemaForm, type Field } from './SchemaForm';
import { SCHEMAS } from './schemas';
import { Swatch } from './AssetLibrary';
import type { Mode } from './Planner';

const edit = (worldId: string, ops: any[], ok?: string) => run({ type: 'editWorld', worldId, ops }, ok);

export function EncounterTools({ view, world, content, selected, setSelected, mode, setMode, templates }: { view: CampaignView; world: WorldState; content: Content; selected: string | null; setSelected: (s: string | null) => void; mode: Mode; setMode: (m: Mode) => void; templates: any[] }) {
  const [q, setQ] = useState(''); const [tab, setTab] = useState<'objects' | 'people' | 'terrain'>('objects');
  const sel = selected ? world.entities[selected] : null; const s = q.toLowerCase();
  const objs = Object.entries(content.objects).filter(([k, d]) => !k.startsWith('__') && (!s || d.name.toLowerCase().includes(s) || k.toLowerCase().includes(s)));
  const unplaced = view.characters.filter((c) => !c.worldId || !Object.keys(world.entities).includes(c.id));
  const placing = (what: any) => mode.kind === 'place' && JSON.stringify(mode.what) === JSON.stringify(what);
  return (
    <div className="col" data-testid="encounter-tools">
      <div className="tabs">{(['objects', 'people', 'terrain'] as const).map((t) => <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'objects' && <>
        <input placeholder="Search objects…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search objects" />
        <div className="asset-grid" style={{ maxHeight: 260, overflow: 'auto' }}>{objs.map(([k, d]) => (
          <div key={k} className={`asset-tile ${placing({ type: 'object', defId: k }) ? 'sel' : ''}`} onClick={() => setMode({ kind: 'place', what: { type: 'object', defId: k } })} data-place={k}>
            <Swatch a={{ kind: 'object', data: d }} /><span>{d.name}</span></div>))}</div>
      </>}
      {tab === 'people' && <>
        <h4>Campaign characters</h4>
        {unplaced.length === 0 ? <div className="muted small">All characters are placed (or none exist).</div> : unplaced.map((c) => (
          <div key={c.id} className={`list-item clickable ${placing({ type: 'character', characterId: c.id }) ? 'selected' : ''}`} onClick={() => setMode({ kind: 'place', what: { type: 'character', characterId: c.id } })}>
            <span className="grow">{c.name}</span><span className="small muted">{c.worldId && c.worldId !== world.id ? 'in another encounter' : 'place'}</span></div>))}
        <h4>From template (NPCs)</h4>
        {templates.map((t) => (
          <div key={t.id} className={`list-item clickable ${placing({ type: 'template', templateId: t.key }) ? 'selected' : ''}`} onClick={() => setMode({ kind: 'place', what: { type: 'template', templateId: t.key } })}>
            <Swatch a={t} /><span className="grow">{t.name}</span></div>))}
      </>}
      {tab === 'terrain' && <>
        <span className="small muted">Choose a surface, then drag a rectangle on the map.</span>
        {Object.entries(content.terrains).map(([k, t]) => (
          <div key={k} className={`list-item clickable ${mode.kind === 'terrain' && mode.terrainId === k ? 'selected' : ''}`} onClick={() => setMode({ kind: 'terrain', terrainId: k })}>
            <div className="swatch" style={{ background: t.appearance.color }} /><span className="grow">{t.label || k}</span><span className="small muted">μ {t.friction}</span></div>))}
        <h4>Regions</h4>
        {world.terrain.map((t) => <div key={t.id} className="list-item small"><span className="grow">{t.label || t.terrainId}</span><button className="small ghost" onClick={() => edit(world.id, [{ op: 'removeTerrain', id: t.id }])} aria-label="Remove region">✕</button></div>)}
      </>}
      {(mode.kind === 'place' || mode.kind === 'terrain') && <div className="small" style={{ color: '#f0c46a' }}>{mode.kind === 'place' ? 'Click the map to place (repeatable). Right-click/Esc to stop.' : 'Drag on the map to paint terrain.'}</div>}
      <hr />
      {sel ? <Inspector view={view} world={world} content={content} e={sel} onRemoved={() => setSelected(null)} setMode={setMode} /> : <div className="muted small">Select something on the map to inspect it. Drag to pan, scroll to zoom.</div>}
    </div>
  );
}

function Inspector({ view, world, content, e, onRemoved, setMode }: { view: CampaignView; world: WorldState; content: Content; e: CharacterEntity | ObjectEntity; onRemoved: () => void; setMode: (m: Mode) => void }) {
  const [inj, setInj] = useState({ defId: 'bruise', location: 'torso', severity: 0.3 }); const [heal, setHeal] = useState(Object.keys(content.healing)[0] || ''); const [give, setGive] = useState({ defId: 'knife', where: 'inventory' });
  const W = world.id; const locked = view.session?.phase === 'review';
  return (
    <div className="col" data-testid="inspector">
      <div className="row between"><h3 style={{ margin: 0 }}>{e.name}</h3><span className="pill">{isChar(e) ? (e.characterId ? 'character' : 'NPC') : objectDef(content, e.defId).name}</span></div>
      {locked && <div className="small" style={{ color: '#f0a040' }}>Map editing is locked while a turn is under review.</div>}
      <div className="row wrap">
        <label className="row small"><input type="checkbox" checked={!!e.hidden} disabled={locked} onChange={(x) => edit(W, [{ op: 'updateEntity', id: e.id, patch: { hidden: x.target.checked } }])} /> hidden from players</label>
        <button className="small" disabled={locked} onClick={() => setMode({ kind: 'pick', label: `Click the new position for ${e.name}`, cb: (p) => { edit(W, [{ op: 'moveEntity', id: e.id, pos: p }]); setMode({ kind: 'idle' }); } })}>Move…</button>
        <button className="small danger" disabled={locked} onClick={() => { edit(W, [{ op: 'removeEntity', id: e.id }]); onRemoved(); }}>Remove</button>
      </div>
      {isObj(e) && <div className="form">
        <label>State</label><select value={e.state} disabled={locked} onChange={(x) => edit(W, [{ op: 'updateEntity', id: e.id, patch: { state: x.target.value } }])}>{(objectDef(content, e.defId).states || [{ id: e.state }]).map((s: any) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}</select>
        <label>Durability</label><input type="number" disabled={locked} defaultValue={Math.round(e.durability)} onBlur={(x) => edit(W, [{ op: 'updateEntity', id: e.id, patch: { durability: Number(x.target.value) } }])} />
        <label>Rotate</label><div className="row"><button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'updateEntity', id: e.id, patch: { rot: (e.rot || 0) - Math.PI / 4 } }])}>⟲ 45°</button><button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'updateEntity', id: e.id, patch: { rot: (e.rot || 0) + Math.PI / 4 } }])}>⟳ 45°</button></div>
      </div>}
      {isChar(e) && <>
        <div className="form">
          <label>Controlled by</label><select value={e.controller.userId || ''} disabled={locked} onChange={(x) => edit(W, [{ op: 'updateEntity', id: e.id, patch: { controllerUserId: x.target.value || null } }])} aria-label="Controller">
            <option value="">DM (NPC)</option>{view.members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>
          {(['consciousness', 'blood', 'stamina', 'balance'] as const).map((k) => <React.Fragment key={k}><label>{k}</label><input type="range" min={0} max={100} disabled={locked} defaultValue={Math.round(e.conditions[k])} onMouseUp={(x) => edit(W, [{ op: 'adjustCharacter', id: e.id, conditions: { [k]: Number((x.target as HTMLInputElement).value) } }])} aria-label={k} /></React.Fragment>)}
          <label>Posture</label><select value={e.posture} disabled={locked} onChange={(x) => edit(W, [{ op: 'adjustCharacter', id: e.id, posture: x.target.value }])}>{['standing', 'crouching', 'prone'].map((p) => <option key={p}>{p}</option>)}</select>
        </div>
        <h4>Injuries</h4>
        {e.injuries.map((i) => <div key={i.id} className="list-item small"><span className="grow">{content.injuries[i.defId]?.name} · {i.location} · {Math.round(i.severity * 100)}% · {i.treatment}</span><button className="small ghost" disabled={locked} onClick={() => edit(W, [{ op: 'adjustCharacter', id: e.id, removeInjury: i.id }])} aria-label="Remove injury">✕</button></div>)}
        <div className="row wrap"><select value={inj.defId} onChange={(x) => setInj({ ...inj, defId: x.target.value })}>{Object.entries(content.injuries).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}</select>
          <select value={inj.location} onChange={(x) => setInj({ ...inj, location: x.target.value })}>{BODY_LOCS.map((l) => <option key={l}>{l}</option>)}</select>
          <input type="number" step={0.05} min={0.01} max={1} style={{ width: 70 }} value={inj.severity} onChange={(x) => setInj({ ...inj, severity: Number(x.target.value) })} />
          <button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'adjustCharacter', id: e.id, addInjury: inj }])}>Add injury</button></div>
        <div className="row"><select className="grow" value={heal} onChange={(x) => setHeal(x.target.value)}>{Object.entries(content.healing).map(([k, h]) => <option key={k} value={k}>{h.name}</option>)}</select><button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'adjustCharacter', id: e.id, healingId: heal }], 'Treatment applied')}>Apply treatment</button></div>
        <div className="row wrap"><select value={give.defId} onChange={(x) => setGive({ ...give, defId: x.target.value })}>{Object.entries(content.objects).filter(([, d]) => d.pickup).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}</select>
          <select value={give.where} onChange={(x) => setGive({ ...give, where: x.target.value })}>{['inventory', 'right', 'left', 'equipped'].map((w) => <option key={w}>{w}</option>)}</select>
          <button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'giveItem', characterId: e.id, ...give }])}>Give item</button></div>
        <div className="row wrap"><button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'clearOrders', id: e.id }])}>Clear orders</button>{!e.alive || !e.conscious ? <button className="small" disabled={locked} onClick={() => edit(W, [{ op: 'adjustCharacter', id: e.id, revive: true }])}>Revive</button> : null}</div>
      </>}
    </div>
  );
}

const SHEET_FIELDS: Field[] = [
  ...(SCHEMAS.characterTemplate.filter((f) => ['attributes', 'body', 'movement', 'appearance', 'skinId', 'abilities'].includes(f.k))),
  { k: 'dominant', label: 'dominant hand', t: 'select', opts: [['right', 'right'], ['left', 'left']] },
  { k: 'skills', t: 'kv', numeric: true, hint: 'Campaign skills, e.g. medicine 3' }, { k: 'custom', label: 'campaign characteristics', t: 'kv', hint: 'Anything your setting needs: faction, sanity, cyberware…' },
  { k: 'notes', t: 'textarea' },
];

export function CharactersPanel({ view, content, templates, isDm }: { view: CampaignView; content: Content; templates: any[]; isDm: boolean }) {
  const [sel, setSel] = useState<string | null>(null); const [nc, setNc] = useState({ name: '', templateId: '', controllerUserId: '' });
  const [draft, setDraft] = useState<any>(null); const [heal, setHeal] = useState(''); const [hours, setHours] = useState(24); const [log, setLog] = useState<string[]>([]);
  const c = view.characters.find((x) => x.id === sel) || null;
  useEffect(() => { setDraft(c ? { name: c.name, controllerUserId: c.controllerUserId, sheet: structuredClone(c.sheet), items: c.state.items.map((i) => ({ id: i.id, defId: i.defId, where: i.location.type === 'held' ? (i.location as any).hand : i.location.type })) } : null); setLog([]); }, [sel, c?.updatedAt]);
  const cid = view.campaign.id; const canCreate = isDm || view.campaign.settings.allowPlayerCharacters;
  const worldName = (id: string | null) => (id ? view.worlds.find((w) => w.id === id)?.name || (id === view.activeWorldId ? 'the current encounter' : 'an encounter') : 'not placed');
  return (
    <div className="col" data-testid="characters-panel">
      {canCreate && <div className="subform"><b className="small">New character</b>
        <input placeholder="Name" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} aria-label="Character name" />
        <select value={nc.templateId} onChange={(e) => setNc({ ...nc, templateId: e.target.value })} aria-label="Template"><option value="">Blank sheet</option>{templates.filter((t) => isDm || !t.data.npc).map((t) => <option key={t.id} value={t.key}>{t.name}</option>)}</select>
        {isDm && <select value={nc.controllerUserId} onChange={(e) => setNc({ ...nc, controllerUserId: e.target.value })} aria-label="Assign to"><option value="">Unassigned (NPC)</option>{view.members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>}
        <button className="primary small" disabled={!nc.name.trim()} onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${cid}/characters`, { name: nc.name, templateId: nc.templateId || undefined, controllerUserId: nc.controllerUserId || null }, 'Character created'); if (r) { setSel(r.id); setNc({ name: '', templateId: '', controllerUserId: '' }); } }}>Create</button></div>}
      <div className="list">{view.characters.map((x) => (
        <div key={x.id} className={`list-item clickable ${sel === x.id ? 'selected' : ''}`} onClick={() => setSel(x.id)}>
          <div className="swatch" style={{ background: x.sheet.appearance.color }}>{x.sheet.appearance.glyph}</div>
          <div className="grow col" style={{ gap: 0 }}><b>{x.name}</b><span className="small muted">{view.members.find((m) => m.userId === x.controllerUserId)?.name || 'NPC / unassigned'} · {worldName(x.worldId)}{!x.state.alive ? ' · dead' : ''} · {x.state.injuries.length} injur{x.state.injuries.length === 1 ? 'y' : 'ies'}</span></div></div>))}
        {view.characters.length === 0 && <div className="muted small">No characters yet.</div>}</div>
      {c && draft && <div className="col">
        <div className="form"><label>Name</label><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Edit name" />
          {isDm && <><label>Player</label><select value={draft.controllerUserId || ''} onChange={(e) => setDraft({ ...draft, controllerUserId: e.target.value || null })}><option value="">Unassigned (NPC)</option>{view.members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></>}</div>
        <SchemaForm fields={isDm ? SHEET_FIELDS : SHEET_FIELDS.filter((f) => ['appearance', 'skinId', 'notes'].includes(f.k))} value={draft.sheet} onChange={(s) => setDraft({ ...draft, sheet: s })} ctx={{ content }} />
        {isDm && <SchemaForm fields={[{ k: 'items', t: 'list', newItem: () => ({ defId: 'knife', where: 'inventory' }), item: { k: 'i', t: 'obj', fields: [{ k: 'defId', label: 'item', t: 'select', opts: Object.entries(content.objects).filter(([, d]) => d.pickup).map(([k, d]) => [k, d.name]) }, { k: 'where', t: 'select', opts: [['inventory', 'pack'], ['right', 'right hand'], ['left', 'left hand'], ['equipped', 'worn']] }] } }]} value={draft} onChange={setDraft} ctx={{ content }} />}
        <div className="row wrap"><button className="primary small" onClick={() => tryApi('PUT', `/api/campaigns/${cid}/characters/${c.id}`, { name: draft.name, sheet: draft.sheet, ...(isDm ? { controllerUserId: draft.controllerUserId, items: draft.items.map((i: any) => ({ id: i.id, defId: i.defId, where: i.where })) } : {}) }, 'Saved')}>Save character</button>
          {isDm && <button className="small danger" onClick={async () => { if (confirm(`Delete ${c.name}?`)) { await tryApi('DELETE', `/api/campaigns/${cid}/characters/${c.id}`, undefined, 'Deleted'); setSel(null); } }}>Delete</button>}</div>
        {isDm && <div className="subform"><b className="small">Between encounters (DM)</b>
          {c.worldId ? <span className="small muted">Remove {c.name} from {worldName(c.worldId)} to use downtime tools.</span> : <>
            <div className="row"><select className="grow" value={heal} onChange={(e) => setHeal(e.target.value)}><option value="">Choose treatment…</option>{Object.entries(content.healing).map(([k, h]) => <option key={k} value={k}>{h.name}</option>)}</select>
              <button className="small" disabled={!heal} onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${cid}/characters/${c.id}/care`, { healingId: heal }); if (r) setLog(r.log); }}>Treat</button></div>
            <div className="row"><input type="number" style={{ width: 90 }} value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Hours" /><span className="small muted">hours</span>
              <button className="small" onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${cid}/characters/${c.id}/care`, { hours }); if (r) setLog(r.log.length ? r.log : ['Time passes uneventfully.']); }}>Advance time</button>
              {!c.state.alive && <button className="small" onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${cid}/characters/${c.id}/care`, { revive: true }); if (r) setLog(r.log); }}>Revive</button>}</div>
            {log.length > 0 && <div className="small col" style={{ gap: 2 }}>{log.slice(-12).map((l, i) => <span key={i}>• {l}</span>)}</div>}</>}
        </div>}
      </div>}
    </div>
  );
}

export function WorldsPanel({ view, maps }: { view: CampaignView; maps: any[] }) {
  const [n, setN] = useState({ name: '', w: 20, h: 14, map: '', kind: 'encounter' }); const cid = view.campaign.id;
  const focus = view.focusWorldId; const fw = view.worlds.find((w) => w.id === focus);
  return (
    <div className="col" data-testid="worlds-panel">
      <div className="list">{view.worlds.map((w) => (
        <div key={w.id} className={`list-item clickable ${w.id === focus ? 'selected' : ''}`} onClick={() => run({ type: 'focusWorld', worldId: w.id })}>
          <span className="grow"><b>{w.name}</b><br /><span className="small muted">{w.kind} · turn {w.turn} · {w.phase}</span></span>
          {w.active && <span className="pill ok">live</span>}{w.kind === 'sandbox' && <span className="pill dm">sandbox</span>}</div>))}</div>
      {fw && <div className="row wrap">
        {fw.kind === 'encounter' && !fw.active && <button className="small primary" onClick={() => run({ type: 'setActiveWorld', worldId: fw.id }, 'Players now see this encounter')}>Show to players</button>}
        {fw.kind === 'encounter' && fw.active && <button className="small" onClick={() => run({ type: 'setActiveWorld', worldId: null })}>Hide from players</button>}
        <button className="small" onClick={() => { const name = prompt('Rename to', fw.name); if (name) tryApi('PATCH', `/api/campaigns/${cid}/worlds/${fw.id}`, { name }); }}>Rename</button>
        <button className="small" onClick={() => { const name = prompt('Map name', fw.name); if (name) run({ type: 'saveAsMap', worldId: fw.id, name }, 'Saved to asset library'); }}>Save as map</button>
        {fw.kind === 'sandbox' && <><button className="small" onClick={() => run({ type: 'sandboxReset', worldId: fw.id }, 'Sandbox reset')} data-testid="sandbox-reset">Reset</button><button className="small" onClick={() => run({ type: 'sandboxSave', worldId: fw.id }, 'Saved as the new starting point')}>Save start</button></>}
        <button className="small danger" onClick={() => { if (confirm(`Delete ${fw.name}? Characters in it return to the roster.`)) tryApi('DELETE', `/api/campaigns/${cid}/worlds/${fw.id}`, undefined, 'Deleted'); }}>Delete</button>
      </div>}
      <div className="subform"><b className="small">New encounter or sandbox</b>
        <div className="row"><select value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value })}><option value="encounter">Encounter</option><option value="sandbox">Sandbox (DM-only testing)</option></select><input className="grow" placeholder="Name" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} /></div>
        <div className="row"><select className="grow" value={n.map} onChange={(e) => setN({ ...n, map: e.target.value })}><option value="">Blank map</option>{maps.map((m) => <option key={m.id} value={m.id}>From map: {m.name}</option>)}</select>
          {!n.map && <><input type="number" style={{ width: 60 }} value={n.w} onChange={(e) => setN({ ...n, w: Number(e.target.value) })} aria-label="Width" />×<input type="number" style={{ width: 60 }} value={n.h} onChange={(e) => setN({ ...n, h: Number(e.target.value) })} aria-label="Height" /></>}</div>
        <button className="small primary" onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${cid}/worlds`, { kind: n.kind, name: n.name, w: n.w, h: n.h, mapAssetId: n.map || undefined }, 'Created'); if (r) run({ type: 'focusWorld', worldId: r.id }); }}>Create</button></div>
    </div>
  );
}

export function SettingsPanel({ view }: { view: CampaignView }) {
  const cid = view.campaign.id; const s = view.campaign.settings; const [rules, setRules] = useState<string | null>(null);
  const patch = (body: any) => tryApi('PATCH', `/api/campaigns/${cid}`, body);
  const link = `${location.origin}/?join=${view.campaign.joinCode}`;
  return (
    <div className="col" data-testid="settings-panel">
      <h4>Invite</h4>
      <div className="row"><span className="mono" style={{ fontSize: 18, letterSpacing: 2 }} data-testid="join-code">{view.campaign.joinCode}</span>
        <button className="small" onClick={() => navigator.clipboard?.writeText(link).then(() => toast('Invite link copied', 'ok'))}>Copy invite link</button>
        <button className="small ghost" onClick={() => patch({ regenerateCode: true })}>New code</button></div>
      <h4>Members</h4>
      {view.members.map((m) => (
        <div key={m.userId} className="list-item"><span className="status-dot" style={{ background: m.online ? '#4cc38a' : '#555' }} /><span className="grow">{m.name}</span>
          <select value={m.role} onChange={(e) => tryApi('PATCH', `/api/campaigns/${cid}/members/${m.userId}`, { role: e.target.value })} disabled={m.userId === view.me.userId}><option value="dm">DM</option><option value="player">Player</option></select>
          {m.userId !== view.me.userId && <button className="small ghost" onClick={() => confirm(`Remove ${m.name}?`) && tryApi('DELETE', `/api/campaigns/${cid}/members/${m.userId}`)} aria-label="Remove member">✕</button>}</div>))}
      <h4>Turn flow</h4>
      {([['autoSimulate', 'Simulate automatically when every online player is ready'], ['autoApprove', 'Auto-approve simulations (skip DM review)'], ['revealConditions', 'Players see exact conditions of other characters'], ['allowPlayerCharacters', 'Players may create their own characters']] as const).map(([k, l]) => (
        <label key={k} className="row small"><input type="checkbox" checked={!!(s as any)[k]} onChange={(e) => patch({ settings: { [k]: e.target.checked } })} /> {l}</label>))}
      <label className="row small">Playback speed <input type="range" min={0.1} max={1.5} step={0.05} defaultValue={s.playbackSpeed} onMouseUp={(e) => patch({ settings: { playbackSpeed: Number((e.target as HTMLInputElement).value) } })} /> <span className="mono">{s.playbackSpeed}×</span></label>
      <h4>Damage rules</h4>
      <span className="small muted">How damage magnitudes become injuries, per damage type. Add new types (e.g. "acid", "laser") here and in injuries.</span>
      {rules == null ? <button className="small" onClick={async () => setRules(JSON.stringify(view.content.damageRules, null, 2))}>Edit damage rules (JSON)</button> : <>
        <textarea className="json" value={rules} onChange={(e) => setRules(e.target.value)} />
        <div className="row"><button className="small primary" onClick={async () => { try { await api('PATCH', `/api/campaigns/${cid}`, { settings: { damageRules: JSON.parse(rules) } }); toast('Damage rules saved', 'ok'); setRules(null); } catch (e: any) { toast(e.message, 'error'); } }}>Save</button><button className="small ghost" onClick={() => setRules(null)}>Cancel</button>
          <button className="small ghost" onClick={() => patch({ settings: { damageRules: null } }).then(() => setRules(null))}>Restore defaults</button></div></>}
      <hr /><button className="small danger" onClick={() => confirm('Delete this campaign permanently?') && tryApi('DELETE', `/api/campaigns/${cid}`).then(() => location.assign('/'))}>Delete campaign</button>
    </div>
  );
}
export type { CharacterRecord };
