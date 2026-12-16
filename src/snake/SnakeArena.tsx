import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  FixedStepper,
  POWER_KINDS,
  SCORE_MODE_TICKS,
  createGame,
  queueTurn,
  roundPoints,
  roundResult,
  snapshot,
  stepTick,
  ticksPerSecond,
  type Dir,
  type Game,
  type Settings,
} from "./sim.ts";
import { codeLabel, dirForCode, isFormControl, isValidCode, keyConflicts, pollPads, RESERVED_CODES, DEFAULT_KEYSETS, type Dir as IDir, type KeySet, type PadLike, type PadsMemory } from "./input.ts";
import { BOARD_DARK, BOARD_LIGHT, playerPalette, readAvatar, type RGB } from "./avatar.ts";
import { HS_NAME_MAX, cleanHsName, hsKey, insertHighscore, loadState, qualifies, saveState, type Highscore, type LoadStatus, type StorageLike, type StoreState } from "./storage.ts";
import { fill, type Copy } from "./messages.ts";
import { playCue, unlockAudio, type Cue } from "./sound.ts";

type Device = { kind: "keys" } | { kind: "touch" } | { kind: "pad"; key: string; index: number };
type Slot = { player: number; device: Device };

type Phase = "settings" | "join" | "countdown" | "playing" | "paused" | "roundover" | "matchover";

function localStore(): StorageLike | null {
  try {
    localStorage.getItem("consolecheat-theme");
    return localStorage;
  } catch {
    return null;
  }
}

function readPads(): (PadLike | null)[] {
  try {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
    return Array.from(navigator.getGamepads() ?? []) as unknown as (PadLike | null)[];
  } catch {
    return [];
  }
}

function freshSeed(): number {
  try {
    const v = new Uint32Array(1);
    crypto.getRandomValues(v);
    return v[0] >>> 0;
  } catch {
    return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  }
}

const POWER_COLORS: Record<string, string> = { boost: "#ff4d4d", slow: "#5cc8ff", shield: "#ffe066", shrink: "#c792ea", ghost: "#d0d0d0", double: "#ff9f43" };
const POWER_LETTER: Record<string, string> = { boost: "B", slow: "S", shield: "O", shrink: "K", ghost: "G", double: "2" };

