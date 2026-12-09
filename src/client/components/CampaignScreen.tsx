import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Vec2 } from '../../shared/math';
import { angleOf, dist, sub } from '../../shared/math';
import type { ActionOrder, CharacterEntity, Gait, HeightName, SimEvent, TurnOrders } from '../../shared/types';
import { entityHeight, isChar, isObj, objectDef } from '../../shared/engine/world';
import { predictPath, reachableRegion } from '../../shared/engine/movement';
import { clampTarget, effectiveReach, volumeShape, weaponUse, zBand } from '../../shared/engine/actions';
import { TICK_S } from '../../shared/engine/constants';
import { api, go, net, run, setState, toast, uid, useStore } from '../store';
import { MapView, pickEntity } from './MapView';
import { CharacterPanel, EntityTooltip } from './CharacterPanel';
import { Planner, emptyDraft, type Draft, type Mode } from './Planner';
import { TimelineEditor } from './Timeline';
import { AssetLibrary } from './AssetLibrary';
import { CharactersPanel, EncounterTools, SettingsPanel, WorldsPanel } from './DmTools';
import type { FxItem, Overlay } from '../render/mapRenderer';
import { playSfx, isMuted, setMuted } from '../render/audio';
import { EVENT_ICON, fmtT, frameAt, mergedWorld, objStatesAt, MINOR_EVENTS } from '../util';

export function CampaignScreen({ campaignId }: { campaignId: string }) {
  const view = useStore((s) => s.view); const content = useStore((s) => s.content); const netState = useStore((s) => s.net); const playback = useStore((s) => s.playback);
  useEffect(() => { net.subscribe(campaignId); }, [campaignId]);
  if (!view || !content) return <div className="center-screen col"><div className="muted">{netState === 'online' ? 'Loading campaign…' : 'Connecting…'}</div><button onClick={() => go({ name: 'lobby' })}>Back to lobby</button></div>;
  return <Game key={view.focusWorldId || 'none'} />;
  void playback;
}

