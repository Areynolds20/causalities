// Generic schema-driven form used by the asset library and character editor (no code needed to author content).
import React from 'react';

export type Opt = [string, string];
export type Field =
  | { k: string; label?: string; t: 'num'; min?: number; max?: number; step?: number; hint?: string }
  | { k: string; label?: string; t: 'text' | 'color' | 'bool' | 'tags' | 'image' | 'textarea'; hint?: string }
  | { k: string; label?: string; t: 'select'; opts: Opt[] | ((ctx: any, root: any) => Opt[]); hint?: string; optional?: boolean }
  | { k: string; label?: string; t: 'multi'; opts: Opt[] | ((ctx: any, root: any) => Opt[]); hint?: string }
  | { k: string; label?: string; t: 'obj'; fields: Field[]; optional?: boolean; hint?: string }
  | { k: string; label?: string; t: 'variant'; key: string; variants: Record<string, Field[]>; optional?: boolean; hint?: string }
  | { k: string; label?: string; t: 'list'; item: Field; hint?: string; newItem: () => any }
  | { k: string; label?: string; t: 'kv'; hint?: string; numeric?: boolean };

const optsOf = (o: any, ctx: any, root: any): Opt[] => (typeof o === 'function' ? o(ctx, root) : o);

export function SchemaForm({ fields, value, onChange, ctx, root }: { fields: Field[]; value: any; onChange: (v: any) => void; ctx: any; root?: any }) {
  const v = value || {}; const r = root ?? v;
  const set = (k: string, x: any) => { const n = { ...v }; if (x === undefined) delete n[k]; else n[k] = x; onChange(n); };
  return <div className="form">{fields.map((f) => <FieldRow key={f.k} f={f} value={v[f.k]} onChange={(x) => set(f.k, x)} ctx={ctx} root={r} />)}</div>;
}

