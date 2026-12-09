// Synthesised sound effects (WebAudio). Custom uploaded audio (data URLs) is also supported.
import type { Content, SfxDef } from '../../shared/types';

let ctx: AudioContext | null = null; let muted = localStorage.getItem('caus.muted') === '1';
export const isMuted = () => muted;
export function setMuted(m: boolean) { muted = m; localStorage.setItem('caus.muted', m ? '1' : '0'); }
function ac() { if (!ctx) { try { ctx = new AudioContext(); } catch { return null; } } if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; }
window.addEventListener('pointerdown', () => ac(), { once: true });

function noiseBuf(a: AudioContext, dur: number) { const b = a.createBuffer(1, Math.max(1, Math.floor(a.sampleRate * dur)), a.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }

export function playSfx(sfx: string | SfxDef | undefined, content?: Content | null) {
  if (muted || !sfx) return; const a = ac(); if (!a) return;
  const def: SfxDef | undefined = typeof sfx === 'string' ? content?.sfx?.[sfx] || { preset: sfx as any } : sfx;
  if (!def) return;
  if (def.audio) { const el = new Audio(def.audio); el.volume = def.volume ?? 0.6; el.play().catch(() => {}); return; }
  const t = a.currentTime; const vol = def.volume ?? 0.5; const dur = def.durationS ?? 0.2; const g = a.createGain(); g.connect(a.destination);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  const osc = (type: OscillatorType, f0: number, f1: number) => { const o = a.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); o.connect(g); o.start(t); o.stop(t + dur); };
  const noise = (filter: BiquadFilterType, f: number) => { const s = a.createBufferSource(); s.buffer = noiseBuf(a, dur); const bq = a.createBiquadFilter(); bq.type = filter; bq.frequency.value = f; s.connect(bq); bq.connect(g); s.start(t); };
  switch (def.preset) {
    case 'thud': osc('sine', def.freq ?? 110, 40); noise('lowpass', 400); break;
    case 'crack': noise('highpass', 1800); osc('square', 300, 80); break;
    case 'boom': noise('lowpass', 300); osc('sine', def.freq ?? 60, 25); break;
    case 'swish': noise('bandpass', 2400); break;
    case 'clang': osc('triangle', def.freq ?? 700, 650); osc('sine', (def.freq ?? 700) * 1.47, 900); break;
    case 'splash': noise('lowpass', 1200); break;
    default: osc('sine', def.freq ?? 880, (def.freq ?? 880) * 0.98);
  }
}