export function SnakeArena({ text, theme, generation }: { text: Copy; theme: "light" | "dark"; generation: number }) {
  const store = useMemo(localStore, []);
  const initial = useMemo(() => loadState(store), [store]);
  const [data, setData] = useState<StoreState>(initial.state);
  const [status] = useState<LoadStatus>(initial.status);
  const [phase, setPhase] = useState<Phase>("settings");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [round, setRound] = useState(1);
  const [totals, setTotals] = useState<number[]>([]);
  const [wins, setWins] = useState<number[]>([]);
  const [count, setCount] = useState(3);
  const [pauseReason, setPauseReason] = useState<"user" | "hidden" | "disconnect">("user");
  const [pauseDevice, setPauseDevice] = useState("");
  const [connected, setConnected] = useState<{ index: number; key: string; id: string }[]>([]);
  const [capture, setCapture] = useState<{ player: number; dir: number } | null>(null);
  const [keyError, setKeyError] = useState("");
  const [announce, setAnnounce] = useState("");
  const [summary, setSummary] = useState("");
  const [, force] = useState(0);
  const [hsName, setHsName] = useState("");
  const [hsSaved, setHsSaved] = useState<{ rank: number | null } | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [avatarInfo, setAvatarInfo] = useState<{ ok: boolean; reason?: string; colors: RGB[] | null }>({ ok: false, colors: null });
  const [reduced, setReduced] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<Game | null>(null);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const slotsRef = useRef<Slot[]>(slots);
  slotsRef.current = slots;
  const dataRef = useRef(data);
  dataRef.current = data;
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const memoryRef = useRef<PadsMemory>({});
  const stepperRef = useRef(new FixedStepper(1 / 8));
  const countdownEnd = useRef(0);
  const pausedFrom = useRef<Phase>("playing");
  const roundRef = useRef(round);
  roundRef.current = round;
  const textRef = useRef(text);
  textRef.current = text;
  const totalsRef = useRef(totals);
  totalsRef.current = totals;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const colorsRef = useRef<string[]>([]);

  const settings = data.settings;
  const nameOf = useCallback((p: number) => fill(textRef.current.playerN, { n: p + 1 }), []);
  const cue = useCallback((c: Cue) => playCue(c, dataRef.current.settings.sound), []);

  const boardRgb = theme === "light" ? BOARD_LIGHT : BOARD_DARK;
  const colors = useMemo(() => playerPalette(settings.avatarColors && avatarInfo.ok ? avatarInfo.colors : null, boardRgb), [settings.avatarColors, avatarInfo, boardRgb]);
  colorsRef.current = colors;

  const refreshAvatar = useCallback(() => {
    const r = readAvatar(store);
    setAvatarInfo(r.ok ? { ok: true, colors: r.colors } : { ok: false, reason: r.reason, colors: null });
  }, [store]);

  useEffect(() => {
    refreshAvatar();
    if (typeof matchMedia === "function") {
      const mq = matchMedia("(prefers-reduced-motion: reduce)");
      setReduced(mq.matches);
      const on = () => setReduced(mq.matches);
      mq.addEventListener?.("change", on);
      return () => mq.removeEventListener?.("change", on);
    }
  }, [refreshAvatar]);

  // Datenschutz reset
  const firstGen = useRef(generation);
  useEffect(() => {
    if (generation === firstGen.current) return;
    firstGen.current = generation;
    setData(loadState(store).state);
    setPhase("settings");
    setSlots([]);
    gameRef.current = null;
  }, [generation, store]);

  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!loadedOnce.current) {
      loadedOnce.current = true;
      return;
    }
    saveState(store, data);
  }, [data, store]);

  const updateSettings = (patch: Partial<Settings>) => setData((d) => ({ ...d, settings: { ...d.settings, ...patch } }));

  // ---- rounds -------------------------------------------------------------
  const beginRound = useCallback(
    (r: number) => {
      const players = slotsRef.current.length;
      const g = createGame(dataRef.current.settings, players, freshSeed());
      gameRef.current = g;
      stepperRef.current = new FixedStepper(1 / ticksPerSecond(g));
      setRound(r);
      countdownEnd.current = performance.now() + 3000;
      setCount(3);
      setPhase("countdown");
      setConfirmQuit(false);
      setAnnounce(fill(textRef.current.announceStart, { i: r }));
    },
    [],
  );

  const startMatch = useCallback(() => {
    if (!slotsRef.current.length) return;
    unlockAudio();
    refreshAvatar();
    const n = slotsRef.current.length;
    setTotals(Array(n).fill(0));
    setWins(Array(n).fill(0));
    setHsSaved(null);
    setHsName("");
    beginRound(1);
  }, [beginRound, refreshAvatar]);

  const pause = useCallback(
    (reason: "user" | "hidden" | "disconnect", device = "") => {
      const p = phaseRef.current;
      if (p !== "playing" && p !== "countdown") return;
      pausedFrom.current = p;
      setPauseReason(reason);
      setPauseDevice(device);
      setPhase("paused");
      setAnnounce(textRef.current.announcePaused);
    },
    [],
  );

  const resume = useCallback(() => {
    if (phaseRef.current !== "paused") return;
    if (pausedFrom.current === "countdown") {
      countdownEnd.current = performance.now() + 3000;
      setCount(3);
      setPhase("countdown");
    } else {
      stepperRef.current.reset();
      setPhase("playing");
    }
    setAnnounce(textRef.current.announceResumed);
  }, []);

  const togglePause = useCallback(() => {
    if (phaseRef.current === "paused") resume();
    else pause("user");
  }, [pause, resume]);

  const joinWith = useCallback(
    (device: Device, preferred: number | null) => {
      const cur = slotsRef.current;
      if (phaseRef.current !== "join") return;
      if (device.kind === "pad" && cur.some((s) => s.device.kind === "pad" && s.device.key === device.key)) return;
      if (device.kind !== "pad" && cur.some((s) => s.device.kind !== "pad" && (preferred === null || s.player === preferred))) {
        if (preferred === null) return;
      }
      if (preferred !== null && cur.some((s) => s.player === preferred)) return;
      if (cur.length >= 4) return;
      let player = preferred;
      if (player === null) {
        for (let i = 0; i < 4; i++) if (!cur.some((s) => s.player === i)) { player = i; break; }
      }
      if (player === null) return;
      const next = [...cur, { player, device }].sort((a, b) => a.player - b.player);
      slotsRef.current = next;
      setSlots(next);
      cue("join");
    },
    [cue],
  );

  const finishRound = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    const pts = roundPoints(g);
    const res = roundResult(g);
    const nt = totalsRef.current.map((t, i) => t + (pts[i] ?? 0));
    setTotals(nt);
    totalsRef.current = nt;
    if (res.winners.length === 1) setWins((w) => w.map((x, i) => (i === res.winners[0] ? x + 1 : x)));
    const t = textRef.current;
    setAnnounce(res.winners.length === 1 ? fill(t.announceRoundWinner, { i: roundRef.current, name: nameOf(res.winners[0]) }) : fill(t.announceRoundDraw, { i: roundRef.current }));
    cue("win");
    setPhase("roundover");
  }, [cue, nameOf]);

  const endMatch = useCallback(() => {
    const t = textRef.current;
    const tot = totalsRef.current;
    const best = Math.max(...tot);
    const winners = tot.map((v, i) => (v === best ? i : -1)).filter((i) => i >= 0);
    setAnnounce(winners.length === 1 ? fill(t.announceMatchWinner, { name: nameOf(winners[0]) }) : t.announceMatchDraw);
    setPhase("matchover");
  }, [nameOf]);

  const handleEvents = useCallback(
    (events: ReturnType<typeof stepTick>) => {
      const t = textRef.current;
      const parts: string[] = [];
      for (const e of events) {
        if (e.type === "eat") cue("eat");
        else if (e.type === "power") {
          cue("power");
          parts.push(fill(t.announcePower, { name: nameOf(e.player), power: t.powers[e.kind] }));
        } else if (e.type === "die") {
          cue("die");
          parts.push(fill(t.announceOut, { name: nameOf(e.player), cause: t.causes[e.cause] }));
        }
      }
      if (parts.length) setAnnounce(parts.join(" "));
    },
    [cue, nameOf],
  );

  const steer = useCallback((player: number, dir: Dir) => {
    const g = gameRef.current;
    if (!g || phaseRef.current !== "playing") return;
    queueTurn(g, player, dir);
  }, []);

  // ---- keyboard -----------------------------------------------------------
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      unlockAudio();
      const target = event.target as HTMLElement | null;
      if (captureRef.current) {
        if (event.key === "Tab") {
          setCapture(null);
          return;
        }
        event.preventDefault();
        if (event.key === "Escape") {
          setCapture(null);
          return;
        }
        const code = event.code;
        if (!isValidCode(code) || RESERVED_CODES.includes(code)) {
          setKeyError(textRef.current.keyInvalid);
          return;
        }
        const d = dataRef.current;
        const { player, dir } = captureRef.current;
        const next = d.keys.map((k) => k.slice() as KeySet);
        next[player][dir] = code;
        if (keyConflicts(next).length) {
          setKeyError(textRef.current.keyConflict);
          return;
        }
        setData({ ...d, keys: next });
        setKeyError("");
        setCapture(null);
        return;
      }
      if (isFormControl(target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const ph = phaseRef.current;
      if (event.code === "Escape") {
        if (ph === "playing" || ph === "countdown" || ph === "paused") {
          event.preventDefault();
          togglePause();
        }
        return;
      }
      if (event.repeat) return;
      const d = dataRef.current;
      const found = dirForCode(d.keys, 4, event.code);
      if (ph === "join") {
        if (found) {
          event.preventDefault();
          joinWith({ kind: "keys" }, found.player);
        } else if ((event.code === "Enter" || event.code === "Space") && (target?.tagName ?? "").toUpperCase() !== "BUTTON" && slotsRef.current.length) {
          event.preventDefault();
          startMatch();
        }
        return;
      }
      if (found && ph === "playing") {
        const slot = slotsRef.current.find((s) => s.player === found.player);
        if (slot && slot.device.kind !== "pad") {
          event.preventDefault();
          steer(found.player, found.dir as Dir);
        } else if (!slot && false) {
          // not joined
        }
        return;
      }
      if ((ph === "roundover" || ph === "matchover") && (event.code === "Enter" || event.code === "Space") && (target?.tagName ?? "").toUpperCase() !== "BUTTON") {
        event.preventDefault();
        if (ph === "roundover") advanceRef.current();
      }
    };
    const unlock = () => unlockAudio();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", unlock);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", unlock);
    };
  }, [joinWith, startMatch, steer, togglePause]);

  const advanceRef = useRef<() => void>(() => undefined);

  // ---- visibility ---------------------------------------------------------
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) pause("hidden");
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [pause]);

  // ---- main loop: pads, ticks, rendering ----------------------------------
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastSig = "";
    let lastCount = 3;
    const loop = () => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      const polled = pollPads(readPads(), memoryRef.current);
      memoryRef.current = polled.memory;
      const sig = polled.connected.map((c) => c.key).join("|");
      if (sig !== lastSig) {
        // disconnect mid-game of an assigned pad
        const before = lastSig ? lastSig.split("|") : [];
        lastSig = sig;
        setConnected(polled.connected);
        const gone = before.filter((k) => k && !polled.connected.some((c) => c.key === k));
        for (const k of gone) {
          const slot = slotsRef.current.find((s) => s.device.kind === "pad" && s.device.key === k);
          if (slot && ["playing", "countdown"].includes(phaseRef.current)) {
            pause("disconnect", fill(textRef.current.devicePad, { n: slot.player + 1 }));
          }
        }
      }
      const active = document.activeElement as HTMLElement | null;
      const inControl = isFormControl(active);
      for (const ev of polled.events) {
        if (inControl || captureRef.current) continue;
        const ph = phaseRef.current;
        if (ev.kind === "pause") {
          if (ph === "playing" || ph === "countdown" || ph === "paused") togglePause();
          continue;
        }
        const slot = slotsRef.current.find((s) => s.device.kind === "pad" && s.device.key === ev.key);
        if (ph === "join") {
          if (ev.kind === "join" && !slot) joinWith({ kind: "pad", key: ev.key, index: ev.index }, null);
          else if (ev.kind === "join" && slot) {
            // already joined
          }
          continue;
        }
        if (ev.kind === "dir" && slot && ph === "playing") steer(slot.player, ev.dir as Dir);
        if (ev.kind === "join" && (ph === "roundover" || ph === "matchover") && slot && ev.kind === "join") {
          // ignore
        }
      }

      const ph = phaseRef.current;
      if (ph === "countdown") {
        const left = countdownEnd.current - now;
        const c = Math.max(1, Math.ceil(left / 1000));
        if (left <= 0) {
          stepperRef.current.reset();
          setPhase("playing");
          cue("start");
        } else if (c !== lastCount) {
          lastCount = c;
          setCount(c);
          cue("count");
        }
      } else {
        lastCount = 3;
      }
      const g = gameRef.current;
      if (g && phaseRef.current === "playing") {
        stepperRef.current.step = 1 / ticksPerSecond(g);
        const steps = stepperRef.current.advance(dt);
        for (let i = 0; i < steps && !g.over; i++) {
          const ev = stepTick(g);
          handleEvents(ev);
        }
        if (g.over) finishRound();
        force((x) => (x + 1) % 1000);
      } else if (ph !== "playing") {
        stepperRef.current.reset();
      }
      draw();
      raf = requestAnimationFrame(loop);
    };

    const draw = () => {
      const canvas = canvasRef.current;
      const g = gameRef.current;
      if (!canvas || !g) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const cell = Math.floor(canvas.width / g.w);
      const light = themeRef.current === "light";
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = light ? "#e8ece4" : "#0b1018";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = light ? "rgba(0,0,0,0.05)" : "rgba(255,255,255,0.04)";
      for (let y = 0; y < g.h; y++) for (let x = (y % 2); x < g.w; x += 2) ctx.fillRect(x * cell, y * cell, cell, cell);
      // food
      for (const f of g.food) {
        ctx.fillStyle = "#ff4d6d";
        const p = Math.max(2, Math.floor(cell / 5));
        ctx.fillRect(f.x * cell + p, f.y * cell + p, cell - 2 * p, cell - 2 * p);
      }
      ctx.font = "bold " + Math.floor(cell * 0.7) + "px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const p of g.powerups) {
        ctx.fillStyle = POWER_COLORS[p.kind];
        ctx.fillRect(p.x * cell + 1, p.y * cell + 1, cell - 2, cell - 2);
        ctx.fillStyle = "#111";
        ctx.fillText(POWER_LETTER[p.kind], p.x * cell + cell / 2, p.y * cell + cell / 2 + 1);
      }
      const alpha = phaseRef.current === "playing" ? stepperRef.current.alpha : 1;
      g.snakes.forEach((s, i) => {
        if (!s.alive) return;
        const col = colorsRef.current[slotsRef.current[i]?.player ?? i] ?? "#3ddc84";
        ctx.fillStyle = col;
        ctx.globalAlpha = s.ghost > 0 ? 0.55 : 1;
        s.cells.forEach((c, k) => {
          const p = s.prev[Math.min(k, s.prev.length - 1)] ?? c;
          let dx = c.x - p.x;
          let dy = c.y - p.y;
          // wrapped step: don't interpolate across the board
          if (Math.abs(dx) > 1) dx = 0;
          if (Math.abs(dy) > 1) dy = 0;
          const x = (p.x + dx * alpha) * cell;
          const y = (p.y + dy * alpha) * cell;
          const inset = k === 0 ? 0 : 1;
          ctx.fillRect(Math.round(x) + inset, Math.round(y) + inset, cell - 2 * inset, cell - 2 * inset);
          if (k === 0) {
            ctx.fillStyle = "#111";
            const e = Math.max(2, Math.floor(cell / 5));
            ctx.fillRect(Math.round(x) + e, Math.round(y) + e, e, e);
            ctx.fillRect(Math.round(x) + cell - 2 * e, Math.round(y) + e, e, e);
            ctx.fillStyle = col;
            if (s.shield) {
              ctx.strokeStyle = "#ffe066";
              ctx.lineWidth = 2;
              ctx.strokeRect(Math.round(x) + 1, Math.round(y) + 1, cell - 2, cell - 2);
            }
          }
        });
        ctx.globalAlpha = 1;
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cue, finishRound, handleEvents, joinWith, pause, steer, togglePause]);

  // debug hook for tests: expose state summary on canvas dataset
  useEffect(() => {
    const c = canvasRef.current;
    const g = gameRef.current;
    if (c && g) c.dataset.state = snapshot(g);
  });

  const advance = () => {
    if (roundRef.current >= dataRef.current.settings.rounds) endMatch();
    else beginRound(roundRef.current + 1);
  };
  advanceRef.current = advance;

  // ---- touch --------------------------------------------------------------
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent) => {
    touchStart.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const s = touchStart.current;
    touchStart.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) < 20 && Math.abs(dy) < 20) return;
    const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
    const slot = slotsRef.current[0];
    if (slot) steer(slot.player, dir);
  };

  // ---- highscores ---------------------------------------------------------
  const matchTotals = totals;
  const bestIdx = matchTotals.length ? matchTotals.indexOf(Math.max(...matchTotals)) : 0;
  const hsListKey = hsKey(settings.mode, settings.board);
  const hsList = data.highscores[hsListKey] ?? [];
  const bestScore = matchTotals[bestIdx] ?? 0;
  const canSaveHs = phase === "matchover" && !hsSaved && qualifies(hsList, bestScore);

  function saveHs() {
    const entry: Highscore = { name: cleanHsName(hsName) || nameOf(slotsRef.current[bestIdx]?.player ?? 0), score: bestScore, players: slotsRef.current.length };
    const r = insertHighscore(hsList, entry);
    setData((d) => ({ ...d, highscores: { ...d.highscores, [hsListKey]: r.list } }));
    setHsSaved({ rank: r.rank });
  }

  // text summary
  useEffect(() => {
    const g = gameRef.current;
    if (!g) {
      setSummary("");
      return;
    }
    setSummary(
      g.snakes
        .map((s, i) => {
          const p = slots[i]?.player ?? i;
          return nameOf(p) + ": " + s.score + " " + text.score + ", " + (s.alive ? text.alive : text.out);
        })
        .join("; "),
    );
  }, [phase, round, slots, text, nameOf, totals]);

  const section = "panel rounded-xl px-4 py-4 sm:px-5";
  const h2 = "font-display text-xl font-semibold tracking-tight";
  const g = gameRef.current;
  const inGame = ["countdown", "playing", "paused", "roundover"].includes(phase);
  const deviceText = (d: Device) => (d.kind === "keys" ? text.deviceKeys : d.kind === "touch" ? text.deviceTouch : fill(text.devicePad, { n: d.index + 1 }));
  const boardName = (b: Settings["board"]) => (b === "small" ? text.boardSmall : b === "large" ? text.boardLarge : text.boardMedium);
  const modeName = (m: Settings["mode"]) => (m === "score" ? text.modeScore : text.modeLast);

  const hud = g ? (
    <div className="mt-3" data-testid="hud">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {g.snakes.map((s, i) => {
          const p = slots[i]?.player ?? i;
          return (
            <li key={i} className="rounded-lg border border-line px-3 py-2" style={{ borderTopColor: colors[p], borderTopWidth: 6 }} data-testid={"hud-" + p} data-alive={s.alive ? "1" : "0"}>
              <p className="font-semibold">{nameOf(p)}</p>
              <p className="text-sm text-muted">
                {text.score}: <span data-testid={"score-" + p}>{s.score}</span> · {text.length}: {s.cells.length} · {s.alive ? text.alive : text.out}
              </p>
              <p className="text-sm">
                {[
                  s.shield ? text.shieldOn : "",
                  s.ghost > 0 ? fill(text.ghostLeft, { n: s.ghost }) : "",
                  s.double > 0 ? fill(text.doubleLeft, { n: s.double }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p className="text-sm text-muted">
                {text.roundPoints}: {totals[i] ?? 0}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-muted" data-testid="speed">
        {fill(text.speed, { n: ticksPerSecond(g).toFixed(1) })}
        {g.boost > 0 ? " · " + fill(text.boostLeft, { n: g.boost }) : ""}
        {g.slow > 0 ? " · " + fill(text.slowLeft, { n: g.slow }) : ""}
        {settings.mode === "score" ? " · " + fill(text.timeLeft, { n: Math.max(0, SCORE_MODE_TICKS - g.tick) }) : ""}
      </p>
    </div>
  ) : null;

  const scoreTable = (final: boolean) => {
    const rows = slots.map((s, i) => ({ player: s.player, total: totals[i] ?? 0, wins: wins[i] ?? 0, round: g ? roundPoints(g)[i] : 0 }));
    const sorted = rows.slice().sort((a, b) => b.total - a.total || a.player - b.player);
    return (
      <table className="mt-3 w-full text-left text-sm" data-testid={final ? "final-table" : "round-table"}>
        <thead>
          <tr>
            <th className="py-1">{text.rank}</th>
            <th>{text.hsPlayer}</th>
            {!final ? <th>{text.roundPoints}</th> : null}
            <th>{text.total}</th>
            <th>{text.wins}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => {
            // competition ranking on the total: equal totals share a rank (1, 2, 2, 4)
            let prevRank = 1;
            for (let j = 1; j <= i; j++) if (sorted[j].total !== sorted[j - 1].total) prevRank = j + 1;
                        return (
              <tr key={r.player} className="border-t border-line" data-testid={"row-" + r.player}>
                <td className="py-1">{prevRank}.</td>
                <td>
                  <span className="mr-2 inline-block size-3 rounded-sm align-middle" style={{ background: colors[r.player] }} aria-hidden="true" />
                  {nameOf(r.player)}
                </td>
                {!final ? <td>{r.round}</td> : null}
                <td data-testid={"total-" + r.player}>{r.total}</td>
                <td>{r.wins}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  return (
    <div className="flex flex-col gap-4" data-testid="snake" data-phase={phase}>
      {status === "corrupt" ? <p className="notice-warn rounded-lg px-3 py-2 text-sm">{text.storageCorrupt}</p> : null}
      {status === "blocked" ? <p className="notice-warn rounded-lg px-3 py-2 text-sm">{text.storageBlocked}</p> : null}

      {phase === "settings" ? (
        <>
          <section className={section} aria-labelledby="sn-settings">
            <h2 id="sn-settings" className={h2}>
              {text.settingsHeading}
            </h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-sm font-medium" htmlFor="sn-mode">
                  {text.mode}
                </label>
                <select id="sn-mode" className="field mt-1 w-full" value={settings.mode} onChange={(e) => updateSettings({ mode: e.target.value === "score" ? "score" : "last" })} data-testid="mode">
                  <option value="last">{text.modeLast}</option>
                  <option value="score">{text.modeScore}</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium" htmlFor="sn-board">
                  {text.board}
                </label>
                <select id="sn-board" className="field mt-1 w-full" value={settings.board} onChange={(e) => updateSettings({ board: e.target.value === "small" ? "small" : e.target.value === "large" ? "large" : "medium" })} data-testid="board">
                  <option value="small">{text.boardSmall}</option>
                  <option value="medium">{text.boardMedium}</option>
                  <option value="large">{text.boardLarge}</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium" htmlFor="sn-rounds">
                  {text.rounds}
                </label>
                <select id="sn-rounds" className="field mt-1 w-full" value={settings.rounds} onChange={(e) => updateSettings({ rounds: Number(e.target.value) })} data-testid="rounds">
                  {[1, 2, 3, 5, 7, 9].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={settings.wrap} onChange={(e) => updateSettings({ wrap: e.target.checked })} data-testid="wrap" />
                {text.wrap}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={settings.powerups} onChange={(e) => updateSettings({ powerups: e.target.checked })} data-testid="powerups" />
                {text.powerups}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={settings.sound} onChange={(e) => updateSettings({ sound: e.target.checked })} data-testid="sound" />
                {text.sound}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.avatarColors}
                  onChange={(e) => {
                    refreshAvatar();
                    updateSettings({ avatarColors: e.target.checked });
                  }}
                  data-testid="avatar-colors"
                />
                {text.avatarColors}
              </label>
            </div>
            {settings.avatarColors ? (
              <p className="mt-2 text-sm text-muted" data-testid="avatar-status">
                {avatarInfo.ok ? text.avatarOk : avatarInfo.reason === "missing" ? text.avatarMissing : text.avatarBad}
              </p>
            ) : null}
            <ul className="mt-2 flex flex-wrap gap-2" data-testid="palette">
              {colors.map((c, i) => (
                <li key={i} className="flex items-center gap-1 text-sm" data-color={c}>
                  <span className="inline-block size-4 rounded-sm border border-line" style={{ background: c }} aria-hidden="true" />
                  {nameOf(i)}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="btn btn-primary mt-4"
              data-testid="to-join"
              onClick={() => {
                slotsRef.current = [];
                setSlots([]);
                setPhase("join");
              }}
            >
              {text.toJoin}
            </button>
          </section>

          <section className={section} aria-labelledby="sn-keys">
            <h2 id="sn-keys" className={h2}>
              {text.keysHeading}
            </h2>
            <p className="mt-2 text-sm text-muted">{text.keysHint}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {data.keys.map((ks, p) => (
                <div key={p} className="rounded-lg border border-line px-3 py-2">
                  <p className="font-semibold">{nameOf(p)}</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {ks.map((code, d) => (
                      <button
                        key={d}
                        type="button"
                        className="btn btn-ghost"
                        aria-label={fill(text.keyFor, { dir: text.dirs[d], n: p + 1 })}
                        aria-pressed={capture?.player === p && capture.dir === d}
                        onClick={() => {
                          setKeyError("");
                          setCapture(capture?.player === p && capture.dir === d ? null : { player: p, dir: d });
                        }}
                        data-testid={"key-" + p + "-" + d}
                      >
                        <span aria-hidden="true">{text.dirs[d]}:</span> {capture?.player === p && capture.dir === d ? text.keyPress : codeLabel(code)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {keyError ? (
              <p className="mt-2 text-sm text-bad" role="alert" data-testid="key-error">
                {keyError}
              </p>
            ) : null}
            <button type="button" className="btn btn-ghost mt-3" onClick={() => setData((d) => ({ ...d, keys: DEFAULT_KEYSETS.map((k) => k.slice() as KeySet) }))} data-testid="keys-reset">
              {text.keysReset}
            </button>
          </section>

          <section className={section} aria-labelledby="sn-legend">
            <h2 id="sn-legend" className={h2}>
              {text.legendHeading}
            </h2>
            <ul className="mt-2 flex flex-col gap-1 text-sm text-muted">
              {POWER_KINDS.map((k) => (
                <li key={k}>
                  <span className="mr-2 inline-block size-3 rounded-sm align-middle" style={{ background: POWER_COLORS[k] }} aria-hidden="true" />
                  {text.legend[k]}
                </li>
              ))}
            </ul>
          </section>

          <section className={section} aria-labelledby="sn-hs">
            <h2 id="sn-hs" className={h2}>
              {text.highscoresHeading}
            </h2>
            <HighscoreTable text={text} list={hsList} caption={fill(text.hsFor, { mode: modeName(settings.mode), board: boardName(settings.board) })} />
          </section>
        </>
      ) : null}

      {phase === "join" ? (
        <section className={section} aria-labelledby="sn-join" data-testid="join">
          <h2 id="sn-join" className={h2}>
            {text.joinHeading}
          </h2>
          <p className="mt-2">{text.joinHint}</p>
          <p className="text-sm text-muted">{text.joinPadHint}</p>
          <p className="mt-2 text-sm text-muted" data-testid="pads-seen">
            {connected.length ? fill(text.padsSeen, { list: connected.map((c) => fill(text.padLabel, { n: c.index + 1 }) + (c.id ? " (" + c.id + ")" : "")).join(", ") }) : text.padsNoneSeen}
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2" data-testid="joined">
            {slots.map((s) => (
              <li key={s.player} className="rounded-lg border border-line px-3 py-2" style={{ borderLeftColor: colors[s.player], borderLeftWidth: 8 }} data-testid={"slot-" + s.player}>
                {fill(text.joined, { name: nameOf(s.player), device: deviceText(s.device) })}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => joinWith({ kind: "touch" }, 0)} disabled={slots.some((s) => s.player === 0)} data-testid="join-touch">
              {text.joinTouch}
            </button>
            <button type="button" className="btn btn-primary" onClick={startMatch} disabled={!slots.length} data-testid="start-round">
              {text.startRound}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setPhase("settings")}>
              {text.backSettings}
            </button>
          </div>
          {!slots.length ? <p className="mt-2 text-sm text-muted">{text.startNeed}</p> : null}
        </section>
      ) : null}

      {inGame ? (
        <section className={section} aria-labelledby="sn-round">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="sn-round" className={h2} data-testid="round-label">
              {fill(text.roundOf, { i: round, n: settings.rounds })}
            </h2>
            <div className="flex flex-wrap gap-2">
              {phase === "playing" || phase === "countdown" ? (
                <button type="button" className="btn btn-ghost" onClick={() => pause("user")} data-testid="pause">
                  {text.pauseBtn}
                </button>
              ) : null}
              {phase === "paused" ? (
                <button type="button" className="btn btn-primary" onClick={resume} data-testid="resume">
                  {text.resume}
                </button>
              ) : null}
            </div>
          </div>
          <div className="relative mt-3">
            <canvas
              ref={canvasRef}
              width={g ? g.w * 20 : 480}
              height={g ? g.h * 20 : 480}
              className="sn-canvas mx-auto block"
              role="img"
              aria-label={g ? fill(text.canvasLabel, { w: g.w, h: g.h }) : ""}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              data-testid="canvas"
            />
            {phase === "countdown" ? (
              <div className="sn-overlay" data-testid="countdown" aria-hidden="true">
                <span className="font-display text-6xl font-semibold">{count}</span>
              </div>
            ) : null}
            {phase === "paused" ? (
              <div className="sn-overlay" data-testid="paused">
                <div className="text-center">
                  <p className="font-display text-3xl font-semibold">{text.paused}</p>
                  {pauseReason === "hidden" ? <p className="mt-1 text-sm">{text.pausedHidden}</p> : null}
                  {pauseReason === "disconnect" ? <p className="mt-1 text-sm">{fill(text.pausedDisconnect, { device: pauseDevice })}</p> : null}
                </div>
              </div>
            ) : null}
          </div>
          {hud}
          <div className="mt-3 sn-touch" data-testid="touch-controls">
            <p className="text-sm text-muted">{text.touchHint}</p>
            <div className="mt-1 grid w-44 grid-cols-3 gap-1" role="group" aria-label={text.dpadLabel}>
              <span />
              <button type="button" className="btn btn-ghost" aria-label={text.dirs[0]} onPointerDown={() => slots[0] && steer(slots[0].player, 0)} data-testid="dpad-up">
                ↑
              </button>
              <span />
              <button type="button" className="btn btn-ghost" aria-label={text.dirs[3]} onPointerDown={() => slots[0] && steer(slots[0].player, 3)} data-testid="dpad-left">
                ←
              </button>
              <button type="button" className="btn btn-ghost" aria-label={text.dirs[2]} onPointerDown={() => slots[0] && steer(slots[0].player, 2)} data-testid="dpad-down">
                ↓
              </button>
              <button type="button" className="btn btn-ghost" aria-label={text.dirs[1]} onPointerDown={() => slots[0] && steer(slots[0].player, 1)} data-testid="dpad-right">
                →
              </button>
            </div>
          </div>
          <section className="mt-3" aria-labelledby="sn-summary">
            <h3 id="sn-summary" className="text-sm font-semibold">
              {text.summaryHeading}
            </h3>
            <p className="text-sm text-muted" data-testid="summary">
              {summary}
            </p>
          </section>
          {phase === "roundover" ? (
            <div className="mt-4 rounded-lg border border-line px-3 py-3" data-testid="roundover">
              <p className="font-display text-2xl font-semibold">{text.roundOver}</p>
              {g ? (
                <p className="mt-1" data-testid="round-result">
                  {(() => {
                    const r = roundResult(g);
                    return r.winners.length === 1 ? fill(text.announceRoundWinner, { i: round, name: nameOf(slots[r.winners[0]]?.player ?? r.winners[0]) }) : fill(text.announceRoundDraw, { i: round });
                  })()}
                </p>
              ) : null}
              {scoreTable(false)}
              <button type="button" className="btn btn-primary mt-3" onClick={advance} data-testid="next-round">
                {round >= settings.rounds ? text.showFinal : text.nextRound}
              </button>
            </div>
          ) : null}
          <div className="mt-3">
            {confirmQuit ? (
              <span className="flex flex-wrap items-center gap-2">
                <span>{text.quitAsk}</span>
                <button
                  type="button"
                  className="btn btn-bad"
                  onClick={() => {
                    setConfirmQuit(false);
                    setPhase("settings");
                    gameRef.current = null;
                  }}
                >
                  {text.yes}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmQuit(false)}>
                  {text.no}
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmQuit(true)} data-testid="quit">
                {text.quit}
              </button>
            )}
          </div>
        </section>
      ) : null}

      {phase === "matchover" ? (
        <section className={section} aria-labelledby="sn-final" data-testid="matchover">
          <h2 id="sn-final" className="font-display text-3xl font-semibold tracking-tight">
            {text.matchOver}
          </h2>
          <p className="mt-1" data-testid="match-result">
            {(() => {
              const best = Math.max(...totals);
              const w = totals.map((v, i) => (v === best ? i : -1)).filter((i) => i >= 0);
              return w.length === 1 ? fill(text.announceMatchWinner, { name: nameOf(slots[w[0]]?.player ?? 0) }) : text.announceMatchDraw;
            })()}
          </p>
          {scoreTable(true)}
          {canSaveHs ? (
            <div className="mt-4 flex flex-wrap items-end gap-2" data-testid="hs-form">
              <div>
                <label className="block text-sm font-medium" htmlFor="sn-hsname">
                  {text.hsName}
                </label>
                <input id="sn-hsname" className="field mt-1" maxLength={HS_NAME_MAX} value={hsName} onChange={(e) => setHsName(e.target.value)} data-testid="hs-name" />
              </div>
              <button type="button" className="btn btn-primary" onClick={saveHs} data-testid="hs-save">
                {text.hsSave}
              </button>
            </div>
          ) : null}
          {hsSaved ? (
            <p className="mt-2 text-sm" role="status">
              {text.hsSaved}
            </p>
          ) : null}
          <h3 className="mt-4 font-semibold">{text.highscoresHeading}</h3>
          <HighscoreTable text={text} list={hsList} caption={fill(text.hsFor, { mode: modeName(settings.mode), board: boardName(settings.board) })} />
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={startMatch} data-testid="again">
              {text.playAgain}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setPhase("settings");
                gameRef.current = null;
              }}
              data-testid="back-settings"
            >
              {text.backSettings}
            </button>
          </div>
        </section>
      ) : null}

      <p className="sr-only" aria-live="polite" data-testid="live">
        {announce}
      </p>
    </div>
  );
}

function HighscoreTable({ text, list, caption }: { text: Copy; list: Highscore[]; caption: string }) {
  if (!list.length)
    return (
      <p className="mt-2 text-sm text-muted" data-testid="hs-empty">
        {caption}: {text.hsEmpty}
      </p>
    );
  return (
    <table className="mt-2 w-full text-left text-sm" data-testid="hs-table">
      <caption className="text-left text-sm text-muted">{caption}</caption>
      <thead>
        <tr>
          <th>{text.hsRank}</th>
          <th>{text.hsPlayer}</th>
          <th>{text.hsScore}</th>
          <th>{text.hsPlayers}</th>
        </tr>
      </thead>
      <tbody>
        {list.map((e, i) => (
          <tr key={i} className="border-t border-line">
            <td>{i + 1}.</td>
            <td>{e.name}</td>
            <td>{e.score}</td>
            <td>{e.players}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export type { IDir };
