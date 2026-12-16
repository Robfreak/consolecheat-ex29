// Pixel-Snake-Arena: pure, deterministic simulation with a fixed tick.
// No DOM, no timers; the UI drives it with a FixedStepper (same idea as the ex24 level editor).
//
// Rules (documented in the README):
// - Input buffer: up to 2 turns per player. A turn is queued only if it is neither equal to nor the
//   opposite of the direction the snake WILL be moving when that turn is applied, i.e. the last
//   already queued turn, or the current movement direction if the queue is empty. One queued turn
//   is applied per tick. So Right, then fast Up + Left queues Up and then Left (Left is checked
//   against Up, not against Right), and never turns 180°.
// - All moves of a tick are resolved together:
//   * Head-on: two or more heads move into the same cell -> all of them die.
//   * Swap: A moves into B's head cell and B moves into A's head cell in the same tick -> both die.
//   * A tail cell that moves away in the same tick is free, unless that snake eats (grows) this tick.
//   * Walls kill unless wrap mode is on. Hitting your own body or another snake kills you,
//     unless you are a ghost (ghosts pass through snakes, not walls).
//   * A shield absorbs one lethal hit: the snake survives, stays on its cell this tick and loses the shield.
// - Speed: starts at 8 ticks/s and grows by 0.4 ticks/s per food eaten in the round (all players), capped at 20/s.

export type Dir = 0 | 1 | 2 | 3; // up, right, down, left
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];

export type BoardSize = "small" | "medium" | "large";
export const BOARDS: Record<BoardSize, { w: number; h: number }> = {
  small: { w: 16, h: 16 },
  medium: { w: 24, h: 24 },
  large: { w: 32, h: 32 },
};

export type Mode = "last" | "score";
export type PowerKind = "boost" | "slow" | "shield" | "shrink" | "ghost" | "double";
export const POWER_KINDS: PowerKind[] = ["boost", "slow", "shield", "shrink", "ghost", "double"];

/**
 * Durations in simulation ticks (8 ticks = 1 s at start speed; durations count ticks, not seconds).
 * The counter is set to the full duration on pickup and only decremented from the next tick on,
 * so the effect lasts exactly this many ticks after the pickup tick.
 */
export const POWER_TICKS: Record<PowerKind, number> = {
  boost: 40,
  slow: 40,
  shield: 0, // until used
  shrink: 0, // instant
  ghost: 40,
  double: 64,
};
export const POWER_LIFETIME = 80; // ticks a power-up stays on the board
export const POWER_FIRST = 16; // tick of the first spawn attempt
export const POWER_SPAWN_EVERY = 48; // ticks between spawn attempts
export const MAX_POWERUPS = 2;
export const FOOD_COUNT = 2;

export const BASE_TPS = 8;
export const MAX_TPS = 20;
export const SPEED_PER_FOOD = 0.4;
export const SCORE_MODE_TICKS = 90 * 8; // 90 s at 8 ticks/s, counted in ticks
export const START_LENGTH = 3;
export const MIN_LENGTH = 3;

export type Settings = {
  mode: Mode;
  board: BoardSize;
  wrap: boolean;
  powerups: boolean;
  rounds: number;
  sound: boolean;
  avatarColors: boolean;
};

export const DEFAULT_SETTINGS: Settings = { mode: "last", board: "medium", wrap: false, powerups: true, rounds: 3, sound: true, avatarColors: false };

export function sanitizeSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const rounds = typeof r.rounds === "number" && Number.isFinite(r.rounds) ? Math.round(r.rounds) : d.rounds;
  return {
    mode: r.mode === "score" ? "score" : "last",
    board: r.board === "small" || r.board === "large" ? r.board : "medium",
    wrap: r.wrap === true,
    powerups: r.powerups !== false,
    rounds: Math.min(9, Math.max(1, rounds)),
    sound: r.sound !== false,
    avatarColors: r.avatarColors === true,
  };
}

export function opposite(d: Dir): Dir {
  return ((d + 2) % 4) as Dir;
}

