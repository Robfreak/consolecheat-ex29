// Own localStorage key for Pixel-Snake-Arena: highscores, settings and key mapping.
import { DEFAULT_SETTINGS, sanitizeSettings, type BoardSize, type Mode, type Settings } from "./sim.ts";
import { DEFAULT_KEYSETS, sanitizeKeysets, type KeySet } from "./input.ts";

export const STORE_KEY = "consolecheat-snake-v1";
export const STORE_SCHEMA = "consolecheat-snake";
export const STORE_VERSION = 1;
export const LANG_KEY = "consolecheat-lang";
export const THEME_KEY = "consolecheat-theme";
export const TOP_N = 10;
export const HS_NAME_MAX = 12;

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Highscore = { name: string; score: number; players: number };
export type Highscores = Record<string, Highscore[]>;

export type StoreState = { settings: Settings; keys: KeySet[]; highscores: Highscores };

export type LoadStatus = "ok" | "empty" | "corrupt" | "blocked";

export function hsKey(mode: Mode, board: BoardSize): string {
  return mode + "-" + board;
}

export function emptyState(): StoreState {
  return { settings: { ...DEFAULT_SETTINGS }, keys: DEFAULT_KEYSETS.map((k) => k.slice() as KeySet), highscores: {} };
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cleanHsName(value: unknown): string {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, HS_NAME_MAX).join("").trim();
}

const HS_KEYS = ["last", "score"].flatMap((m) => ["small", "medium", "large"].map((b) => m + "-" + b));

export function parseState(raw: string): StoreState | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!plain(data) || data.schema !== STORE_SCHEMA || data.version !== STORE_VERSION) return null;
  const out = emptyState();
  out.settings = sanitizeSettings(data.settings);
  out.keys = sanitizeKeysets(data.keys);
  if (plain(data.highscores)) {
    for (const k of HS_KEYS) {
      const list = data.highscores[k];
      if (!Array.isArray(list)) continue;
      const clean: Highscore[] = [];
      for (const e of list) {
        if (!plain(e) || typeof e.score !== "number" || !Number.isFinite(e.score) || e.score < 0) continue;
        const players = typeof e.players === "number" && e.players >= 1 && e.players <= 4 ? Math.round(e.players) : 1;
        clean.push({ name: cleanHsName(e.name) || "?", score: Math.floor(e.score), players });
      }
      clean.sort((a, b) => b.score - a.score);
      if (clean.length) out.highscores[k] = clean.slice(0, TOP_N);
    }
  }
  return out;
}

/** Inserts a score into the top 10 of its list. Returns the new list and the rank (1-based) or null if not placed. */
export function insertHighscore(list: readonly Highscore[], entry: Highscore): { list: Highscore[]; rank: number | null } {
  const e = { name: cleanHsName(entry.name) || "?", score: Math.max(0, Math.floor(entry.score)), players: entry.players };
  const out = list.slice();
  let idx = out.findIndex((x) => e.score > x.score);
  if (idx < 0) idx = out.length;
  out.splice(idx, 0, e);
  const trimmed = out.slice(0, TOP_N);
  return { list: trimmed, rank: idx < TOP_N ? idx + 1 : null };
}

export function qualifies(list: readonly Highscore[], score: number): boolean {
  return score > 0 && (list.length < TOP_N || score > list[list.length - 1].score);
}

export function serializeState(state: StoreState): string {
  return JSON.stringify({ schema: STORE_SCHEMA, version: STORE_VERSION, settings: state.settings, keys: state.keys, highscores: state.highscores });
}

export function loadState(storage: Pick<Storage, "getItem"> | null): { state: StoreState; status: LoadStatus } {
  if (!storage) return { state: emptyState(), status: "blocked" };
  let raw: string | null;
  try {
    raw = storage.getItem(STORE_KEY);
  } catch {
    return { state: emptyState(), status: "blocked" };
  }
  if (raw === null) return { state: emptyState(), status: "empty" };
  const state = parseState(raw);
  return state ? { state, status: "ok" } : { state: emptyState(), status: "corrupt" };
}

export function saveState(storage: Pick<Storage, "setItem"> | null, state: StoreState): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

/** Removes only consolecheat-snake-v1. */
export function resetStore(storage: Pick<Storage, "removeItem">): boolean {
  try {
    storage.removeItem(STORE_KEY);
    return true;
  } catch {
    return false;
  }
}
