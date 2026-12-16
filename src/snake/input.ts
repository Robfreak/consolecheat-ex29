// Keyboard sets, conflict checks, shortcut guards and per-pad gamepad polling.

export type Dir = 0 | 1 | 2 | 3;
export type KeySet = [string, string, string, string]; // up, right, down, left

/** Defaults: P1 arrows, P2 WASD, P3 IJKL, P4 numpad 8/4/5/6. Stored as KeyboardEvent.code names. */
export const DEFAULT_KEYSETS: KeySet[] = [
  ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"],
  ["KeyW", "KeyD", "KeyS", "KeyA"],
  ["KeyI", "KeyL", "KeyK", "KeyJ"],
  ["Numpad8", "Numpad6", "Numpad5", "Numpad4"],
];

/** Keys reserved by the game: Escape pauses, Enter/Space are used by dialogs. */
export const RESERVED_CODES = ["Escape", "Tab"];

export function isValidCode(code: unknown): code is string {
  return typeof code === "string" && /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(Up|Down|Left|Right)|Space|Enter|Backspace|Minus|Equal|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote|ShiftLeft|ShiftRight|NumpadAdd|NumpadSubtract|NumpadMultiply|NumpadDivide|NumpadDecimal)$/.test(code);
}

export function codeLabel(code: string): string {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return "Num " + code.slice(6);
  const arrows: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
  return arrows[code] ?? code;
}

export function sanitizeKeysets(raw: unknown): KeySet[] {
  const out = DEFAULT_KEYSETS.map((k) => k.slice() as KeySet);
  if (!Array.isArray(raw)) return out;
  const cand = out.map((def, i) => {
    const r = raw[i];
    if (!Array.isArray(r) || r.length !== 4 || !r.every(isValidCode)) return def;
    return r.slice() as KeySet;
  });
  return keyConflicts(cand).length ? out : cand;
}

/** Codes that are used more than once across all players, or are reserved. */
export function keyConflicts(sets: readonly (readonly string[])[]): string[] {
  const count = new Map<string, number>();
  for (const s of sets) for (const c of s) count.set(c, (count.get(c) ?? 0) + 1);
  const bad = [...count.entries()].filter(([c, n]) => n > 1 || RESERVED_CODES.includes(c)).map(([c]) => c);
  return bad.sort();
}

/** Which player and direction a key code belongs to, among the active players. */
export function dirForCode(sets: readonly KeySet[], players: number, code: string): { player: number; dir: Dir } | null {
  for (let p = 0; p < Math.min(players, sets.length); p++) {
    const i = sets[p].indexOf(code);
    if (i >= 0) return { player: p, dir: i as Dir };
  }
  return null;
}

export type KeyTarget = { tagName?: string; isContentEditable?: boolean; type?: string } | null | undefined;

function tag(el: KeyTarget): string {
  return el?.tagName ? el.tagName.toUpperCase() : "";
}

/** Text fields, textareas, selects, sliders and editable content: no game keys and no shortcuts. */
export function isFormControl(el: KeyTarget): boolean {
  if (!el || !el.tagName) return false;
  const t = tag(el);
  if (el.isContentEditable) return true;
  if (t === "TEXTAREA" || t === "SELECT") return true;
  if (t !== "INPUT") return false;
  const type = (el.type ?? "text").toLowerCase();
  return !["checkbox", "radio", "button", "submit", "reset", "file", "color"].includes(type);
}

// ---- Gamepads -------------------------------------------------------------

export const DEADZONE = 0.5;

export type PadLike = {
  connected?: boolean;
  index?: number;
  id?: string;
  buttons: readonly { pressed: boolean; value?: number }[];
  axes?: readonly number[];
};

export function padKey(pad: PadLike): string {
  return (pad.index ?? 0) + ":" + (pad.id ?? "");
}

function down(b: { pressed: boolean; value?: number } | undefined): boolean {
  return !!b && (b.pressed || (b.value ?? 0) > 0.5);
}

export type PadState = { dirs: boolean[]; join: boolean; pause: boolean };

/**
 * Direction state from D-pad (12–15) and left stick. Beyond the dead zone (0.5) only the
 * dominant axis counts, so a diagonal stick gives one direction.
 */
export function readPad(pad: PadLike): PadState {
  // up, right, down, left
  const dirs = [down(pad.buttons[12]), down(pad.buttons[15]), down(pad.buttons[13]), down(pad.buttons[14])];
  const x = pad.axes?.[0] ?? 0;
  const y = pad.axes?.[1] ?? 0;
  if (Math.abs(x) > DEADZONE || Math.abs(y) > DEADZONE) {
    if (Math.abs(x) >= Math.abs(y)) {
      if (x > DEADZONE) dirs[1] = true;
      else if (x < -DEADZONE) dirs[3] = true;
    } else {
      if (y > DEADZONE) dirs[2] = true;
      else if (y < -DEADZONE) dirs[0] = true;
    }
  }
  // up, right, down, left
  const ordered = dirs;
  const join = pad.buttons.some((b, i) => i !== 9 && down(b)) || ordered.some(Boolean);
  return { dirs: ordered, join, pause: down(pad.buttons[9]) };
}

export type PadsMemory = Record<number, { key: string; state: PadState }>;
export type PadEvent = { index: number; key: string; id: string; kind: "dir"; dir: Dir } | { index: number; key: string; id: string; kind: "join" | "pause" };

/**
 * Polls every pad slot. Emits direction presses (released -> pressed), join (any button/direction
 * newly pressed) and pause (Options/Start, button 9).
 * The first poll of a pad, the first poll after a disconnect/reconnect and the first poll after a
 * different pad appears in that slot only record the state and emit nothing (pollPad pattern of
 * consolecheat-ex15), so held input on connect or load never joins, steers or starts.
 */
export function pollPads(pads: readonly (PadLike | null | undefined)[] | null | undefined, memory: PadsMemory) {
  const next: PadsMemory = {};
  const events: PadEvent[] = [];
  const connected: { index: number; key: string; id: string }[] = [];
  (pads ?? []).forEach((pad, slot) => {
    if (!pad || pad.connected === false) return;
    const index = pad.index ?? slot;
    const key = index + ":" + (pad.id ?? "");
    const state = readPad(pad);
    next[index] = { key, state };
    connected.push({ index, key, id: pad.id ?? "" });
    const prev = memory[index];
    if (!prev || prev.key !== key) return;
    const base = { index, key, id: pad.id ?? "" };
    for (let d = 0; d < 4; d++) if (state.dirs[d] && !prev.state.dirs[d]) events.push({ ...base, kind: "dir", dir: d as Dir });
    const anyNow = state.join;
    const anyPrev = prev.state.join;
    if ((anyNow && !anyPrev) || (state.dirs.some((v, d) => v && !prev.state.dirs[d]) && !anyPrev)) events.push({ ...base, kind: "join" });
    if (state.pause && !prev.state.pause) events.push({ ...base, kind: "pause" });
  });
  return { events, memory: next, connected };
}