/** mulberry32. State is stored in the game so replays with the same seed are identical. */
export function nextRandom(state: number): { value: number; state: number } {
  let a = (state + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: a };
}

export type Cell = { x: number; y: number };

export type Snake = {
  id: number;
  alive: boolean;
  /** cells[0] is the head. */
  cells: Cell[];
  /** Previous cells, for rendering interpolation. */
  prev: Cell[];
  dir: Dir;
  queue: Dir[];
  score: number;
  food: number;
  grow: number;
  shield: boolean;
  ghost: number;
  double: number;
  diedAt: number | null;
  deathCause: DeathCause | null;
};

export type DeathCause = "wall" | "self" | "snake" | "headon" | "swap";

export type PowerUp = { kind: PowerKind; x: number; y: number; ttl: number };

export type GameEvent =
  | { type: "eat"; player: number }
  | { type: "power"; player: number; kind: PowerKind }
  | { type: "shield"; player: number }
  | { type: "die"; player: number; cause: DeathCause }
  | { type: "end"; winner: number | null };

export type Game = {
  w: number;
  h: number;
  settings: Settings;
  tick: number;
  rng: number;
  snakes: Snake[];
  food: Cell[];
  powerups: PowerUp[];
  eaten: number;
  boost: number;
  slow: number;
  over: boolean;
  winner: number | null;
  /** Set when the round ended in a draw. */
  draw: boolean;
};

export function ticksPerSecond(g: Pick<Game, "eaten" | "boost" | "slow">): number {
  let tps = Math.min(MAX_TPS, BASE_TPS + SPEED_PER_FOOD * g.eaten);
  if (g.boost > 0) tps *= 1.5;
  if (g.slow > 0) tps *= 0.6;
  return Math.min(MAX_TPS * 1.5, Math.max(3, tps));
}

const STARTS: { x: number; y: number; dir: Dir }[] = [
  { x: 0.25, y: 0.25, dir: 1 },
  { x: 0.75, y: 0.75, dir: 3 },
  { x: 0.75, y: 0.25, dir: 3 },
  { x: 0.25, y: 0.75, dir: 1 },
];

function rand(g: { rng: number }): number {
  const r = nextRandom(g.rng);
  g.rng = r.state;
  return r.value;
}

function key(x: number, y: number, w: number): number {
  return y * w + x;
}

/** Cells that are occupied for spawning: all snake cells, food and power-ups. */
export function occupiedForSpawn(g: Game): Set<number> {
  const s = new Set<number>();
  for (const sn of g.snakes) if (sn.alive) for (const c of sn.cells) s.add(key(c.x, c.y, g.w));
  for (const f of g.food) s.add(key(f.x, f.y, g.w));
  for (const p of g.powerups) s.add(key(p.x, p.y, g.w));
  return s;
}

/** Picks a free cell uniformly among free cells, or null if the board is full. */
export function freeCell(g: Game): Cell | null {
  const occ = occupiedForSpawn(g);
  const free: number[] = [];
  for (let i = 0; i < g.w * g.h; i++) if (!occ.has(i)) free.push(i);
  if (!free.length) return null;
  const pick = free[Math.min(free.length - 1, Math.floor(rand(g) * free.length))];
  return { x: pick % g.w, y: Math.floor(pick / g.w) };
}

export function createGame(settings: Settings, players: number, seed: number): Game {
  const b = BOARDS[settings.board];
  const g: Game = {
    w: b.w,
    h: b.h,
    settings,
    tick: 0,
    rng: seed >>> 0,
    snakes: [],
    food: [],
    powerups: [],
    eaten: 0,
    boost: 0,
    slow: 0,
    over: false,
    winner: null,
    draw: false,
  };
  const n = Math.min(4, Math.max(1, players));
  for (let i = 0; i < n; i++) {
    const s = STARTS[i];
    const hx = Math.floor(b.w * s.x);
    const hy = Math.floor(b.h * s.y);
    const cells: Cell[] = [];
    for (let k = 0; k < START_LENGTH; k++) cells.push({ x: hx - DX[s.dir] * k, y: hy - DY[s.dir] * k });
    g.snakes.push({ id: i, alive: true, cells, prev: cells.map((c) => ({ ...c })), dir: s.dir, queue: [], score: 0, food: 0, grow: 0, shield: false, ghost: 0, double: 0, diedAt: null, deathCause: null });
  }
  for (let i = 0; i < (n > 2 ? FOOD_COUNT : 1); i++) {
    const c = freeCell(g);
    if (c) g.food.push(c);
  }
  return g;
}

