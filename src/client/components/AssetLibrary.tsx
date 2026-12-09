import React, { useEffect, useMemo, useState } from 'react';
import { ASSET_CATEGORIES, ASSET_KINDS } from '../../shared/validate';
import type { Content } from '../../shared/types';
import { api, run, toast, tryApi } from '../store';
import { SchemaForm } from './SchemaForm';
import { NEW_DATA, SCHEMAS } from './schemas';
import { playSfx } from '../render/audio';

interface Asset { id: string; kind: string; key: string; category: string; name: string; folder: string; tags: string[]; data: any; version: number }
const KIND_LABEL: Record<string, string> = { object: 'Objects & items', terrain: 'Terrain', injury: 'Injuries', status: 'Status effects', healing: 'Healing methods', ability: 'Abilities & actions', characterTemplate: 'Character templates', skin: 'Token skins', vfx: 'Visual effects', sfx: 'Sound effects', map: 'Maps & encounters' };

export function Swatch({ a }: { a: { kind: string; data: any } }) {
  const ap = a.data?.appearance || {}; const color = ap.color || a.data?.color || (a.kind === 'injury' ? '#7a2a2a' : a.kind === 'healing' ? '#2a6a4a' : '#444');
  const glyph = ap.glyph || a.data?.icon || ({ terrain: '▦', injury: '🩸', status: '✦', healing: '✚', sfx: '♪', vfx: '✧', map: '🗺', characterTemplate: '☺' } as any)[a.kind] || '◆';
  return <div className="swatch" style={{ background: color }}>{ap.image ? <img src={ap.image} style={{ width: 26, height: 26, borderRadius: 5, objectFit: 'cover' }} /> : glyph}</div>;
}

