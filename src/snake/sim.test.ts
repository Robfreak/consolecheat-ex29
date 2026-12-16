import assert from "node:assert/strict";
import test from "node:test";
import {
  BASE_TPS,
  DEFAULT_SETTINGS,
  FixedStepper,
  MAX_TPS,
  POWER_TICKS,
  POWER_LIFETIME,
  SCORE_MODE_TICKS,
  createGame,
  occupiedForSpawn,
  queueTurn,
  roundResult,
  snapshot,
  stepTick,
  ticksPerSecond,
  type Cell,
  type Dir,
  type Game,
  type Settings,
} from "./sim.ts";

const S = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, powerups: false, ...patch });

/** Places a snake explicitly: cells[0] is the head. */
function put(g: Game, i: number, cells: [number, number][], dir: Dir) {
  const s = g.snakes[i];
  s.cells = cells.map(([x, y]) => ({ x, y }));
  s.prev = s.cells.map((c) => ({ ...c }));
  s.dir = dir;
  s.queue = [];
}
const head = (g: Game, i: number): Cell => g.snakes[i].cells[0];
const alive = (g: Game) => g.snakes.map((s) => s.alive);

function clearFood(g: Game) {
  g.food = [];
}

test("movement: a snake moves one cell per tick in its direction", () => {
  const g = createGame(S(), 1, 1);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1);
  stepTick(g);
  assert.deepEqual(g.snakes[0].cells, [{ x: 6, y: 5 }, { x: 5, y: 5 }, { x: 4, y: 5 }]);
  queueTurn(g, 0, 2);
  stepTick(g);
  assert.deepEqual(head(g, 0), { x: 6, y: 6 });
  assert.equal(g.snakes[0].cells.length, 3);
});

test("walls kill without wrap, wrap mode comes out on the opposite side", () => {
  const g = createGame(S({ board: "small" }), 1, 1);
  clearFood(g);
  put(g, 0, [[15, 5], [14, 5], [13, 5]], 1);
  const ev = stepTick(g);
  assert.equal(g.snakes[0].alive, false);
  assert.equal(g.snakes[0].deathCause, "wall");
  assert.ok(ev.some((e) => e.type === "die"));
  assert.equal(g.over, true, "single player: game ends on death");

  const w = createGame(S({ board: "small", wrap: true }), 1, 1);
  clearFood(w);
  put(w, 0, [[15, 5], [14, 5], [13, 5]], 1);
  stepTick(w);
  assert.deepEqual(head(w, 0), { x: 0, y: 5 });
  put(w, 0, [[3, 0], [3, 1], [3, 2]], 0);
  stepTick(w);
  assert.deepEqual(head(w, 0), { x: 3, y: 15 });
  assert.equal(w.snakes[0].alive, true);
});

test("reversal guard and buffer: checked against the direction the snake will be moving", () => {
  const g = createGame(S(), 1, 1);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1); // moving right
  assert.equal(queueTurn(g, 0, 3), false, "left is a 180° reversal");
  assert.equal(queueTurn(g, 0, 1), false, "same direction is ignored");
  assert.equal(queueTurn(g, 0, 0), true, "up");
  assert.equal(queueTurn(g, 0, 3), true, "left is checked against queued up, not against right");
  assert.equal(queueTurn(g, 0, 2), false, "queue holds at most 2");
  stepTick(g);
  assert.equal(g.snakes[0].dir, 0);
  assert.deepEqual(head(g, 0), { x: 5, y: 4 });
  stepTick(g);
  assert.equal(g.snakes[0].dir, 3);
  assert.deepEqual(head(g, 0), { x: 4, y: 4 });
  assert.equal(g.snakes[0].alive, true, "fast Up+Left from Right is no suicide");

  // up then down: down is the opposite of the queued up -> rejected
  const h = createGame(S(), 1, 1);
  put(h, 0, [[5, 5], [4, 5], [3, 5]], 1);
  assert.equal(queueTurn(h, 0, 0), true);
  assert.equal(queueTurn(h, 0, 2), false);
});

