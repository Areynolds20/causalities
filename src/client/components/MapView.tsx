import React, { useEffect, useRef, useState } from 'react';
import type { Vec2 } from '../../shared/math';
import { dist, pointInPoly } from '../../shared/math';
import type { Content, FrameSample, WorldState } from '../../shared/types';
import { charRadius, footprint, isChar, isObj, objectProps } from '../../shared/engine/world';
import { drawWorld, fitCamera, toWorld, type Camera, type Overlay } from '../render/mapRenderer';

export interface MapProps {
  world: WorldState; content: Content; dm: boolean; myIds: Set<string>; overlay: Overlay; frame?: Record<string, FrameSample> | null; objState?: Record<string, string>;
  onClick?: (p: Vec2, entityId: string | null, ev: React.MouseEvent) => void; onHover?: (p: Vec2 | null, entityId: string | null) => void;
  onCancel?: () => void; rectMode?: boolean; onRect?: (r: { x: number; y: number; w: number; h: number }) => void;
  tooltip?: (id: string) => React.ReactNode; cursor?: string; showNames?: boolean; children?: React.ReactNode;
}

export function pickEntity(world: WorldState, content: Content, p: Vec2, frame?: Record<string, FrameSample> | null): string | null {
  let best: string | null = null, bestScore = Infinity;
  for (const e of Object.values(world.entities)) {
    if (e.removed) continue;
    const pos = frame ? (frame[e.id] ? { x: frame[e.id][0], y: frame[e.id][1] } : null) : isObj(e) && e.location.type !== 'world' ? null : e.pos;
    if (!pos) continue;
    if (isChar(e)) { const d = dist(pos, p); if (d <= charRadius(e) + 0.08 && d < bestScore) { bestScore = d - 10; best = e.id; } continue; }
    const fp = footprint(content, { ...e, pos } as any);
    const inside = fp.kind === 'circle' ? dist(fp.c, p) <= Math.max(fp.r, 0.15) : pointInPoly(p, fp.pts);
    if (inside) { const score = dist(pos, p) + (objectProps(content, e).solid ? 0 : 5) - (objectProps(content, e).def.pickup ? 3 : 0); if (score < bestScore) { bestScore = score; best = e.id; } }
  }
  return best;
}

export function MapView(p: MapProps) {
  const wrap = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null);
  const cam = useRef<Camera | null>(null); const props = useRef(p); props.current = p;
  const worldIdRef = useRef<string>('');
  const [hover, setHover] = useState<{ id: string | null; sx: number; sy: number } | null>(null);
  const drag = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean; button: number; rect?: Vec2 } | null>(null);
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const rectRef = useRef(rect); rectRef.current = rect;

  useEffect(() => {
    let raf = 0; let alive = true;
    const loop = () => {
      if (!alive) return; const c = canvas.current, w = wrap.current;
      if (c && w) {
        const dpr = window.devicePixelRatio || 1; const W = w.clientWidth, H = w.clientHeight;
        if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
        const pr = props.current;
        if (!cam.current || worldIdRef.current !== pr.world.id) { cam.current = fitCamera(pr.world, W, H); worldIdRef.current = pr.world.id; }
        const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawWorld(ctx, W, H, cam.current, pr.world, pr.content, { dm: pr.dm, overlay: { ...pr.overlay, hovered: hoverRef.current, rect: rectRef.current || pr.overlay.rect }, frame: pr.frame, objState: pr.objState, now: performance.now(), myIds: pr.myIds, showNames: pr.showNames !== false });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, []);
  const hoverRef = useRef<string | null>(null); hoverRef.current = hover?.id ?? null;

  const worldAt = (e: React.MouseEvent | WheelEvent) => { const r = canvas.current!.getBoundingClientRect(); return toWorld(cam.current!, r.width, r.height, e.clientX - r.left, e.clientY - r.top); };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault(); if (!cam.current) return; const before = worldAt(e); const f = Math.exp(-e.deltaY * 0.0015);
    cam.current.s = Math.max(6, Math.min(220, cam.current.s * f)); const after = worldAt(e);
    cam.current.x += before.x - after.x; cam.current.y += before.y - after.y;
  };
  useEffect(() => { const c = canvas.current!; c.addEventListener('wheel', onWheel, { passive: false }); return () => c.removeEventListener('wheel', onWheel); }, []);

  return (
    <div ref={wrap} className="map-wrap" style={{ cursor: p.cursor || 'default' }} onContextMenu={(e) => { e.preventDefault(); }}>
      <canvas ref={canvas} data-testid="map"
        onMouseDown={(e) => {
          const wp = worldAt(e);
          drag.current = { sx: e.clientX, sy: e.clientY, cx: cam.current!.x, cy: cam.current!.y, moved: false, button: e.button, rect: p.rectMode && e.button === 0 ? wp : undefined };
        }}
        onMouseMove={(e) => {
          const wp = worldAt(e); const d = drag.current;
          if (d) {
            const dx = e.clientX - d.sx, dy = e.clientY - d.sy; if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
            if (d.rect && d.moved) { setRect({ x: Math.min(d.rect.x, wp.x), y: Math.min(d.rect.y, wp.y), w: Math.abs(wp.x - d.rect.x), h: Math.abs(wp.y - d.rect.y) }); return; }
            if (d.moved) { cam.current!.x = d.cx - dx / cam.current!.s; cam.current!.y = d.cy - dy / cam.current!.s; return; }
          }
          const id = pickEntity(p.world, p.content, wp, p.frame); const r = canvas.current!.getBoundingClientRect();
          setHover({ id, sx: e.clientX - r.left, sy: e.clientY - r.top }); p.onHover?.(wp, id);
        }}
        onMouseLeave={() => { setHover(null); p.onHover?.(null, null); drag.current = null; }}
        onMouseUp={(e) => {
          const d = drag.current; drag.current = null; if (!d) return;
          if (d.rect && rectRef.current) { if (rectRef.current.w > 0.2 && rectRef.current.h > 0.2) p.onRect?.(rectRef.current); setRect(null); return; }
          if (d.moved) return;
          if (e.button === 2) { p.onCancel?.(); return; }
          if (e.button !== 0) return;
          const wp = worldAt(e); p.onClick?.(wp, pickEntity(p.world, p.content, wp, p.frame), e);
        }}
      />
      {hover?.id && p.tooltip && <div className="tooltip" style={{ left: hover.sx + 14, top: hover.sy + 14 }}>{p.tooltip(hover.id)}</div>}
      {p.children}
    </div>
  );
}
