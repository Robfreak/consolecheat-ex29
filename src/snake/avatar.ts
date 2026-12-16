// Read-only access to the Pixel-Avatar-Studio draft (consolecheat-avatar-v1), same format as ex22/ex14:
// { "version": 1, "pixels": "<RLE for 64×64>" }, RLE "COUNT:0" or "COUNT:RRGGBBAA".
// Only getItem is ever called on this key.

export const AVATAR_KEY = "consolecheat-avatar-v1";
export const AVATAR_SIZE = 64;

export function decodeRuns(size: number, text: string, maxLength = 200_000): Uint8ClampedArray | null {
  const count = size * size;
  if (typeof text !== "string" || text.length === 0 || text.length > maxLength) return null;
  const out = new Uint8ClampedArray(count * 4);
  let written = 0;
  for (const run of text.split(",")) {
    const sep = run.indexOf(":");
    if (sep <= 0) return null;
    const n = Number(run.slice(0, sep));
    const payload = run.slice(sep + 1);
    if (!Number.isInteger(n) || n < 1 || written + n > count) return null;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    if (payload !== "0") {
      if (!/^[0-9a-fA-F]{8}$/.test(payload)) return null;
      r = parseInt(payload.slice(0, 2), 16);
      g = parseInt(payload.slice(2, 4), 16);
      b = parseInt(payload.slice(4, 6), 16);
      a = parseInt(payload.slice(6, 8), 16);
    }
    for (let k = 0; k < n; k++) {
      const o = (written + k) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
    written += n;
  }
  return written === count ? out : null;
}

export type RGB = [number, number, number];

export type AvatarResult = { ok: true; colors: RGB[] } | { ok: false; reason: "missing" | "blocked" | "corrupt" | "empty" };

/** Most frequent opaque colors (alpha >= 128), most frequent first, up to `limit`. */
export function frequentColors(pixels: Uint8ClampedArray, limit = 8): RGB[] {
  const counts = new Map<number, number>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const k = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([k]) => [(k >> 16) & 255, (k >> 8) & 255, k & 255] as RGB);
}

export function parseAvatar(raw: string | null): AvatarResult {
  if (raw === null) return { ok: false, reason: "missing" };
  try {
    const data = JSON.parse(raw) as Record<string, unknown> | null;
    if (!data || typeof data !== "object" || data.version !== 1 || typeof data.pixels !== "string") return { ok: false, reason: "corrupt" };
    const pixels = decodeRuns(AVATAR_SIZE, data.pixels);
    if (!pixels) return { ok: false, reason: "corrupt" };
    const colors = frequentColors(pixels);
    return colors.length ? { ok: true, colors } : { ok: false, reason: "empty" };
  } catch {
    return { ok: false, reason: "corrupt" };
  }
}

/** getItem only. */
export function readAvatar(storage: Pick<Storage, "getItem"> | null): AvatarResult {
  if (!storage) return { ok: false, reason: "blocked" };
  let raw: string | null;
  try {
    raw = storage.getItem(AVATAR_KEY);
  } catch {
    return { ok: false, reason: "blocked" };
  }
  return parseAvatar(raw);
}

export function hex(c: RGB): string {
  return "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

function lum(c: RGB): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}

export function contrast(a: RGB, b: RGB): number {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function parseHex(h: string): RGB {
  const s = h.replace("#", "");
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/** Perceptual-ish distance so similar colours are not given to two players. */
export function distance(a: RGB, b: RGB): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
}

export const DEFAULT_PLAYER_COLORS = ["#3ddc84", "#4da3ff", "#ffb020", "#ff5c8a"];
/** Darker defaults for the light board, where the bright colours lack contrast. */
export const DEFAULT_PLAYER_COLORS_LIGHT = ["#157a3c", "#1d4fb8", "#8a5300", "#b0184a"];
export const BOARD_DARK: RGB = [11, 16, 24];
export const BOARD_LIGHT: RGB = [232, 236, 228];

export const MIN_BOARD_CONTRAST = 3;
export const MIN_PLAYER_DISTANCE = 90;

/**
 * Builds 4 player colours from avatar colours. A colour is used only if it has contrast >= 3
 * against the board and is far enough from colours already chosen; remaining slots use the defaults
 * (or adjusted defaults). Always returns 4 distinct colours.
 */
export function playerPalette(avatar: readonly RGB[] | null, board: RGB): string[] {
  const chosen: RGB[] = [];
  const okWith = (c: RGB) => contrast(c, board) >= MIN_BOARD_CONTRAST && chosen.every((o) => distance(o, c) >= MIN_PLAYER_DISTANCE);
  for (const c of avatar ?? []) {
    if (chosen.length >= 4) break;
    if (okWith(c)) chosen.push(c);
  }
  const fallbacks: RGB[] = [...(contrast([255, 255, 255], board) > contrast([0, 0, 0], board) ? DEFAULT_PLAYER_COLORS : DEFAULT_PLAYER_COLORS_LIGHT).map(parseHex), [255, 255, 255], [0, 0, 0], [180, 120, 255], [0, 220, 220], [255, 120, 60], [90, 40, 140], [0, 100, 110], [140, 50, 0]];
  for (const c of fallbacks) {
    if (chosen.length >= 4) break;
    if (okWith(c)) chosen.push(c);
  }
  // last resort: relax the distance requirement
  for (const c of fallbacks) {
    if (chosen.length >= 4) break;
    if (contrast(c, board) >= MIN_BOARD_CONTRAST && !chosen.some((o) => distance(o, c) < 1)) chosen.push(c);
  }
  return chosen.slice(0, 4).map(hex);
}