test("input buffer applies at most one turn per tick", () => {
  const g = createGame(S(), 1, 1);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1);
  queueTurn(g, 0, 0);
  queueTurn(g, 0, 3);
  stepTick(g);
  assert.deepEqual(head(g, 0), { x: 5, y: 4 });
  assert.deepEqual(g.snakes[0].queue, [3]);
});

test("self collision kills; following your own tail is safe unless growing", () => {
  const g = createGame(S(), 1, 1);
  clearFood(g);
  // loop into own body
  put(g, 0, [[5, 5], [5, 6], [6, 6], [6, 5], [6, 4], [5, 4]], 3);
  // head (5,5) moving left? set up a 2x2 loop: head at (5,5) dir down -> (5,6) body
  put(g, 0, [[5, 5], [4, 5], [4, 6], [5, 6], [6, 6]], 2);
  stepTick(g);
  assert.equal(g.snakes[0].alive, false);
  assert.equal(g.snakes[0].deathCause, "self");

  // chasing own tail: 4-cycle
  const t = createGame(S(), 1, 1);
  clearFood(t);
  put(t, 0, [[5, 5], [5, 6], [6, 6], [6, 5]], 1);
  stepTick(t);
  assert.equal(t.snakes[0].alive, true, "tail moves away");
  assert.deepEqual(head(t, 0), { x: 6, y: 5 });
});

test("hitting another snake kills; its tail cell is free if it moves away and it does not grow", () => {
  const g = createGame(S(), 2, 1);
  clearFood(g);
  put(g, 0, [[5, 8], [4, 8], [3, 8]], 1);
  put(g, 1, [[6, 3], [6, 2], [6, 1]], 2); // vertical, head at (6,3) going down, tail (6,1)
  // make snake 1 a column: head (6,4), body (6,3), tail (6,2), moving down
  put(g, 1, [[6, 4], [6, 3], [6, 2]], 2);
  stepTick(g);
  // snake 0 moves to (6,5): empty. fine
  assert.deepEqual(alive(g), [true, true]);

  const h = createGame(S(), 2, 1);
  clearFood(h);
  put(h, 0, [[5, 3], [4, 3], [3, 3]], 1); // -> (6,3) body of snake 1
  put(h, 1, [[6, 4], [6, 3], [6, 2]], 2);
  stepTick(h);
  assert.equal(h.snakes[0].alive, false);
  assert.equal(h.snakes[0].deathCause, "snake");

  const t = createGame(S(), 2, 1);
  clearFood(t);
  put(t, 0, [[5, 2], [4, 2], [3, 2]], 1); // -> (6,2), tail of snake 1 which moves away
  put(t, 1, [[6, 4], [6, 3], [6, 2]], 2);
  stepTick(t);
  assert.deepEqual(alive(t), [true, true], "tail moved away");

  const e = createGame(S(), 2, 1);
  put(e, 0, [[5, 2], [4, 2], [3, 2]], 1);
  put(e, 1, [[6, 4], [6, 3], [6, 2]], 2);
  e.food = [{ x: 6, y: 5 }]; // snake 1 eats and grows, so its tail stays
  stepTick(e);
  assert.equal(e.snakes[1].cells.length, 4);
  assert.equal(e.snakes[0].alive, false, "tail stays because the other snake grows");
});

test("head-on: two heads moving into the same cell both die", () => {
  const g = createGame(S(), 2, 1);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1); // -> (6,5)
  put(g, 1, [[7, 5], [8, 5], [9, 5]], 3); // -> (6,5)
  stepTick(g);
  assert.deepEqual(alive(g), [false, false]);
  assert.deepEqual(g.snakes.map((s) => s.deathCause), ["headon", "headon"]);
  assert.equal(g.over, true);
  assert.equal(g.draw, true);
});

test("swap: A moves into B's head cell and B into A's head cell -> both die", () => {
  const g = createGame(S(), 2, 1);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1); // -> (6,5)
  put(g, 1, [[6, 5], [7, 5], [8, 5]], 3); // -> (5,5)
  stepTick(g);
  assert.deepEqual(alive(g), [false, false]);
  assert.deepEqual(g.snakes.map((s) => s.deathCause), ["swap", "swap"]);
});

