// Locally generated sound cues (WebAudio). The AudioContext is created only on the first user gesture.

export type Cue = "join" | "start" | "eat" | "power" | "die" | "win" | "count";

let ctx: AudioContext | null = null;
type AudioCtor = typeof AudioContext;

export function unlockAudio(): void {
  try {
    if (!ctx) {
      const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
      const C = w.AudioContext ?? w.webkitAudioContext;
      if (!C) return;
      ctx = new C();
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  } catch {
    ctx = null;
  }
}

const NOTES: Record<Cue, { f: number; d: number; type: OscillatorType }[]> = {
  join: [{ f: 660, d: 0.08, type: "square" }],
  count: [{ f: 440, d: 0.1, type: "square" }],
  start: [{ f: 880, d: 0.18, type: "square" }],
  eat: [{ f: 740, d: 0.06, type: "square" }, { f: 1100, d: 0.08, type: "square" }],
  power: [{ f: 520, d: 0.06, type: "triangle" }, { f: 780, d: 0.06, type: "triangle" }, { f: 1040, d: 0.1, type: "triangle" }],
  die: [{ f: 200, d: 0.25, type: "sawtooth" }],
  win: [{ f: 523, d: 0.1, type: "triangle" }, { f: 659, d: 0.1, type: "triangle" }, { f: 784, d: 0.25, type: "triangle" }],
};

export function playCue(cue: Cue, enabled: boolean): void {
  if (!enabled || !ctx) return;
  try {
    let t = ctx.currentTime;
    for (const n of NOTES[cue]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type;
      osc.frequency.value = n.f;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + n.d + 0.02);
      t += n.d + 0.02;
    }
  } catch {
    // Sound is optional.
  }
}