/** Queues a turn for a player if it is legal relative to the direction the snake will be moving. */
export function queueTurn(g: Game, player: number, dir: Dir): boolean {
  const s = g.snakes[player];
  if (!s || !s.alive || g.over) return false;
  if (s.queue.length >= 2) return false;
  const base = s.queue.length ? s.queue[s.queue.length - 1] : s.dir;
  if (dir === base || dir === opposite(base)) return false;
  s.queue.push(dir);
  return true;
}

function same(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

/**
 * Timers set in this tick. They are not decremented at the end of the same tick, so the counter is
 * still the full duration afterwards and the effect lasts exactly POWER_TICKS following ticks.
 */
type Fresh = { boost: boolean; slow: boolean; ghost: Set<number>; double: Set<number> };

function applyPower(g: Game, s: Snake, kind: PowerKind, events: GameEvent[], fresh: Fresh) {
  s.score += 2;
  switch (kind) {
    case "boost":
      g.boost = POWER_TICKS.boost;
      g.slow = 0;
      fresh.boost = true;
      break;
    case "slow":
      g.slow = POWER_TICKS.slow;
      g.boost = 0;
      fresh.slow = true;
      break;
    case "shield":
      s.shield = true;
      break;
    case "shrink": {
      const target = Math.max(MIN_LENGTH, s.cells.length - 3);
      s.cells = s.cells.slice(0, target);
      s.grow = 0;
      break;
    }
    case "ghost":
      s.ghost = POWER_TICKS.ghost;
      fresh.ghost.add(s.id);
      break;
    case "double":
      s.double = POWER_TICKS.double;
      fresh.double.add(s.id);
      break;
  }
  events.push({ type: "power", player: s.id, kind });
}

/** One fixed simulation tick. Returns the events of this tick. */
export function stepTick(g: Game): GameEvent[] {
  const events: GameEvent[] = [];
  const fresh: Fresh = { boost: false, slow: false, ghost: new Set(), double: new Set() };
  if (g.over) return events;
  g.tick++;
  const alive = g.snakes.filter((s) => s.alive);
  for (const s of g.snakes) s.prev = s.cells.map((c) => ({ ...c }));

  // 1. apply at most one queued turn per snake
  for (const s of alive) {
    const t = s.queue.shift();
    if (t !== undefined && t !== s.dir && t !== opposite(s.dir)) s.dir = t;
  }

  // 2. target cells
  const targets = new Map<number, Cell | null>();
  const deaths = new Map<number, DeathCause>();
  for (const s of alive) {
    const h = s.cells[0];
    let nx = h.x + DX[s.dir];
    let ny = h.y + DY[s.dir];
    if (g.settings.wrap) {
      nx = (nx + g.w) % g.w;
      ny = (ny + g.h) % g.h;
    } else if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h) {
      deaths.set(s.id, "wall");
      targets.set(s.id, null);
      continue;
    }
    targets.set(s.id, { x: nx, y: ny });
  }

  // 3. who eats this tick
  const eats = new Map<number, number>(); // snake id -> food index
  const takes = new Map<number, number>(); // snake id -> powerup index
  for (const s of alive) {
    const t = targets.get(s.id);
    if (!t || deaths.has(s.id)) continue;
    const fi = g.food.findIndex((f) => same(f, t));
    if (fi >= 0) eats.set(s.id, fi);
    const pi = g.powerups.findIndex((p) => p.x === t.x && p.y === t.y);
    if (pi >= 0) takes.set(s.id, pi);
  }
  const grows = (s: Snake) => (eats.has(s.id) ? 1 : 0) + s.grow > 0;

  // 4. head-on and swap
  const headon = new Set<number>();
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i];
      const b = alive[j];
      const ta = targets.get(a.id);
      const tb = targets.get(b.id);
      if (!ta || !tb) continue;
      if (same(ta, tb)) {
        headon.add(a.id);
        headon.add(b.id);
      } else if (same(ta, b.cells[0]) && same(tb, a.cells[0])) {
        if (!deaths.has(a.id)) deaths.set(a.id, "swap");
        if (!deaths.has(b.id)) deaths.set(b.id, "swap");
      }
    }
  }
  for (const id of headon) deaths.set(id, "headon");

  // 5. body collisions, using the cells that remain occupied after the move
  for (const s of alive) {
    if (deaths.has(s.id)) continue;
    const t = targets.get(s.id)!;
    for (const o of alive) {
      const ghostPass = s.ghost > 0 && o.id !== s.id;
      if (ghostPass) continue;
      const keep = o.cells.length - (grows(o) ? 0 : 1);
      // a snake that dies this tick stays where it is: all its cells remain occupied
      const stays = deaths.has(o.id);
      const limit = stays ? o.cells.length : keep;
      for (let k = 0; k < limit; k++) {
        const c = o.cells[k];
        if (c.x === t.x && c.y === t.y) {
          // moving into another snake's head cell is covered by head-on/swap only if that snake moves there;
          // otherwise the head cell stays occupied by the neck (length >= 2) -> body hit
          deaths.set(s.id, o.id === s.id ? "self" : "snake");
          break;
        }
      }
      if (deaths.has(s.id)) break;
    }
  }

  // 6. shields
  const shielded = new Set<number>();
  for (const s of alive) {
    if (deaths.has(s.id) && s.shield) {
      deaths.delete(s.id);
      s.shield = false;
      shielded.add(s.id);
      events.push({ type: "shield", player: s.id });
    }
  }

  // 7. apply
  for (const s of alive) {
    if (deaths.has(s.id)) {
      s.alive = false;
      s.diedAt = g.tick;
      s.deathCause = deaths.get(s.id)!;
      s.queue = [];
      events.push({ type: "die", player: s.id, cause: s.deathCause });
      continue;
    }
    if (shielded.has(s.id)) continue; // stays in place
    const t = targets.get(s.id)!;
    s.cells = [t, ...s.cells];
    if (eats.has(s.id)) {
      const pts = s.double > 0 ? 2 : 1;
      s.score += pts;
      s.food++;
      g.eaten++;
      events.push({ type: "eat", player: s.id });
    } else if (s.grow > 0) {
      s.grow--;
    } else {
      s.cells.pop();
    }
  }
  // remove eaten food and respawn
  const eatenIdx = new Set<number>();
  for (const s of alive) if (eats.has(s.id) && s.alive && !shielded.has(s.id)) eatenIdx.add(eats.get(s.id)!);
  // food eaten by a snake that died is not consumed; food under a shielded snake stays
  if (eatenIdx.size) {
    g.food = g.food.filter((_, i) => !eatenIdx.has(i));
    for (let k = 0; k < eatenIdx.size; k++) {
      const c = freeCell(g);
      if (c) g.food.push(c);
    }
  }
  const takenIdx = new Set<number>();
  for (const s of alive) {
    const pi = takes.get(s.id);
    if (pi === undefined || !s.alive || shielded.has(s.id) || takenIdx.has(pi)) continue;
    takenIdx.add(pi);
    applyPower(g, s, g.powerups[pi].kind, events, fresh);
  }
  if (takenIdx.size) g.powerups = g.powerups.filter((_, i) => !takenIdx.has(i));

  // 8. timers: decrement, except counters that were (re)set by a pickup in this tick
  for (const s of g.snakes) {
    if (s.ghost > 0 && !fresh.ghost.has(s.id)) s.ghost--;
    if (s.double > 0 && !fresh.double.has(s.id)) s.double--;
  }
  if (g.boost > 0 && !fresh.boost) g.boost--;
  if (g.slow > 0 && !fresh.slow) g.slow--;
  for (const p of g.powerups) p.ttl--;
  g.powerups = g.powerups.filter((p) => p.ttl > 0);

  // 9. power-up spawn
  if (g.settings.powerups && (g.tick === POWER_FIRST || (g.tick > POWER_FIRST && (g.tick - POWER_FIRST) % POWER_SPAWN_EVERY === 0)) && g.powerups.length < MAX_POWERUPS) {
    const c = freeCell(g);
    if (c) {
      const kind = POWER_KINDS[Math.min(POWER_KINDS.length - 1, Math.floor(rand(g) * POWER_KINDS.length))];
      g.powerups.push({ kind, x: c.x, y: c.y, ttl: POWER_LIFETIME });
    }
  }

  // 10. end conditions
  const still = g.snakes.filter((s) => s.alive);
  const n = g.snakes.length;
  let end = false;
  if (n === 1) end = still.length === 0;
  else if (g.settings.mode === "last") end = still.length <= 1;
  if (g.settings.mode === "score" && g.tick >= SCORE_MODE_TICKS) end = true;
  if (n > 1 && g.settings.mode === "last" && still.length === 0) end = true;
  if (end) {
    g.over = true;
    const res = roundResult(g);
    g.winner = res.winners.length === 1 ? res.winners[0] : null;
    g.draw = res.winners.length !== 1;
    events.push({ type: "end", winner: g.winner });
  }
  return events;
}

