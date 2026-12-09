// Canvas renderer for the tactical map: terrain, objects, characters, overlays, playback effects.
import type { Vec2, WShape } from '../../shared/math';
import type { CharacterEntity, Content, Entity, FrameSample, ObjectEntity, VfxDef, WorldState } from '../../shared/types';
import { CODE_POSTURE, POSTURE_RADIUS_MULT } from '../../shared/engine/constants';
import { isChar, isObj, objectProps } from '../../shared/engine/world';
import { bleedRate } from '../../shared/engine/physiology';

export interface Camera { x: number; y: number; s: number }
export interface FxItem { kind: 'vfx' | 'text'; at: Vec2; start: number; dur: number; vfx?: VfxDef; text?: string; color?: string }
export interface Overlay {
  region?: Vec2[]; path?: Vec2[]; turnEnds?: Vec2[]; targets?: { pos: Vec2; color: string; label?: string }[];
  volumes?: { shape: WShape; color: string }[]; highlight?: string[]; selected?: string | null; hovered?: string | null;
  rect?: { x: number; y: number; w: number; h: number } | null; ghost?: { pos: Vec2; r: number; color: string; glyph?: string } | null;
  fx?: FxItem[]; eventMarker?: Vec2 | null; aimLines?: { from: Vec2; to: Vec2; color: string }[];
}
export interface DrawOpts { dm: boolean; overlay: Overlay; frame?: Record<string, FrameSample> | null; objState?: Record<string, string>; now: number; myIds?: Set<string>; showNames: boolean }

const imgCache = new Map<string, HTMLImageElement>();
function img(src: string) { let i = imgCache.get(src); if (!i) { i = new Image(); i.src = src; imgCache.set(src, i); } return i.complete && i.naturalWidth ? i : null; }

export const toScreen = (cam: Camera, W: number, H: number, p: Vec2) => ({ x: (p.x - cam.x) * cam.s + W / 2, y: (p.y - cam.y) * cam.s + H / 2 });
export const toWorld = (cam: Camera, W: number, H: number, sx: number, sy: number) => ({ x: (sx - W / 2) / cam.s + cam.x, y: (sy - H / 2) / cam.s + cam.y });

export function fitCamera(world: WorldState, W: number, H: number): Camera {
  const s = Math.max(8, Math.min((W - 40) / world.bounds.w, (H - 40) / world.bounds.h));
  return { x: world.bounds.w / 2, y: world.bounds.h / 2, s };
}

const skinOf = (c: CharacterEntity, content: Content) => (c.sheet.skinId && Object.prototype.hasOwnProperty.call(content.skins, c.sheet.skinId) ? content.skins[c.sheet.skinId]?.appearance : undefined);
export function charColor(c: CharacterEntity, content: Content) { return skinOf(c, content)?.color || c.sheet.appearance?.color || '#3a7bd5'; }
export function charGlyph(c: CharacterEntity, content: Content) { return skinOf(c, content)?.glyph || c.sheet.appearance?.glyph || c.name[0]; }
export function charImage(c: CharacterEntity, content: Content) { return skinOf(c, content)?.image || c.sheet.appearance?.image; }