function Game() {
  const view = useStore((s) => s.view)!; const content = useStore((s) => s.content)!; const netState = useStore((s) => s.net); const pb = useStore((s) => s.playback);
  const isDm = view.me.role === 'dm'; const world = view.world; const session = view.session; const review = session?.review || null;
  const [selected, setSelected] = useState<string | null>(null); const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}); const [height, setHeight] = useState<HeightName>('high'); const [gait, setGait] = useState<Gait>('run'); const [stop, setStop] = useState(true);
  const [healingId, setHealingId] = useState(''); const [leftTab, setLeftTab] = useState(isDm ? 'encounter' : 'me'); const [rightTab, setRightTab] = useState('plan'); const [center, setCenter] = useState<'map' | 'library'>('map');
  const [hoverPt, setHoverPt] = useState<Vec2 | null>(null); const [templates, setTemplates] = useState<any[]>([]); const [maps, setMaps] = useState<any[]>([]);
  const [scrub, setScrub] = useState(0); const [selEvent, setSelEvent] = useState<string | null>(null);
  const [pt, setPt] = useState<{ tick: number; playing: boolean } | null>(null); const [fx, setFx] = useState<FxItem[]>([]); const lastFxTick = useRef(-1);

  const myIds = useMemo(() => new Set(world ? Object.values(world.entities).filter((e) => isChar(e) && (isDm || (e.controller.type === 'player' && e.controller.userId === view.me.userId))).map((e) => e.id) : []), [world, isDm, view.me.userId]);
  const myChars = world ? (Object.values(world.entities).filter((e) => isChar(e) && myIds.has(e.id) && !e.removed) as CharacterEntity[]) : [];
  const sel = selected && world ? world.entities[selected] : null; const selChar = sel && isChar(sel) ? sel : null; const controllable = !!selChar && myIds.has(selChar.id);

  // Templates/maps for the DM tools; refresh when content changes.
  useEffect(() => {
    api<any[]>('GET', `/api/campaigns/${view.campaign.id}/templates`).then(setTemplates).catch(() => {});
    if (isDm) api<any[]>('GET', `/api/campaigns/${view.campaign.id}/assets?kind=map`).then(setMaps).catch(() => {});
  }, [content, isDm]);
  // Initialise drafts from the server-side submission whenever the turn changes.
  useEffect(() => {
    const d: Record<string, Draft> = {};
    for (const o of session?.mine?.orders || []) d[o.characterId] = { move: o.move === 'keep' || o.move == null ? null : (o.move as any), actions: o.actions ?? null, cancelActive: !!o.cancelActive };
    setDrafts(d);
  }, [session?.turn, view.focusWorldId, session?.mine?.submissionId]);
  useEffect(() => { if (!selected && myChars.length && !isDm) setSelected(myChars[0].id); }, [myChars.length]);
  useEffect(() => { if (review) { setRightTab('timeline'); setScrub(review.startTick); } else if (rightTab === 'timeline') setRightTab('plan'); }, [!!review, review?.startTick]);
  useEffect(() => { if (healingId === '' && Object.keys(content.healing).length) setHealingId(Object.keys(content.healing)[0]); }, [content]);
  // Start playback whenever a new approved turn arrives.
  useEffect(() => { if (pb && world && pb.worldId === world.id) { setPt({ tick: pb.startTick, playing: true }); lastFxTick.current = pb.startTick - 1; setFx([]); } }, [pb]);
  useEffect(() => {
    if (!pt?.playing || !pb) return; let raf = 0; let last = performance.now(); const speed = view.campaign.settings.playbackSpeed || 0.35;
    const step = (now: number) => {
      const dt = now - last; last = now;
      setPt((p) => { if (!p || !p.playing) return p; const nt = Math.min(pb.endTick, p.tick + (dt / 1000) * speed / TICK_S); return { tick: nt, playing: nt < pb.endTick }; });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [pt?.playing, pb]);
  // Fire effects for events crossed during playback (or review scrubbing).
  const fireFx = (events: SimEvent[], from: number, to: number) => {
    const now = performance.now(); const add: FxItem[] = [];
    for (const e of events) if (e.tick > from && e.tick <= to) {
      if (e.fx?.sfx) playSfx(e.fx.sfx as any, content); else if (e.type === 'hit') playSfx('thud', content);
      const at = e.at || (e.target && (pb?.endState.entities[e.target]?.pos || world?.entities[e.target]?.pos)) || null; if (!at) continue;
      if (e.fx?.vfx) add.push({ kind: 'vfx', at, start: now, dur: typeof e.fx.vfx === 'string' ? content.vfx[e.fx.vfx]?.durationS || 0.6 : e.fx.vfx.durationS, vfx: typeof e.fx.vfx === 'string' ? content.vfx[e.fx.vfx] : e.fx.vfx });
      if (e.fx?.text) add.push({ kind: 'text', at, start: now, dur: 1.2, text: e.fx.text, color: e.fx.color });
    }
    if (add.length) setFx((f) => [...f.filter((x) => now - x.start < x.dur * 1000), ...add]);
  };
  useEffect(() => { if (pt && pb && pt.tick > lastFxTick.current) { fireFx(pb.events, lastFxTick.current, pt.tick); lastFxTick.current = pt.tick; } }, [pt?.tick]);

  const lockedPlayer = !isDm && (!session || session.phase === 'review' || (!!session.ready[view.me.userId] && !!session.submitted[view.me.userId]));
  const draftFor = (id: string) => drafts[id] || emptyDraft();
  const setDraft = (id: string, d: Draft) => setDrafts((x) => ({ ...x, [id]: d }));

  // ------------------------------------------------------------------ what the map shows
  const inReviewPreview = isDm && !!review && rightTab === 'timeline';
  const inPlayback = !inReviewPreview && !!pb && !!pt && pb.worldId === world?.id && (pt.playing || pt.tick < pb.endTick);
  const mapWorld = world ? (inReviewPreview ? mergedWorld(world, review!.endState) : inPlayback ? mergedWorld(pb!.startState, pb!.endState) : world) : null;
  const frame = inReviewPreview ? frameAt(review!.frames, scrub) : inPlayback ? frameAt(pb!.frames, pt!.tick) : null;
  const objState = inReviewPreview ? objStatesAt(world!, review!.events, scrub) : inPlayback ? objStatesAt(pb!.startState, pb!.events, pt!.tick) : undefined;

  const overlay: Overlay = useMemo(() => {
    const o: Overlay = { selected, fx, targets: [], volumes: [], aimLines: [] };
    if (!world) return o;
    if (inReviewPreview && selEvent) { const ev = [...review!.events, ...review!.removedEvents].find((e) => e.key === selEvent); if (ev) { o.eventMarker = ev.at || null; o.highlight = [ev.actor, ev.target].filter(Boolean) as string[]; } }
    if (inReviewPreview || inPlayback || !selChar || !controllable) return o;
    const d = draftFor(selChar.id);
    o.region = reachableRegion(world, content, selChar, gait);
    const mv = d.move === 'stop' ? null : d.move || selChar.orders.move;
    if (mv) { const pr = predictPath(world, content, selChar, mv, 3); o.path = pr.samples; o.turnEnds = pr.turnEnds; o.targets!.push({ pos: mv.target, color: '#5aa2ff', label: d.move ? 'move' : 'continuing' }); }
    else if (selChar.vel.x || selChar.vel.y) { const pr = predictPath(world, content, selChar, null, 2); o.path = pr.samples; o.turnEnds = pr.turnEnds; }
    const queue = d.actions ?? selChar.orders.queue;
    for (const a of queue) if (a.target) { o.targets!.push({ pos: a.target, color: '#f0c46a', label: content.actions[a.actionId]?.icon }); o.aimLines!.push({ from: selChar.pos, to: a.target, color: '#f0c46a88' }); }
    if (mode.kind === 'action' && hoverPt) {
      const def = content.actions[mode.order.actionId];
      if (def) {
        const wu = def.requires?.weaponAction ? weaponUse(world, content, selChar, mode.order.actionId, mode.order as ActionOrder) : null;
        const reach = effectiveReach(def, wu); const aimPoint = def.volume.shape === 'projectile' ? hoverPt : clampTarget(selChar.pos, hoverPt, def.volume.shape === 'circle' ? def.reach : reach);
        const shape = volumeShape(def, selChar, angleOf(sub(aimPoint, selChar.pos)), aimPoint, wu, (mode.order.hand as any) || selChar.sheet.dominant || 'right');
        if (shape) o.volumes!.push({ shape, color: '#f0c46a' });
        if (def.volume.shape === 'projectile' || def.kind === 'tackle') o.aimLines!.push({ from: selChar.pos, to: def.kind === 'tackle' ? clampTarget(selChar.pos, hoverPt, def.reach) : hoverPt, color: '#ff9a40' });
        const band = zBand(def, selChar, mode.order.height);
        // Warn before committing when the chosen height cannot reach what is under the cursor.
        const under = pickEntity(world, content, hoverPt); const ue = under && under !== selChar.id ? world.entities[under] : null;
        const uh = ue ? entityHeight(content, ue) : 0; const tooHigh = !!ue && ['strike', 'push'].includes(def.kind) && band[0] >= uh;
        o.targets!.push({ pos: aimPoint, color: tooHigh ? '#ff7070' : '#ffffff', label: tooHigh ? `too high — passes over ${ue!.name} (${uh.toFixed(1)} m)` : `${band[0].toFixed(1)}–${band[1].toFixed(1)} m` });
      }
    }
    if (mode.kind === 'place' && hoverPt) { const w = mode.what; const d = w.type === 'object' ? content.objects[w.defId] : null; o.ghost = { pos: hoverPt, r: d ? (d.shape.type === 'circle' ? d.shape.r : Math.max(d.shape.w, d.shape.h) / 2) : 0.3, color: d?.appearance.color || '#3a7bd5', glyph: d?.appearance.glyph }; }
    return o;
  }, [world, content, selected, drafts, gait, mode, hoverPt, fx, inReviewPreview, inPlayback, selEvent, review]);

  // ------------------------------------------------------------------ interactions
  const onMapClick = (p: Vec2, id: string | null, ev: React.MouseEvent) => {
    if (!world) return;
    if (mode.kind === 'pick') return mode.cb(p, id);
    if (mode.kind === 'place') {
      const w = mode.what;
      const op = w.type === 'object' ? { op: 'placeObject', defId: w.defId, pos: p } : w.type === 'template' ? { op: 'placeTemplate', templateId: w.templateId, pos: p } : { op: 'placeCharacter', characterId: w.characterId, pos: p };
      run({ type: 'editWorld', worldId: world.id, ops: [op as any] }); if (w.type === 'character') setMode({ kind: 'idle' }); return;
    }
    if (inPlayback || inReviewPreview) { if (id) setSelected(id); return; }
    if (mode.kind === 'action' && selChar) {
      const def = content.actions[mode.order.actionId]; let target = p;
      if (id && (def.kind === 'treat' || def.kind === 'give' || def.kind === 'grab')) { const e = world.entities[id]; if (e && (def.kind !== 'grab' || isObj(e))) target = e.pos; }
      const d = draftFor(selChar.id); const queue = d.actions ?? selChar.orders.queue;
      setDraft(selChar.id, { ...d, actions: [...queue, { ...mode.order, id: uid(), target } as ActionOrder] });
      if (!ev.shiftKey) setMode({ kind: 'idle' }); return;
    }
    if (id && (myIds.has(id) || isDm)) { setSelected(id); return; }
    if (id && !myIds.has(id)) { setSelected(id); return; }
    if (selChar && controllable && !(lockedPlayer)) { setDraft(selChar.id, { ...draftFor(selChar.id), move: { target: p, gait, stop } }); return; }
    setSelected(null);
  };
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest('input,textarea,select')) return; if (e.key === 'Escape') { if (mode.kind !== 'idle') setMode({ kind: 'idle' }); else setSelected(null); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [mode]);

  const ordersPayload = (ids: string[]): TurnOrders[] => ids.filter((id) => drafts[id]).map((id) => { const d = drafts[id]; const o: any = { characterId: id }; o.move = d.move ?? 'keep'; if (d.actions) o.actions = d.actions.map(({ id: _i, intended: _x, ...rest }) => rest); if (d.cancelActive) o.cancelActive = true; return o; });
  const commit = async () => {
    if (!world || !session) return; const ids = [...myIds];
    const r = await run({ type: 'submitOrders', worldId: world.id, turn: session.turn, submissionId: uid(), orders: ordersPayload(ids) });
    if (r && !isDm) toast('Orders committed — waiting for others', 'ok'); return r;
  };
  const resolveTurn = async () => { if (Object.keys(drafts).length) { const r = await commit(); if (!r) return; } await run({ type: 'simulate', worldId: world!.id }); };

  // ------------------------------------------------------------------ layout
  const members = view.members; const expected = session?.expected || [];
  const fw = view.worlds.find((w) => w.id === view.focusWorldId);
  const placeInSandbox = async (defId: string) => { const sb = view.worlds.find((w) => w.kind === 'sandbox'); if (!sb) return; await run({ type: 'focusWorld', worldId: sb.id }); setCenter('map'); setLeftTab('encounter'); setMode({ kind: 'place', what: { type: 'object', defId } }); toast('Click the sandbox map to place it', 'info'); };
  const logEvents = pb && world && pb.worldId === world.id ? pb.events.filter((e) => !MINOR_EVENTS.has(e.type)) : [];

  return (
    <div className="game">
      <div className="topbar">
        <button className="small ghost" onClick={() => go({ name: 'lobby' })} aria-label="Back to lobby">←</button>
        <span className="title">{view.campaign.name}</span>
        {isDm && view.worlds.length > 0 && <select value={view.focusWorldId || ''} onChange={(e) => run({ type: 'focusWorld', worldId: e.target.value })} aria-label="World">{view.worlds.map((w) => <option key={w.id} value={w.id}>{w.kind === 'sandbox' ? '🧪 ' : w.active ? '● ' : ''}{w.name}</option>)}</select>}
        {world && <span className="pill">{world.name} · turn {session?.turn}</span>}
        {session && <span className={`pill ${session.phase === 'review' ? 'warn' : 'ok'}`} data-testid="phase">{session.phase === 'review' ? (isDm ? 'reviewing timeline' : 'DM is resolving the turn') : 'planning'}</span>}
        {fw?.kind === 'sandbox' && <span className="pill dm">sandbox — players cannot see this</span>}
        <div className="grow" />
        {session && expected.length > 0 && <div className="row" title="Player readiness">{expected.map((u) => { const m = members.find((x) => x.userId === u); return <span key={u} className={`pill ${session.ready[u] ? 'ok' : ''}`} data-testid="ready-pill">{m?.online ? '' : '⏸ '}{m?.name || '?'} {session.ready[u] ? '✓' : '…'}</span>; })}</div>}
        {isDm && <button className={`small ${center === 'library' ? 'on' : ''}`} onClick={() => setCenter(center === 'library' ? 'map' : 'library')} data-testid="library-toggle">Asset library</button>}
        <button className="small ghost" onClick={() => { setMuted(!isMuted()); setState({}); }} aria-label="Toggle sound">{isMuted() ? '🔇' : '🔊'}</button>
        <span className="row small"><span className="status-dot" style={{ background: netState === 'online' ? '#4cc38a' : netState === 'connecting' ? '#f0a040' : '#e05555' }} />{netState}</span>
      </div>
      <div className={`body ${center === 'library' && isDm ? 'library' : isDm && review ? 'wide-right' : ''}`}>
        <div className="side">
          {isDm ? <>
            <div className="tabs">{[['encounter', 'Map'], ['characters', 'Characters'], ['worlds', 'Worlds'], ['settings', 'Campaign']].map(([k, l]) => <button key={k} className={leftTab === k ? 'active' : ''} onClick={() => setLeftTab(k)}>{l}</button>)}</div>
            {leftTab === 'encounter' && (world ? <EncounterTools view={view} world={world} content={content} selected={selected} setSelected={setSelected} mode={mode} setMode={setMode} templates={templates} /> : <div className="muted">Create or pick a world in the Worlds tab.</div>)}
            {leftTab === 'characters' && <CharactersPanel view={view} content={content} templates={templates} isDm />}
            {leftTab === 'worlds' && <WorldsPanel view={view} maps={maps} />}
            {leftTab === 'settings' && <SettingsPanel view={view} />}
          </> : <>
            <div className="tabs">{[['me', 'My characters'], ['roster', 'Edit']].map(([k, l]) => <button key={k} className={leftTab === k ? 'active' : ''} onClick={() => setLeftTab(k)}>{l}</button>)}</div>
            {leftTab === 'me' && (myChars.length ? <>
              <div className="row wrap">{myChars.map((c) => <button key={c.id} className={selected === c.id ? 'on' : ''} onClick={() => setSelected(c.id)}>{c.name}</button>)}</div>
              {selChar && world && <CharacterPanel c={selChar} world={world} content={content} full={controllable || view.campaign.settings.revealConditions} />}
            </> : <div className="muted small">{world ? 'None of your characters are in this encounter. Ask the DM to place one, or create one in the Edit tab.' : 'The DM has not opened an encounter yet.'}</div>)}
            {leftTab === 'roster' && <CharactersPanel view={view} content={content} templates={templates} isDm={false} />}
          </>}
        </div>
        <div className="center">
          {center === 'library' && isDm ? <AssetLibrary campaignId={view.campaign.id} content={content} sandboxId={view.worlds.find((w) => w.kind === 'sandbox')?.id || null} onPlaceInSandbox={placeInSandbox} /> : world && mapWorld ? (
            <MapView world={mapWorld} content={content} dm={isDm} myIds={myIds} overlay={overlay} frame={frame} objState={objState} onClick={onMapClick}
              onHover={(p) => setHoverPt(p)} onCancel={() => setMode({ kind: 'idle' })} rectMode={mode.kind === 'terrain'}
              onRect={(r) => mode.kind === 'terrain' && run({ type: 'editWorld', worldId: world.id, ops: [{ op: 'addTerrain', terrainId: mode.terrainId, shape: { type: 'rect', ...r } }] })}
              tooltip={(id) => <EntityTooltip id={id} world={mapWorld} content={content} dm={isDm} />} cursor={mode.kind !== 'idle' ? 'crosshair' : 'default'}>
              {mode.kind === 'pick' && <div className="map-banner">{mode.label}</div>}
              {inPlayback && <div className="map-banner" data-testid="playback-banner">▶ Turn {pb!.turn} playback · {fmtT(pt!.tick, pb!.startTick)}</div>}
              {inReviewPreview && <div className="map-banner">Preview of the unapproved timeline (only you can see this)</div>}
              {!isDm && session?.phase === 'review' && !inPlayback && <div className="map-banner">The DM is resolving the turn…</div>}
              {!inPlayback && !inReviewPreview && <div className="map-help">{controllable ? <>Click ground to move · choose an action, then click to aim · <kbd>Esc</kbd> cancels · drag to pan, scroll to zoom</> : isDm ? <>Select a character to plan NPC actions, or use the Map tab to place things.</> : <>Select your character to plan.</>}</div>}
            </MapView>) : <div className="center-screen muted">{isDm ? 'No world selected. Create one in the Worlds tab.' : 'Waiting for the DM to open an encounter.'}</div>}
          {pb && world && pb.worldId === world.id && center === 'map' && !inReviewPreview && (
            <div className="playback" data-testid="playback">
              <div className="row"><b>Turn {pb.turn}</b>
                <button className="small" onClick={() => { setPt({ tick: pb.startTick, playing: true }); lastFxTick.current = pb.startTick - 1; }}>↺ Replay</button>
                <button className="small" onClick={() => setPt((p) => p && { ...p, playing: !p.playing && p.tick < pb.endTick })}>{pt?.playing ? '❚❚ Pause' : '▶ Play'}</button>
                <input className="grow" type="range" min={pb.startTick} max={pb.endTick} step={1} value={pt?.tick ?? pb.endTick} onChange={(e) => { const t = Number(e.target.value); setPt({ tick: t, playing: false }); lastFxTick.current = t; }} aria-label="Playback position" />
                <button className="small ghost" onClick={() => { setPt({ tick: pb.endTick, playing: false }); }}>Skip</button>
                {pb.revealed && <span className="pill dm">DM edits revealed</span>}</div>
              <div className="log" data-testid="event-log">{logEvents.map((e) => (
                <div key={e.key} className={`l ${pt && e.tick > pt.tick ? 'future' : ''}`} onClick={() => { setPt({ tick: e.tick, playing: false }); setSelEvent(e.key); }}>
                  <span className="mono muted">{fmtT(e.tick, pb.startTick)}</span><span>{EVENT_ICON[e.type] || '•'} {e.summary}{e.dm?.modified || e.dm?.inserted || e.type.startsWith('dm') ? <span className="pill dm" style={{ marginLeft: 4 }}>DM</span> : null}</span></div>))}
                {logEvents.length === 0 && <span className="muted small">Nothing notable happened.</span>}</div>
            </div>)}
        </div>
        <div className="side right" style={center === 'library' && isDm ? { display: 'none' } : undefined}>
          {isDm && <div className="tabs">{[['plan', 'Plan'], ...(review ? [['timeline', 'Timeline']] : []), ['inspect', 'Inspect']].map(([k, l]) => <button key={k} className={rightTab === k ? 'active' : ''} onClick={() => setRightTab(k)} data-testid={`tab-${k}`}>{l}</button>)}</div>}
          {rightTab === 'timeline' && isDm && review && world && <TimelineEditor review={review} world={world} content={content} worldId={world.id} selected={selEvent} setSelected={setSelEvent} scrub={scrub} setScrub={setScrub} setMode={setMode} />}
          {rightTab === 'inspect' && isDm && (selChar && world ? <CharacterPanel c={selChar} world={world} content={content} full /> : <div className="muted small">Select a character.</div>)}
          {rightTab === 'plan' && world && session && <>
            {isDm && <div className="subform">
              <div className="row between"><b>Turn {session.turn}</b><span className="small muted">{Object.keys(session.all || {}).length} submission(s)</span></div>
              {Object.entries(session.all || {}).map(([u, s]) => <div key={u} className="small">{s.name}: {s.orders.map((o) => world.entities[o.characterId]?.name).join(', ') || 'no orders'} {session.ready[u] ? '✓ ready' : ''}</div>)}
              {session.phase === 'planning' ? <button className="primary" data-testid="resolve" onClick={resolveTurn}>Resolve turn{Object.keys(drafts).length ? ` (+${Object.keys(drafts).length} NPC order${Object.keys(drafts).length > 1 ? 's' : ''})` : ''}</button>
                : <button data-testid="amend" disabled={!Object.keys(drafts).length} onClick={async () => { if (await commit()) { toast('NPC orders updated — timeline regenerated', 'ok'); setRightTab('timeline'); } }}>Update NPC orders &amp; regenerate</button>}
              <span className="small muted">{session.phase === 'planning' ? "Simulates everyone's queued intentions. You review the timeline before players see it." : 'You can still give NPC orders while reviewing; your timeline edits are kept.'}</span>
            </div>}
            {selChar && controllable ? <>
              <div className="row between"><h3 style={{ margin: 0 }}>{selChar.name}</h3>{isDm && <span className="pill dm">{selChar.controller.type === 'player' ? 'player character' : 'NPC'}</span>}</div>
              {!selChar.alive ? <div className="muted">Dead.</div> : !selChar.conscious ? <div className="muted">Unconscious — cannot act.</div> : null}
              <Planner c={selChar} world={world} content={content} draft={draftFor(selChar.id)} setDraft={(d) => setDraft(selChar.id, d)} mode={mode} setMode={setMode} height={height} setHeight={setHeight} gait={gait} setGait={setGait} stop={stop} setStop={setStop} healingId={healingId} setHealingId={setHealingId} locked={lockedPlayer || (!isDm && session.phase === 'review')} />
            </> : <div className="muted small">{isDm ? 'Select a character on the map to plan their actions.' : 'Select one of your characters.'}</div>}
            {!isDm && myChars.length > 0 && <div className="subform">
              {lockedPlayer && session.phase === 'planning' ? <><div className="small" style={{ color: '#4cc38a' }}>✓ Orders committed. Waiting for the other players…</div>
                <button onClick={() => run({ type: 'setReady', worldId: world.id, ready: false })} data-testid="unready">Change orders</button></> :
                session.phase === 'planning' ? <><button className="primary" onClick={commit} data-testid="commit">Commit &amp; ready</button><span className="small muted">Characters keep doing what they are doing unless you change it.</span></> : <span className="small muted">Orders are locked while the DM resolves the turn.</span>}
            </div>}
          </>}
          {!isDm && pb && world && <button className="small ghost" onClick={() => run({ type: 'getPlayback', worldId: world.id }).then((m: any) => m && setState({ playback: m }))}>Replay last turn</button>}
        </div>
      </div>
    </div>
  );
}
export { dist, objectDef };