export type RoundResult = { winners: number[]; ranking: { player: number; rank: number; score: number }[] };

/**
 * Round result. Last-standing: survivors first, then later death first. Score mode: highest score,
 * ties broken by being alive, then by later death. Equal players share a rank.
 */
export function roundResult(g: Game): RoundResult {
  const metric = (s: Snake): number[] => {
    const death = s.alive ? Number.MAX_SAFE_INTEGER : (s.diedAt ?? 0);
    if (g.settings.mode === "score") return [s.score, s.alive ? 1 : 0, death];
    return [death, s.score];
  };
  const cmp = (a: Snake, b: Snake) => {
    const ma = metric(a);
    const mb = metric(b);
    for (let i = 0; i < ma.length; i++) if (ma[i] !== mb[i]) return mb[i] - ma[i];
    return 0;
  };
  const sorted = g.snakes.slice().sort((a, b) => cmp(a, b) || a.id - b.id);
  const ranking = sorted.map((s, i) => ({ player: s.id, rank: i > 0 && cmp(sorted[i - 1], s) === 0 ? 0 : i + 1, score: s.score }));
  ranking.forEach((r, i) => {
    if (r.rank === 0) r.rank = ranking[i - 1].rank;
  });
  const winners = ranking.filter((r) => r.rank === 1).map((r) => r.player);
  return { winners, ranking };
}