export function AssetLibrary({ campaignId, content, sandboxId, onPlaceInSandbox }: { campaignId: string; content: Content; sandboxId: string | null; onPlaceInSandbox: (defId: string) => void }) {
  const [assets, setAssets] = useState<Asset[]>([]); const [kind, setKind] = useState('object'); const [q, setQ] = useState(''); const [folder, setFolder] = useState(''); const [tag, setTag] = useState(''); const [category, setCategory] = useState('');
  const [sel, setSel] = useState<Asset | null>(null); const [draft, setDraft] = useState<Asset | null>(null); const [json, setJson] = useState<string | null>(null); const [err, setErr] = useState('');
  const load = () => api<Asset[]>('GET', `/api/campaigns/${campaignId}/assets`).then(setAssets).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, [campaignId]);
  const ofKind = assets.filter((a) => a.kind === kind);
  const folders = useMemo(() => [...new Set(ofKind.map((a) => a.folder).filter(Boolean))].sort(), [assets, kind]);
  const tags = useMemo(() => [...new Set(ofKind.flatMap((a) => a.tags))].sort(), [assets, kind]);
  const s = q.toLowerCase();
  const shown = ofKind.filter((a) => (!folder || a.folder === folder || a.folder.startsWith(folder + '/')) && (!tag || a.tags.includes(tag)) && (!category || a.category === category) && (!s || [a.name, a.key, a.category, a.folder, ...a.tags].some((x) => x.toLowerCase().includes(s))));
  const open = (a: Asset | null) => { setSel(a); setDraft(a ? structuredClone(a) : null); setJson(null); setErr(''); };
  const create = () => open({ id: '', kind, key: '', category: ASSET_CATEGORIES[kind as keyof typeof ASSET_CATEGORIES][0], name: `New ${kind}`, folder, tags: [], data: NEW_DATA[kind](), version: 0 });
  const save = async () => {
    if (!draft) return; setErr('');
    let data = draft.data; if (json != null) { try { data = JSON.parse(json); } catch (e: any) { setErr(`JSON error: ${e.message}`); return; } }
    try {
      const body = { ...draft, data }; const r = draft.id ? await api<Asset>('PUT', `/api/campaigns/${campaignId}/assets/${draft.id}`, body) : await api<Asset>('POST', `/api/campaigns/${campaignId}/assets`, body);
      toast(`Saved ${r.name}`, 'ok'); await load(); open(r);
    } catch (e: any) { setErr(e.message); }
  };
  const ctx = { content };

  return (
    <div className="row" style={{ alignItems: 'stretch', height: '100%', gap: 0 }} data-testid="asset-library">
      <div className="col scroll" style={{ width: 380, padding: 10, borderRight: '1px solid var(--line)' }}>
        <div className="row"><select className="grow" value={kind} onChange={(e) => { setKind(e.target.value); setFolder(''); setTag(''); setCategory(''); open(null); }} aria-label="Asset kind">{ASSET_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]} ({assets.filter((a) => a.kind === k).length})</option>)}</select>
          <button className="primary small" onClick={create} data-testid="new-asset">+ New</button></div>
        <input placeholder="Search name, key, tag…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search assets" />
        <div className="row wrap" style={{ gap: 4 }}>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{ASSET_CATEGORIES[kind as keyof typeof ASSET_CATEGORIES].map((c) => <option key={c}>{c}</option>)}</select>
          <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder"><option value="">All folders</option>{folders.map((f) => <option key={f}>{f}</option>)}</select>
          <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag"><option value="">All tags</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>
        </div>
        <div className="asset-grid">{shown.map((a) => (
          <div key={a.id} className={`asset-tile ${sel?.id === a.id ? 'sel' : ''}`} onClick={() => open(a)} title={`${a.category}${a.folder ? ' / ' + a.folder : ''}`}>
            <Swatch a={a} /><div className="col" style={{ gap: 0, minWidth: 0 }}><b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</b><span className="muted mono" style={{ fontSize: 10 }}>{a.key}</span></div></div>))}</div>
        {shown.length === 0 && <div className="muted small">No assets match.</div>}
        <hr /><div className="row wrap small">
          <button className="small" onClick={() => { const blob = new Blob([JSON.stringify(assets.filter((a) => a.kind === kind).map(({ id, version, ...r }) => r), null, 2)], { type: 'application/json' }); const u = URL.createObjectURL(blob); const el = document.createElement('a'); el.href = u; el.download = `${kind}-assets.json`; el.click(); }}>Export {KIND_LABEL[kind].toLowerCase()}</button>
          <label className="small"><span className="muted">Import JSON </span><input type="file" accept="application/json" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { const list = JSON.parse(await f.text()); const r = await api('POST', `/api/campaigns/${campaignId}/assets/import`, { assets: Array.isArray(list) ? list : [list] }); toast(`Imported ${r.imported}${r.errors.length ? `; ${r.errors.length} failed: ${r.errors[0]}` : ''}`, r.errors.length ? 'error' : 'ok'); load(); } catch (x: any) { toast(x.message, 'error'); } }} /></label>
        </div>
      </div>
      <div className="grow scroll" style={{ padding: 12 }}>
        {!draft ? <div className="muted">Select an asset to edit, or create a new one. Definitions are shared by every placed copy; each placed copy keeps its own position, state and durability.</div> : (
          <div className="col" data-testid="asset-editor">
            <div className="row between wrap"><div className="row"><Swatch a={draft} /><h3 style={{ margin: 0 }}>{draft.id ? draft.name : 'New asset'}</h3><span className="pill">{KIND_LABEL[draft.kind]}</span></div>
              <div className="row wrap">
                {draft.kind === 'sfx' && <button className="small" onClick={() => playSfx(draft.data, content)}>▶ Play</button>}
                {draft.kind === 'object' && draft.id && sandboxId && <button className="small" onClick={() => onPlaceInSandbox(draft.key)}>Test in sandbox</button>}
                {draft.kind === 'map' && draft.id && <button className="small" onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${campaignId}/worlds`, { kind: 'encounter', name: draft.name, mapAssetId: draft.id }, 'Encounter created from map'); if (r) run({ type: 'focusWorld', worldId: r.id }); }}>New encounter from map</button>}
                {draft.id && <button className="small" onClick={async () => { const r = await tryApi('POST', `/api/campaigns/${campaignId}/assets/${draft.id}/duplicate`, undefined, 'Duplicated'); if (r) { await load(); open(r); } }}>Duplicate</button>}
                {draft.id && <button className="small danger" onClick={async () => { if (!confirm(`Delete ${draft.name}?`)) return; const r = await tryApi('DELETE', `/api/campaigns/${campaignId}/assets/${draft.id}`); if (r) { toast(r.instancesStillPlaced ? `Deleted; ${r.instancesStillPlaced} placed copies now show as missing` : 'Deleted', 'ok'); load(); open(null); } }}>Delete</button>}
                <button className="primary" onClick={save} data-testid="save-asset">Save</button>
              </div></div>
            {err && <div className="err small" data-testid="asset-error">{err}</div>}
            <div className="form">
              <label>Name</label><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Name" />
              <label>Reference key</label><input value={draft.key} disabled={!!draft.id} placeholder="auto from name" onChange={(e) => setDraft({ ...draft, key: e.target.value })} aria-label="Key" title="Used by other assets to refer to this one" />
              <label>Category</label><select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>{ASSET_CATEGORIES[draft.kind as keyof typeof ASSET_CATEGORIES].map((c) => <option key={c}>{c}</option>)}</select>
              <label>Folder</label><input value={draft.folder} placeholder="e.g. Dungeon/Traps" onChange={(e) => setDraft({ ...draft, folder: e.target.value })} aria-label="Folder" />
              <label>Tags</label><input value={draft.tags.join(', ')} onChange={(e) => setDraft({ ...draft, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} aria-label="Tags" />
            </div>
            <div className="row"><button className="small" aria-pressed={json == null} onClick={() => setJson(null)}>Form</button><button className="small" aria-pressed={json != null} onClick={() => setJson(JSON.stringify(draft.data, null, 2))}>Advanced (JSON)</button></div>
            {json != null ? <textarea className="json" value={json} onChange={(e) => setJson(e.target.value)} aria-label="Asset JSON" /> :
              <SchemaForm fields={SCHEMAS[draft.kind] || []} value={draft.data} onChange={(d) => setDraft({ ...draft, data: d })} ctx={ctx} />}
            {draft.kind === 'map' && <div className="small muted">{draft.data.objects?.length || 0} placed objects, {draft.data.terrain?.length || 0} terrain regions. Edit a map by creating an encounter from it, changing it, then “Save as map”.</div>}
          </div>)}
      </div>
    </div>
  );
}
