// Geometry utilities. All units are metres / radians.
export interface Vec2 { x: number; y: number }

export const v = (x = 0, y = 0): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
export const len = (a: Vec2) => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: Vec2): Vec2 => { const l = len(a); return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; };
export const fromAngle = (ang: number, l = 1): Vec2 => ({ x: Math.cos(ang) * l, y: Math.sin(ang) * l });
export const angleOf = (a: Vec2) => Math.atan2(a.y, a.x);
export const rotate = (a: Vec2, ang: number): Vec2 => { const c = Math.cos(ang), s = Math.sin(ang); return { x: a.x * c - a.y * s, y: a.x * s + a.y * c }; };
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const clamp01 = (x: number) => clamp(x, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const wrapAngle = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
export const angleDiff = (a: number, b: number) => wrapAngle(a - b);
export const round = (x: number, d = 3) => { const f = 10 ** d; return Math.round(x * f) / f; };
export const roundVec = (a: Vec2, d = 3): Vec2 => ({ x: round(a.x, d), y: round(a.y, d) });
export const clampLen = (a: Vec2, max: number): Vec2 => { const l = len(a); return l > max && l > 0 ? scale(a, max / l) : a; };

// ---- World-space shapes ----
export type WShape = { kind: 'circle'; c: Vec2; r: number } | { kind: 'poly'; pts: Vec2[] };

/** Rectangle centred at c, width w (local x), height h (local y), rotated by rot. */
export function rectPoly(c: Vec2, w: number, h: number, rot = 0): Vec2[] {
  const hw = w / 2, hh = h / 2;
  return [v(-hw, -hh), v(hw, -hh), v(hw, hh), v(-hw, hh)].map((p) => add(c, rotate(p, rot)));
}

export function polyCentroid(pts: Vec2[]): Vec2 {
  let x = 0, y = 0; for (const p of pts) { x += p.x; y += p.y; } return { x: x / pts.length, y: y / pts.length };
}

/** Ensure counter-clockwise winding. */
export function ccw(pts: Vec2[]): Vec2[] {
  let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
  return a < 0 ? [...pts].reverse() : pts;
}

export function pointInPoly(p: Vec2, pts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub(b, a); const t = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1e-12), 0, 1); return add(a, scale(ab, t));
}

/** Contact between circle and convex polygon. normal points from polygon toward circle. */
export function circlePolyContact(c: Vec2, r: number, pts: Vec2[]): { hit: boolean; normal: Vec2; depth: number } {
  const inside = pointInPoly(c, pts);
  let best = Infinity, bestPt = pts[0];
  for (let i = 0; i < pts.length; i++) {
    const q = closestPointOnSegment(c, pts[i], pts[(i + 1) % pts.length]);
    const d = dist(c, q); if (d < best) { best = d; bestPt = q; }
  }
  if (inside) {
    const n = norm(sub(bestPt, c));
    return { hit: true, normal: len(n) > 0 ? n : v(1, 0), depth: r + best };
  }
  if (best < r) { const n = norm(sub(c, bestPt)); return { hit: true, normal: n, depth: r - best }; }
  return { hit: false, normal: v(0, 0), depth: 0 };
}

export function circleCircleContact(a: Vec2, ra: number, b: Vec2, rb: number): { hit: boolean; normal: Vec2; depth: number } {
  const d = dist(a, b); const rr = ra + rb;
  if (d >= rr) return { hit: false, normal: v(0, 0), depth: 0 };
  const n = d > 1e-9 ? scale(sub(a, b), 1 / d) : v(1, 0); // from b toward a
  return { hit: true, normal: n, depth: rr - d };
}

function project(pts: Vec2[], axis: Vec2): [number, number] {
  let lo = Infinity, hi = -Infinity; for (const p of pts) { const d = dot(p, axis); if (d < lo) lo = d; if (d > hi) hi = d; } return [lo, hi];
}
export function polyPolyOverlap(a: Vec2[], b: Vec2[]): boolean {
  for (const pts of [a, b]) for (let i = 0; i < pts.length; i++) {
    const e = sub(pts[(i + 1) % pts.length], pts[i]); const axis = norm(perp(e));
    const [a0, a1] = project(a, axis), [b0, b1] = project(b, axis);
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}

export function shapesOverlap(s1: WShape, s2: WShape): boolean {
  if (s1.kind === 'circle' && s2.kind === 'circle') return dist(s1.c, s2.c) < s1.r + s2.r;
  if (s1.kind === 'circle' && s2.kind === 'poly') return circlePolyContact(s1.c, s1.r, s2.pts).hit;
  if (s1.kind === 'poly' && s2.kind === 'circle') return circlePolyContact(s2.c, s2.r, s1.pts).hit;
  return polyPolyOverlap((s1 as any).pts, (s2 as any).pts);
}

export function shapeCenter(s: WShape): Vec2 { return s.kind === 'circle' ? s.c : polyCentroid(s.pts); }

/** Sector polygon (convex for span <= 180 deg) from centre c between angles a0..a1 with radius r. */
export function sectorPoly(c: Vec2, r: number, a0: number, a1: number, segs = 6): Vec2[] {
  const pts: Vec2[] = [c]; for (let i = 0; i <= segs; i++) pts.push(add(c, fromAngle(lerp(a0, a1, i / segs), r))); return ccw(pts);
}

export function intervalOverlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}