export function drawWorld(ctx: CanvasRenderingContext2D, W: number, H: number, cam: Camera, world: WorldState, content: Content, o: DrawOpts) {
  const S = (p: Vec2) => toScreen(cam, W, H, p);
  ctx.save(); ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#0c0f14'; ctx.fillRect(0, 0, W, H);
  // world floor
  const tl = S({ x: 0, y: 0 }); const br = S({ x: world.bounds.w, y: world.bounds.h });
  ctx.fillStyle = '#2b3038'; ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  for (const t of world.terrain) {
    ctx.fillStyle = t.color || content.terrains[t.terrainId || '']?.appearance.color || '#3a3f47';
    if (t.shape.type === 'rect') { const a = S({ x: t.shape.x, y: t.shape.y }); ctx.fillRect(a.x, a.y, t.shape.w * cam.s, t.shape.h * cam.s); }
    else { ctx.beginPath(); t.shape.pts.forEach((p, i) => { const q = S(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fill(); }
    if (t.hazard) { ctx.save(); ctx.strokeStyle = '#ff7a1a66'; ctx.setLineDash([4, 4]); if (t.shape.type === 'rect') { const a = S({ x: t.shape.x, y: t.shape.y }); ctx.strokeRect(a.x, a.y, t.shape.w * cam.s, t.shape.h * cam.s); } ctx.restore(); }
  }
  // grid
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = 0; x <= world.bounds.w; x++) { const a = S({ x, y: 0 }), b = S({ x, y: world.bounds.h }); ctx.moveTo(a.x + 0.5, a.y); ctx.lineTo(b.x + 0.5, b.y); }
  for (let y = 0; y <= world.bounds.h; y++) { const a = S({ x: 0, y }), b = S({ x: world.bounds.w, y }); ctx.moveTo(a.x, a.y + 0.5); ctx.lineTo(b.x, b.y + 0.5); }
  ctx.stroke(); ctx.strokeStyle = '#59616f'; ctx.lineWidth = 2; ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  if (o.overlay.rect) { const r = o.overlay.rect; const a = S({ x: r.x, y: r.y }); ctx.fillStyle = 'rgba(217,164,65,.2)'; ctx.strokeStyle = '#d9a441'; ctx.fillRect(a.x, a.y, r.w * cam.s, r.h * cam.s); ctx.strokeRect(a.x, a.y, r.w * cam.s, r.h * cam.s); }

  const ents = Object.values(world.entities).filter((e) => !e.removed);
  const posOf = (e: Entity): { p: Vec2; facing: number; posture?: string; z: number } | null => {
    const f = o.frame; if (f) { const s = f[e.id]; if (!s) return null; return { p: { x: s[0], y: s[1] }, facing: s[2], posture: CODE_POSTURE[s[3]], z: s[4] }; }
    if (isObj(e) && e.location.type !== 'world') return null; return { p: e.pos, facing: isChar(e) ? e.facing : e.rot, posture: isChar(e) ? e.posture : undefined, z: e.z };
  };
  // objects: areas first, then solids
  const objs = ents.filter(isObj).map((e) => ({ e, ps: posOf(e) })).filter((x) => x.ps);
  const layer = (e: ObjectEntity) => { const pr = objectProps(content, e); return pr.def.pickup ? 2 : pr.solid ? 1 : 0; };
  const sorted = objs.sort((a, b) => layer(a.e) - layer(b.e));
  for (const { e, ps } of sorted) drawObject(ctx, cam, S, content, o.objState?.[e.id] ? { ...e, state: o.objState[e.id] } : e, ps!.p, ps!.facing, ps!.z, o);
  // overlays under characters
  if (o.overlay.region && o.overlay.region.length > 2) { ctx.beginPath(); o.overlay.region.forEach((p, i) => { const q = S(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fillStyle = 'rgba(90,162,255,0.13)'; ctx.fill(); ctx.strokeStyle = 'rgba(90,162,255,0.7)'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]); }
  if (o.overlay.path && o.overlay.path.length) { ctx.fillStyle = 'rgba(240,196,106,0.75)'; for (const p of o.overlay.path) { const q = S(p); ctx.beginPath(); ctx.arc(q.x, q.y, 2, 0, Math.PI * 2); ctx.fill(); } }
  for (const [i, p] of (o.overlay.turnEnds || []).entries()) { const q = S(p); ctx.strokeStyle = '#f0c46a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q.x, q.y, 6 - i, 0, Math.PI * 2); ctx.stroke(); }
  for (const l of o.overlay.aimLines || []) { const a = S(l.from), b = S(l.to); ctx.strokeStyle = l.color; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]); }
  for (const v of o.overlay.volumes || []) drawShape(ctx, S, cam, v.shape, v.color);
  // characters
  for (const e of ents.filter(isChar)) { const ps = posOf(e); if (ps) drawCharacter(ctx, cam, S, content, world, e, ps.p, ps.facing, (ps.posture as any) || e.posture, o); }
  for (const t of o.overlay.targets || []) { const q = S(t.pos); ctx.strokeStyle = t.color; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(q.x - 7, q.y - 7); ctx.lineTo(q.x + 7, q.y + 7); ctx.moveTo(q.x + 7, q.y - 7); ctx.lineTo(q.x - 7, q.y + 7); ctx.stroke(); if (t.label) { ctx.font = '13px system-ui'; ctx.fillStyle = t.color; ctx.fillText(t.label, q.x + 9, q.y - 6); } }
  if (o.overlay.ghost) { const g = o.overlay.ghost; const q = S(g.pos); ctx.globalAlpha = 0.55; ctx.fillStyle = g.color; ctx.beginPath(); ctx.arc(q.x, q.y, g.r * cam.s, 0, Math.PI * 2); ctx.fill(); if (g.glyph) { ctx.fillStyle = '#fff'; ctx.font = `${Math.max(10, g.r * cam.s)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(g.glyph, q.x, q.y); } ctx.globalAlpha = 1; }
  if (o.overlay.eventMarker) { const q = S(o.overlay.eventMarker); const r = 14 + 4 * Math.sin(o.now / 120); ctx.strokeStyle = '#f0c46a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.stroke(); }
  // effects
  for (const fx of o.overlay.fx || []) {
    const k = (o.now - fx.start) / (fx.dur * 1000); if (k < 0 || k > 1) continue; const q = S(fx.at);
    if (fx.kind === 'text') { ctx.globalAlpha = 1 - k; ctx.font = 'bold 13px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.fillText(fx.text || '', q.x + 1, q.y - 22 - k * 24 + 1); ctx.fillStyle = fx.color || '#fff'; ctx.fillText(fx.text || '', q.x, q.y - 22 - k * 24); ctx.globalAlpha = 1; continue; }
    const v = fx.vfx!; const R = v.radius * cam.s;
    ctx.globalAlpha = (1 - k) * 0.85;
    if (v.preset === 'burst' || v.preset === 'flash') { const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, R * (0.3 + k)); g.addColorStop(0, '#fff8'); g.addColorStop(0.4, v.color); g.addColorStop(1, 'transparent'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q.x, q.y, R * (0.3 + k), 0, Math.PI * 2); ctx.fill(); }
    else if (v.preset === 'ring') { ctx.strokeStyle = v.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(q.x, q.y, R * k, 0, Math.PI * 2); ctx.stroke(); }
    else { ctx.fillStyle = v.color; for (let i = 0; i < 14; i++) { const a = i * 2.39996; const d = R * k * (0.5 + (i % 3) * 0.25); ctx.fillRect(q.x + Math.cos(a) * d - 2, q.y + Math.sin(a) * d - 2, 4, 4); } }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawShape(ctx: CanvasRenderingContext2D, S: (p: Vec2) => Vec2, cam: Camera, s: WShape, color: string) {
  ctx.beginPath();
  if (s.kind === 'circle') { const q = S(s.c); ctx.arc(q.x, q.y, s.r * cam.s, 0, Math.PI * 2); }
  else s.pts.forEach((p, i) => { const q = S(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
  ctx.closePath(); ctx.fillStyle = color + '33'; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
}

function drawObject(ctx: CanvasRenderingContext2D, cam: Camera, S: (p: Vec2) => Vec2, content: Content, e: ObjectEntity, p: Vec2, rot: number, z: number, o: DrawOpts) {
  const pr = objectProps(content, e); const ap = pr.appearance; const q = S(p);
  ctx.save(); ctx.translate(q.x, q.y - z * cam.s * 0.25); ctx.rotate(rot || 0);
  ctx.globalAlpha = (ap.opacity ?? 1) * (e.hidden ? 0.45 : 1);
  const sel = o.overlay.selected === e.id, hov = o.overlay.hovered === e.id, hl = o.overlay.highlight?.includes(e.id);
  ctx.beginPath();
  if (pr.shape.type === 'circle') ctx.arc(0, 0, pr.shape.r * cam.s, 0, Math.PI * 2); else ctx.rect(-pr.shape.w * cam.s / 2, -pr.shape.h * cam.s / 2, pr.shape.w * cam.s, pr.shape.h * cam.s);
  ctx.fillStyle = ap.color || '#888'; ctx.fill();
  const im = ap.image ? img(ap.image) : null;
  if (im) { ctx.save(); ctx.clip(); const sz = (pr.shape.type === 'circle' ? pr.shape.r * 2 : Math.max(pr.shape.w, pr.shape.h)) * cam.s; ctx.drawImage(im, -sz / 2, -sz / 2, sz, sz); ctx.restore(); }
  ctx.lineWidth = sel || hl ? 2.5 : 1; ctx.strokeStyle = sel ? '#f0c46a' : hl ? '#ffffff' : hov ? '#bbb' : pr.solid ? '#0008' : '#0000';
  if (e.hidden) { ctx.setLineDash([3, 3]); ctx.strokeStyle = '#a989ff'; ctx.lineWidth = 1.5; }
  ctx.stroke(); ctx.setLineDash([]);
  if (ap.glyph && !im) { ctx.rotate(-(rot || 0)); const size = Math.max(9, Math.min(28, (pr.shape.type === 'circle' ? pr.shape.r * 1.5 : Math.min(pr.shape.w, pr.shape.h)) * cam.s)); ctx.font = `${size}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(ap.glyph, 0, 1); }
  ctx.restore();
  if (o.dm && e.hidden && o.showNames) { ctx.font = '10px system-ui'; ctx.fillStyle = '#a989ff'; ctx.textAlign = 'center'; ctx.fillText('hidden', q.x, q.y + 16); }
}

function drawCharacter(ctx: CanvasRenderingContext2D, cam: Camera, S: (p: Vec2) => Vec2, content: Content, world: WorldState, c: CharacterEntity, p: Vec2, facing: number, posture: string, o: DrawOpts) {
  const q = S(p); const r = c.sheet.body.radius * (POSTURE_RADIUS_MULT[posture] ?? 1) * cam.s;
  const sel = o.overlay.selected === c.id, hov = o.overlay.hovered === c.id, hl = o.overlay.highlight?.includes(c.id), mine = o.myIds?.has(c.id);
  const color = charColor(c, content);
  ctx.save(); ctx.translate(q.x, q.y);
  if (sel) { ctx.strokeStyle = '#f0c46a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, r + 5, 0, Math.PI * 2); ctx.stroke(); }
  if (hl) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(0, 0, r + 8, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
  const bleeding = !o.frame && bleedRate(c, content) > 0.05;
  if (bleeding) { ctx.strokeStyle = `rgba(220,30,30,${0.5 + 0.4 * Math.sin(o.now / 200)})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, r + 2, 0, Math.PI * 2); ctx.stroke(); }
  ctx.rotate(facing);
  ctx.beginPath();
  if (posture === 'prone') ctx.ellipse(0, 0, r * 1.25, r * 0.7, 0, 0, Math.PI * 2);
  else if (posture === 'falling') ctx.ellipse(0, 0, r * 1.1, r * 0.85, 0.3 * Math.sin(o.now / 60), 0, Math.PI * 2);
  else ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = !c.alive ? '#3a3a3a' : !c.conscious ? '#5a5a5a' : color; ctx.globalAlpha = c.hidden ? 0.5 : 1; ctx.fill();
  const im = charImage(c, content); const imgEl = im ? img(im) : null;
  if (imgEl) { ctx.save(); ctx.clip(); ctx.rotate(-facing); ctx.drawImage(imgEl, -r, -r, r * 2, r * 2); ctx.restore(); }
  ctx.lineWidth = mine ? 2.5 : 1.5; ctx.strokeStyle = hov ? '#fff' : mine ? '#9fd0ff' : '#000a'; ctx.stroke();
  if (posture === 'crouching') { ctx.strokeStyle = '#fff8'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, 0, r * 0.6, 0, Math.PI * 2); ctx.stroke(); }
  // facing nub
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(r + 1, 0); ctx.lineTo(r - 6, -4); ctx.lineTo(r - 6, 4); ctx.closePath(); ctx.fill();
  ctx.rotate(-facing);
  ctx.globalAlpha = 1;
  if (!imgEl) { ctx.fillStyle = '#fff'; ctx.font = `${Math.max(9, r * 0.95)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(!c.alive ? '✝' : !c.conscious ? '✕' : charGlyph(c, content), 0, 1); }
  // held items
  for (const h of ['left', 'right'] as const) {
    const id = c.hands[h]; const it = id ? world.entities[id] : null; if (!isObj(it)) continue;
    const a = facing + (h === 'left' ? -0.9 : 0.9); const hx = Math.cos(a) * (r + 5), hy = Math.sin(a) * (r + 5);
    ctx.font = `${Math.max(9, cam.s * 0.25)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(objectProps(content, it).appearance.glyph || '•', hx, hy);
  }
  ctx.restore();
  if (o.showNames) {
    ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#000a'; ctx.fillText(c.name, q.x + 1, q.y + r + 4); ctx.fillStyle = mine ? '#bfe0ff' : '#e6e6e6'; ctx.fillText(c.name, q.x, q.y + r + 3);
    const sev = c.injuries.filter((i) => i.severity >= 0.05).slice(0, 6);
    sev.forEach((i, k) => { ctx.fillStyle = i.severity >= 0.75 ? '#ff3b3b' : i.severity >= 0.5 ? '#ff8a3b' : i.severity >= 0.25 ? '#ffd03b' : '#9adf6a'; ctx.fillRect(q.x - sev.length * 4 + k * 8, q.y - r - 8, 6, 4); });
  }
}
