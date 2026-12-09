export const TICK_S = 0.01;                 // simulation step (s)
export const TURN_S = 0.5;                  // in-game time per turn (s)
export const TICKS_PER_TURN = Math.round(TURN_S / TICK_S); // 50
export const PHYS_EVERY = 5;                // physiology update cadence (ticks)
export const FRAME_EVERY = 2;               // playback frame sampling (ticks)
export const GRAVITY = 9.81;
export const REF_FRICTION = 0.8;            // friction at which control is unimpaired
export const MAX_EVENTS_PER_TURN = 4000;    // cascade guard

export const POSTURE_HEIGHT: Record<string, number> = { standing: 1, crouching: 0.64, prone: 0.22, falling: 0.5 };
export const POSTURE_RADIUS_MULT: Record<string, number> = { standing: 1, crouching: 1.1, prone: 1.5, falling: 1.2 };
export const POSTURE_CODE: Record<string, number> = { standing: 0, crouching: 1, prone: 2, falling: 3 };
export const CODE_POSTURE = ['standing', 'crouching', 'prone', 'falling'] as const;

export const HEIGHT_BANDS: Record<string, [number, number]> = { low: [0.1, 0.7], mid: [0.75, 1.35], high: [1.35, 1.8] };
// Body regions as fractions of current body height.
export const REGION_BANDS = { legs: [0, 0.48], torso: [0.48, 0.82], head: [0.82, 1.0] } as const;

export const SEVERITY_LABELS: [number, string][] = [[0.25, 'minor'], [0.5, 'moderate'], [0.75, 'serious'], [Infinity, 'critical']];
export function severityLabel(s: number): string { for (const [t, l] of SEVERITY_LABELS) if (s < t) return l; return 'critical'; }

export const TREAT_BLEED: Record<string, number> = { none: 1, stabilized: 0.1, basic: 0, advanced: 0 };
export const TREAT_STATUS: Record<string, number> = { none: 1, stabilized: 0.9, basic: 0.5, advanced: 0.25 };
export const TREAT_PAIN: Record<string, number> = { none: 1, stabilized: 0.85, basic: 0.6, advanced: 0.4 };
export const TREAT_ORDER: Record<string, number> = { none: 0, stabilized: 1, basic: 2, advanced: 3 };