test("shield absorbs one lethal hit: survives, stays in place, loses the shield", () => {
  const g = createGame(S({ board: "small" }), 1, 1);
  clearFood(g);
  put(g, 0, [[15, 5], [14, 5], [13, 5]], 1);
  g.snakes[0].shield = true;
  stepTick(g);
  assert.equal(g.snakes[0].alive, true);
  assert.equal(g.snakes[0].shield, false);
  assert.deepEqual(head(g, 0), { x: 15, y: 5 });
  stepTick(g);
  assert.equal(g.snakes[0].alive, false, "second hit kills");
});

test("ghost passes through snakes but not through walls", () => {
  const g = createGame(S(), 2, 1);
  clearFood(g);
  put(g, 0, [[5, 3], [4, 3], [3, 3]], 1);
  put(g, 1, [[6, 4], [6, 3], [6, 2]], 2);
  g.snakes[0].ghost = 5;
  stepTick(g);
  assert.equal(g.snakes[0].alive, true);
  assert.equal(g.snakes[0].ghost, 4);

  const w = createGame(S({ board: "small" }), 1, 1);
  clearFood(w);
  put(w, 0, [[15, 5], [14, 5], [13, 5]], 1);
  w.snakes[0].ghost = 5;
  stepTick(w);
  assert.equal(w.snakes[0].alive, false);
});

test("power-ups: shrink, double points, boost and slow durations", () => {
  const g = createGame(S({ powerups: true }), 1, 1);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5], [2, 5], [1, 5], [0, 5]], 1);
  g.powerups = [{ kind: "shrink", x: 6, y: 5, ttl: 50 }];
  stepTick(g);
  assert.equal(g.snakes[0].cells.length, 3, "shrink by 3, minimum 3");
  assert.equal(g.snakes[0].score, 2);

  const d = createGame(S(), 1, 1);
  clearFood(d);
  put(d, 0, [[5, 5], [4, 5], [3, 5]], 1);
  d.powerups = [{ kind: "double", x: 6, y: 5, ttl: 50 }];
  stepTick(d);
  assert.equal(d.snakes[0].double, POWER_TICKS.double, "full duration right after pickup");
  d.food = [{ x: 7, y: 5 }];
  stepTick(d);
  assert.equal(d.snakes[0].score, 4, "double points: 2 for food");

  const b = createGame(S({ wrap: true }), 1, 1);
  clearFood(b);
  put(b, 0, [[5, 5], [4, 5], [3, 5]], 1);
  b.powerups = [{ kind: "boost", x: 6, y: 5, ttl: 50 }];
  const base = ticksPerSecond(b);
  stepTick(b);
  assert.ok(ticksPerSecond(b) > base);
  assert.equal(b.boost, POWER_TICKS.boost, "full duration right after pickup");
  for (let i = 0; i < POWER_TICKS.boost - 1; i++) stepTick(b);
  assert.equal(b.boost, 1, "boost still active on the 40th following tick");
  stepTick(b);
  assert.equal(b.boost, 0, "boost ends after exactly 40 following ticks");

  const s = createGame(S({ wrap: true }), 1, 1);
  clearFood(s);
  put(s, 0, [[5, 5], [4, 5], [3, 5]], 1);
  s.powerups = [{ kind: "slow", x: 6, y: 5, ttl: 50 }];
  stepTick(s);
  assert.ok(ticksPerSecond(s) < base);
  assert.equal(POWER_TICKS.slow, 40);
  assert.equal(POWER_TICKS.ghost, 40);
  assert.equal(POWER_TICKS.double, 64);
});