function FieldRow({ f, value, onChange, ctx, root }: { f: Field; value: any; onChange: (v: any) => void; ctx: any; root: any }) {
  const label = f.label ?? f.k;
  const lbl = <label title={f.hint}>{label}</label>;
  switch (f.t) {
    case 'num': return <>{lbl}<input type="number" min={f.min} max={f.max} step={f.step ?? 'any'} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} aria-label={label} /></>;
    case 'text': return <>{lbl}<input value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} aria-label={label} /></>;
    case 'textarea': return <>{lbl}<textarea rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} aria-label={label} /></>;
    case 'color': return <>{lbl}<div className="row"><input type="color" value={/^#[0-9a-f]{6}$/i.test(value || '') ? value : '#888888'} onChange={(e) => onChange(e.target.value)} aria-label={label} /><input className="grow" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} /></div></>;
    case 'bool': return <>{lbl}<input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} aria-label={label} /></>;
    case 'tags': return <>{lbl}<input value={(value || []).join(', ')} placeholder="comma, separated" onChange={(e) => onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} aria-label={label} /></>;
    case 'image': return <>{lbl}<div className="row">{value && <img src={value} style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4 }} />}
      <input type="file" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; if (!file) return; if (file.size > 500_000) { alert('Image must be under 500 KB'); return; } const rd = new FileReader(); rd.onload = () => onChange(String(rd.result)); rd.readAsDataURL(file); }} aria-label={label} />
      {value && <button className="small ghost" onClick={() => onChange(undefined)}>Remove</button>}</div></>;
    case 'select': {
      const opts = optsOf(f.opts, ctx, root);
      return <>{lbl}<select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} aria-label={label}>{(f.optional || value == null) && <option value="">—</option>}{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{value != null && !opts.some(([k]) => k === value) && <option value={value}>{value} (missing)</option>}</select></>;
    }
    case 'multi': {
      const opts = optsOf(f.opts, ctx, root); const cur: string[] = value || [];
      return <>{lbl}<div className="row wrap" style={{ gap: 4 }}>{opts.map(([k, l]) => <label key={k} className="row small" style={{ gap: 3 }}><input type="checkbox" checked={cur.includes(k)} onChange={(e) => onChange(e.target.checked ? [...cur, k] : cur.filter((x) => x !== k))} />{l}</label>)}</div></>;
    }
    case 'obj':
      if (f.optional && value == null) return <>{lbl}<button className="small" onClick={() => onChange({})}>+ Add {label.toLowerCase()}</button></>;
      return <div className="full subform"><div className="row between"><b className="small">{label}</b>{f.optional && <button className="small ghost" onClick={() => onChange(undefined)}>Remove</button>}</div>
        <SchemaForm fields={f.fields} value={value} onChange={onChange} ctx={ctx} root={root} /></div>;
    case 'variant': {
      if (f.optional && value == null) return <>{lbl}<button className="small" onClick={() => onChange({ [f.key]: Object.keys(f.variants)[0] })}>+ Add {label.toLowerCase()}</button></>;
      const v = value || { [f.key]: Object.keys(f.variants)[0] }; const kind = v[f.key];
      return <div className="full subform"><div className="row between"><b className="small">{label}</b>
        <select value={kind} onChange={(e) => onChange({ [f.key]: e.target.value })} aria-label={`${label} type`}>{Object.keys(f.variants).map((k) => <option key={k}>{k}</option>)}</select>
        {f.optional && <button className="small ghost" onClick={() => onChange(undefined)}>Remove</button>}</div>
        <SchemaForm fields={f.variants[kind] || []} value={v} onChange={(x) => onChange({ ...x, [f.key]: kind })} ctx={ctx} root={root} /></div>;
    }
    case 'kv': {
      const entries = Object.entries(value || {}) as [string, any][];
      const put = (list: [string, any][]) => onChange(Object.fromEntries(list.filter(([k]) => k !== '')));
      return <div className="full col" style={{ gap: 4 }}>
        <div className="row between"><b className="small" title={f.hint}>{label}</b><button className="small" onClick={() => put([...entries, [`new${entries.length + 1}`, f.numeric ? 1 : '']])}>+ Add</button></div>
        {entries.map(([k, v], i) => <div key={i} className="row"><input className="grow" value={k} onChange={(e) => { const n = [...entries]; n[i] = [e.target.value, v]; put(n); }} aria-label={`${label} name`} />
          <input className="grow" value={v} onChange={(e) => { const n = [...entries]; const raw = e.target.value; n[i] = [k, f.numeric || /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) || 0 : raw]; put(n); }} aria-label={`${label} value`} />
          <button className="small ghost" onClick={() => put(entries.filter((_, j) => j !== i))} aria-label="Remove">✕</button></div>)}
      </div>;
    }
    case 'list': {
      const arr: any[] = value || [];
      return <div className="full col" style={{ gap: 4 }}>
        <div className="row between"><b className="small" title={f.hint}>{label} ({arr.length})</b><button className="small" onClick={() => onChange([...arr, f.newItem()])}>+ Add</button></div>
        {arr.map((it, i) => (
          <div key={i} className="subform">
            <div className="row between"><span className="small muted">#{i + 1}</span><span className="row" style={{ gap: 2 }}>
              <button className="small ghost" disabled={i === 0} onClick={() => { const n = [...arr]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onChange(n); }} aria-label="Move up">↑</button>
              <button className="small ghost" onClick={() => onChange(arr.filter((_, j) => j !== i))} aria-label="Remove item">✕</button></span></div>
            <FieldRowWrap f={f.item} value={it} onChange={(x) => { const n = [...arr]; n[i] = x; onChange(n); }} ctx={ctx} root={root} />
          </div>))}
      </div>;
    }
  }
}
function FieldRowWrap({ f, value, onChange, ctx, root }: { f: Field; value: any; onChange: (v: any) => void; ctx: any; root: any }) {
  if (f.t === 'obj') return <SchemaForm fields={f.fields} value={value} onChange={onChange} ctx={ctx} root={root} />;
  if (f.t === 'variant') return <FieldRow f={{ ...f, label: f.label ?? 'type', optional: false }} value={value} onChange={onChange} ctx={ctx} root={root} />;
  return <div className="form"><FieldRow f={f} value={value} onChange={onChange} ctx={ctx} root={root} /></div>;
}