/** Points awarded for the round scoreboard: 3 for a sole win, 1 for a shared first place, plus food score. */
export function roundPoints(g: Game): number[] {
  const res = roundResult(g);
  return g.snakes.map((s) => s.score + (res.winners.includes(s.id) ? (res.winners.length === 1 ? 3 : 1) : 0));
}

/** Turns variable frame times into whole fixed steps (as in consolecheat-ex24). */
export class FixedStepper {
  acc = 0;
  step: number;
  maxFrame: number;
  constructor(stepSeconds: number, maxFrame = 0.25) {
    this.step = stepSeconds;
    this.maxFrame = maxFrame;
  }
  advance(dt: number): number {
    const frame = Number.isFinite(dt) && dt > 0 ? Math.min(dt, this.maxFrame) : 0;
    this.acc += frame;
    let steps = 0;
    while (this.acc >= this.step - 1e-9) {
      this.acc -= this.step;
      steps++;
    }
    if (this.acc < 0) this.acc = 0;
    return steps;
  }
  get alpha(): number {
    return Math.min(1, this.acc / this.step);
  }
  reset() {
    this.acc = 0;
  }
}

/** Deterministic text summary of a game state, for tests. */
export function snapshot(g: Game): string {
  return JSON.stringify({ t: g.tick, s: g.snakes.map((s) => [s.alive, s.dir, s.score, s.cells]), f: g.food, p: g.powerups, e: g.eaten, o: g.over });
}