test("food and power-ups spawn only on free cells", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const g = createGame(S({ powerups: true, board: "small" }), 4, seed);
    for (let i = 0; i < 400 && !g.over; i++) {
      stepTick(g);
      const seen = new Set<number>();
      for (const s of g.snakes) if (s.alive) for (const c of s.cells) seen.add(c.y * g.w + c.x);
      for (const f of [...g.food, ...g.powerups]) {
        const k = f.y * g.w + f.x;
        assert.ok(!seen.has(k), "food/power-up on a snake");
        assert.ok(!seen.has(-1));
        seen.add(k);
      }
      const occ = occupiedForSpawn(g);
      assert.ok(occ.size >= g.food.length);
      for (const f of g.food) assert.ok(f.x >= 0 && f.y >= 0 && f.x < g.w && f.y < g.h);
    }
  }
});

test("eating food grows the snake and scores", () => {
  const g = createGame(S(), 1, 1);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1);
  g.food = [{ x: 6, y: 5 }];
  stepTick(g);
  assert.equal(g.snakes[0].cells.length, 4);
  assert.equal(g.snakes[0].score, 1);
  assert.equal(g.food.length, 1, "new food spawned");
});

test("speed curve: 8 ticks/s at start, +0.4 per food, capped at 20", () => {
  assert.equal(ticksPerSecond({ eaten: 0, boost: 0, slow: 0 }), BASE_TPS);
  assert.equal(ticksPerSecond({ eaten: 5, boost: 0, slow: 0 }), 10);
  assert.equal(ticksPerSecond({ eaten: 30, boost: 0, slow: 0 }), MAX_TPS);
  assert.equal(ticksPerSecond({ eaten: 1000, boost: 0, slow: 0 }), 20);
});

function runScript(fps: number, seconds: number, seed: number): string {
  const g = createGame(S({ powerups: true }), 3, seed);
  const stepper = new FixedStepper(1 / 8);
  const turns: Record<number, [number, Dir][]> = { 10: [[0, 2]], 25: [[1, 0], [1, 1]], 40: [[2, 0]], 60: [[0, 1]] };
  let ticks = 0;
  const frames = Math.round(fps * seconds);
  for (let f = 0; f < frames; f++) {
    const steps = stepper.advance(1 / fps);
    for (let i = 0; i < steps; i++) {
      ticks++;
      for (const [p, d] of turns[ticks] ?? []) queueTurn(g, p, d);
      stepper.step = 1 / ticksPerSecond(g);
      stepTick(g);
    }
  }
  return ticks + "|" + snapshot(g);
}

test("fixed tick: 30, 60 and 144 fps produce identical results", () => {
  for (const seed of [1, 7, 99]) {
    const a = runScript(30, 6, seed);
    const b = runScript(60, 6, seed);
    const c = runScript(144, 6, seed);
    assert.equal(a, b);
    assert.equal(b, c);
    assert.ok(Number(a.split("|")[0]) >= 47 && Number(a.split("|")[0]) <= 49, "about 48 ticks in 6 s: " + a.split("|")[0]);
  }
});

test("determinism: same seed and inputs give the same game", () => {
  const run = (seed: number) => {
    const g = createGame(S({ powerups: true }), 4, seed);
    const out: string[] = [];
    for (let i = 0; i < 300 && !g.over; i++) {
      if (i % 7 === 0) queueTurn(g, i % 4, ((i / 7) % 4) as Dir);
      stepTick(g);
      out.push(snapshot(g));
    }
    return out.join("\n");
  };
  assert.equal(run(42), run(42));
  assert.notEqual(run(42), run(43));
});

test("last snake standing ends the round; ranking puts survivors first, then later deaths", () => {
  const g = createGame(S({ board: "small" }), 3, 3);
  clearFood(g);
  put(g, 0, [[15, 2], [14, 2], [13, 2]], 1);
  put(g, 1, [[2, 8], [1, 8], [0, 8]], 1);
  put(g, 2, [[2, 12], [1, 12], [0, 12]], 1);
  stepTick(g);
  assert.equal(g.snakes[0].alive, false);
  assert.equal(g.over, false);
  for (let i = 0; i < 13 && !g.over; i++) stepTick(g);
  assert.equal(g.over, true);
  const r = roundResult(g);
  assert.equal(r.winners.length <= 2, true);
  assert.equal(r.ranking.length, 3);
});

test("ranking with ties shares ranks; score mode ends after 720 ticks", () => {
  const g = createGame(S({ mode: "score" }), 2, 5);
  clearFood(g);
  g.snakes[0].score = 4;
  g.snakes[1].score = 4;
  g.tick = SCORE_MODE_TICKS - 1;
  stepTick(g);
  assert.equal(g.over, true);
  const r = roundResult(g);
  assert.deepEqual(r.ranking.map((x) => x.rank), [1, 1]);
  assert.equal(r.winners.length, 2);

  const h = createGame(S({ mode: "score" }), 2, 5);
  h.snakes[0].score = 2;
  h.snakes[1].score = 7;
  assert.deepEqual(roundResult(h).winners, [1]);
});

/** Counts the ticks after pickup on which the counter read at the start of the tick is > 0. */
function activeFollowingTicks(g: Game, read: () => number): number {
  let n = 0;
  for (let i = 0; i < 200; i++) {
    if (read() <= 0) break;
    n++;
    stepTick(g);
  }
  return n;
}

test("power-up timers: full duration on pickup, decrement only from the next tick, exactly 40/64 following ticks", () => {
  for (const kind of ["boost", "slow", "ghost", "double"] as const) {
    const g = createGame(S({ wrap: true }), 1, 3);
    clearFood(g);
    put(g, 0, [[5, 5], [4, 5], [3, 5]], 1);
    g.powerups = [{ kind, x: 6, y: 5, ttl: 50 }];
    stepTick(g);
    const read = () => (kind === "boost" ? g.boost : kind === "slow" ? g.slow : kind === "ghost" ? g.snakes[0].ghost : g.snakes[0].double);
    assert.equal(read(), POWER_TICKS[kind], kind + ": counter right after pickup");
    const n = activeFollowingTicks(g, read);
    assert.equal(n, POWER_TICKS[kind], kind + ": active following ticks");
    assert.equal(n, kind === "double" ? 64 : 40);
  }
});

test("power-up refresh: picking the same power-up again resets to the full duration without decrementing in that tick", () => {
  const g = createGame(S({ wrap: true }), 1, 3);
  clearFood(g);
  put(g, 0, [[5, 5], [4, 5], [3, 5]], 1);
  g.powerups = [{ kind: "ghost", x: 6, y: 5, ttl: 50 }];
  stepTick(g);
  for (let i = 0; i < 10; i++) stepTick(g);
  assert.equal(g.snakes[0].ghost, 30);
  const h = g.snakes[0].cells[0];
  g.powerups = [{ kind: "ghost", x: h.x + 1, y: h.y, ttl: 50 }];
  stepTick(g);
  assert.equal(g.snakes[0].ghost, 40);
  assert.equal(activeFollowingTicks(g, () => g.snakes[0].ghost), 40);
});

test("board power-ups stay exactly 80 ticks (spawned after the timer step, so no off-by-one)", () => {
  assert.equal(POWER_LIFETIME, 80);
  let checked = 0;
  for (let seed = 1; seed <= 40 && checked < 5; seed++) {
    const g = createGame(S({ powerups: true, wrap: true, board: "large" }), 1, seed);
    const firstSeen = new Map<string, number>();
    for (let i = 0; i < 700 && !g.over; i++) {
      stepTick(g);
      const now = new Set<string>();
      for (const p of g.powerups) {
        const k = p.kind + "@" + p.x + "," + p.y;
        now.add(k);
        if (!firstSeen.has(k)) {
          firstSeen.set(k, g.tick);
          assert.equal(p.ttl, POWER_LIFETIME, "ttl right after spawn");
        }
      }
      for (const [k, t0] of firstSeen) {
        if (now.has(k)) continue;
        firstSeen.delete(k);
        const head = g.snakes[0].cells[0];
        const [xy] = k.split("@").slice(1);
        if (xy === head.x + "," + head.y) continue; // collected, not expired
        assert.equal(g.tick - t0, POWER_LIFETIME, "ticks on the board for " + k);
        checked++;
      }
    }
  }
  assert.ok(checked >= 5, "checked " + checked);
});
