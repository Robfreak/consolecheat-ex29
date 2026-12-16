import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_KEYSETS, dirForCode, isFormControl, keyConflicts, pollPads, readPad, sanitizeKeysets, type PadLike, type PadsMemory } from "./input.ts";
import { AVATAR_KEY, BOARD_DARK, BOARD_LIGHT, MIN_BOARD_CONTRAST, contrast, parseAvatar, parseHex, playerPalette, readAvatar } from "./avatar.ts";
import { STORE_KEY, cleanHsName, emptyState, insertHighscore, loadState, qualifies, resetStore, saveState, type Highscore } from "./storage.ts";

const pad = (index: number, id: string, down: number[] = [], axes: number[] = [0, 0]): PadLike => ({
  index,
  id,
  connected: true,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
  axes,
});

test("first poll per pad only stores state: held input on connect or load never joins or steers", () => {
  let mem: PadsMemory = {};
  let r = pollPads([pad(0, "A", [13])], mem); // D-pad down held
  assert.deepEqual(r.events, []);
  mem = r.memory;
  r = pollPads([pad(0, "A", [13])], mem);
  assert.deepEqual(r.events, []);
  mem = r.memory;
  r = pollPads([pad(0, "A", [])], mem);
  mem = r.memory;
  r = pollPads([pad(0, "A", [0])], mem);
  assert.deepEqual(r.events.map((e) => e.kind), ["join"]);
  mem = r.memory;
  r = pollPads([pad(0, "A", [0, 15])], mem);
  assert.deepEqual(r.events.map((e) => e.kind + ("dir" in e ? e.dir : "")), ["dir1"]);
});

test("reconnect and pad change are inert on their first poll", () => {
  let mem: PadsMemory = pollPads([pad(1, "B")], {}).memory;
  let r = pollPads([null, null], mem);
  mem = r.memory;
  r = pollPads([null, pad(1, "B", [12])], mem); // reconnect, held up
  assert.deepEqual(r.events, []);
  mem = r.memory;
  r = pollPads([null, pad(1, "B", [12])], mem);
  assert.deepEqual(r.events, []);
  mem = pollPads([null, pad(1, "B")], r.memory).memory;
  r = pollPads([null, pad(1, "C", [0])], mem); // different pad, held
  assert.deepEqual(r.events, []);
  mem = pollPads([null, pad(1, "C")], r.memory).memory;
  r = pollPads([null, pad(1, "C", [0])], mem);
  assert.equal(r.events.length, 1);
});

test("four pads are tracked independently; new pads do not disturb others", () => {
  let mem: PadsMemory = pollPads([pad(0, "A"), pad(1, "B")], {}).memory;
  let r = pollPads([pad(0, "A", [14]), pad(1, "B"), pad(2, "C", [0])], mem);
  assert.deepEqual(r.events.map((e) => [e.index, e.kind]), [[0, "dir"], [0, "join"]]);
  mem = r.memory;
  r = pollPads([pad(0, "A", [14]), pad(1, "B", [9]), pad(2, "C", [0]), pad(3, "D", [3])], mem);
  assert.deepEqual(r.events.map((e) => [e.index, e.kind]), [[1, "pause"]]);
});

test("left stick: dead zone 0.5 and dominant axis", () => {
  assert.deepEqual(readPad(pad(0, "A", [], [0.4, -0.45])).dirs, [false, false, false, false]);
  assert.deepEqual(readPad(pad(0, "A", [], [0.8, 0.2])).dirs, [false, true, false, false]);
  assert.deepEqual(readPad(pad(0, "A", [], [0.6, -0.9])).dirs, [true, false, false, false]);
  assert.deepEqual(readPad(pad(0, "A", [], [-0.7, 0.3])).dirs, [false, false, false, true]);
  assert.deepEqual(readPad(pad(0, "A", [13])).dirs, [false, false, true, false]);
});

test("key defaults and conflicts", () => {
  assert.deepEqual(DEFAULT_KEYSETS, [
    ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"],
    ["KeyW", "KeyD", "KeyS", "KeyA"],
    ["KeyI", "KeyL", "KeyK", "KeyJ"],
    ["Numpad8", "Numpad6", "Numpad5", "Numpad4"],
  ]);
  assert.deepEqual(keyConflicts(DEFAULT_KEYSETS), []);
  assert.deepEqual(keyConflicts([["KeyW", "KeyD", "KeyS", "KeyA"], ["KeyW", "KeyL", "KeyK", "KeyJ"]]), ["KeyW"]);
  assert.deepEqual(keyConflicts([["Escape", "KeyD", "KeyS", "KeyA"]]), ["Escape"]);
  assert.deepEqual(sanitizeKeysets([["KeyW", "KeyD", "KeyS", "KeyA"]]), DEFAULT_KEYSETS, "conflicting stored mapping falls back");
  assert.deepEqual(dirForCode(DEFAULT_KEYSETS, 4, "KeyS"), { player: 1, dir: 2 });
  assert.deepEqual(dirForCode(DEFAULT_KEYSETS, 4, "Numpad4"), { player: 3, dir: 3 });
  assert.equal(dirForCode(DEFAULT_KEYSETS, 2, "KeyI"), null, "P3 not active with 2 players... key still belongs to set 3");
  assert.equal(dirForCode(DEFAULT_KEYSETS, 4, "KeyQ"), null);
});

test("shortcut guards: text fields, selects and sliders", () => {
  for (const el of [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "number" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "INPUT", type: "range" }, { tagName: "DIV", isContentEditable: true }]) assert.equal(isFormControl(el), true);
  assert.equal(isFormControl({ tagName: "INPUT", type: "checkbox" }), false);
  assert.equal(isFormControl({ tagName: "BODY" }), false);
});

function runs(colors: [number, string][]): string {
  return colors.map(([n, c]) => n + ":" + c).join(",");
}

test("avatar: parse format, most frequent opaque colours, corrupt fallback", () => {
  const ok = parseAvatar(JSON.stringify({ version: 1, pixels: runs([[2000, "ff0000ff"], [1000, "00ff00ff"], [500, "0000ffff"], [596, "0"]]) }));
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.colors.slice(0, 3), [[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
  assert.equal(parseAvatar(null).ok, false);
  assert.equal(parseAvatar("{bad").ok, false);
  assert.equal(parseAvatar(JSON.stringify({ version: 2, pixels: "4096:0" })).ok, false);
  assert.equal(parseAvatar(JSON.stringify({ version: 1, pixels: "10:0" })).ok, false);
  const empty = parseAvatar(JSON.stringify({ version: 1, pixels: "4096:0" }));
  assert.equal(empty.ok, false);
  // transparent pixels are ignored
  const tr = parseAvatar(JSON.stringify({ version: 1, pixels: runs([[4000, "ff000000"], [96, "00ff00ff"]]) }));
  assert.deepEqual(tr.ok && tr.colors, [[0, 255, 0]]);
});

test("avatar key is only read, never written or removed", () => {
  const value = JSON.stringify({ version: 1, pixels: "4096:ff0000ff" });
  const calls: string[] = [];
  const storage = {
    getItem(k: string) {
      calls.push("get:" + k);
      return k === AVATAR_KEY ? value : null;
    },
    setItem() {
      calls.push("set");
    },
    removeItem() {
      calls.push("remove");
    },
  };
  const before = storage.getItem(AVATAR_KEY);
  const r = readAvatar(storage);
  assert.ok(r.ok);
  assert.equal(storage.getItem(AVATAR_KEY), before, "byte-identical");
  assert.ok(calls.every((c) => c.startsWith("get:")));
  assert.equal(readAvatar(null).ok, false);
});

test("palette: defaults when missing, enough contrast against the board and between players", () => {
  for (const board of [BOARD_DARK, BOARD_LIGHT]) {
    const def = playerPalette(null, board);
    assert.equal(def.length, 4);
    assert.equal(new Set(def).size, 4);
    for (const c of def) assert.ok(contrast(parseHex(c), board) >= MIN_BOARD_CONTRAST, c + " vs board");
  }
  // avatar with dark colours on a dark board: unusable colours are skipped
  const p = playerPalette([[5, 5, 5], [10, 12, 14], [255, 0, 255], [255, 0, 250]], BOARD_DARK);
  assert.equal(p.length, 4);
  assert.equal(new Set(p).size, 4);
  assert.ok(p.includes("#ff00ff"));
  assert.ok(!p.includes("#050505"));
  for (const c of p) assert.ok(contrast(parseHex(c), BOARD_DARK) >= MIN_BOARD_CONTRAST, c);
  const light = playerPalette([[255, 255, 255], [250, 250, 240]], BOARD_LIGHT);
  for (const c of light) assert.ok(contrast(parseHex(c), BOARD_LIGHT) >= MIN_BOARD_CONTRAST, c + " light");
});

function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("highscore insert: sorted, top 10, ties go below existing equal scores, name up to 12 chars", () => {
  let list: Highscore[] = [];
  for (let i = 1; i <= 10; i++) list = insertHighscore(list, { name: "P" + i, score: i * 10, players: 1 }).list;
  assert.equal(list.length, 10);
  assert.equal(list[0].score, 100);
  const low = insertHighscore(list, { name: "Low", score: 5, players: 1 });
  assert.equal(low.rank, null);
  assert.equal(low.list.length, 10);
  const tie = insertHighscore(list, { name: "Tie", score: 100, players: 2 });
  assert.equal(tie.rank, 2);
  const top = insertHighscore(list, { name: "Top", score: 500, players: 2 });
  assert.equal(top.rank, 1);
  assert.equal(qualifies(list, 5), false);
  assert.equal(qualifies(list, 11), true);
  assert.equal(qualifies([], 0), false);
  assert.equal(cleanHsName("  abcdefghijklmnop "), "abcdefghijkl");
  assert.equal(insertHighscore([], { name: "   ", score: 3, players: 1 }).list[0].name, "?");
});

test("storage: round trip, corrupt fallback, reset removes only consolecheat-snake-v1", () => {
  const s = memStorage();
  assert.equal(STORE_KEY, "consolecheat-snake-v1");
  assert.equal(loadState(s).status, "empty");
  const st = emptyState();
  st.settings.mode = "score";
  st.highscores["score-medium"] = [{ name: "Len", score: 12, players: 2 }];
  st.keys[0] = ["KeyT", "KeyH", "KeyG", "KeyF"];
  assert.ok(saveState(s, st));
  const back = loadState(s);
  assert.equal(back.status, "ok");
  assert.deepEqual(back.state, st);
  assert.equal(loadState(memStorage({ [STORE_KEY]: "{oops" })).status, "corrupt");
  assert.equal(loadState(memStorage({ [STORE_KEY]: JSON.stringify({ schema: "consolecheat-snake", version: 7 }) })).status, "corrupt");
  assert.deepEqual(loadState(memStorage({ [STORE_KEY]: "[]" })).state, emptyState());
  assert.equal(loadState(null).status, "blocked");
  const r = memStorage({ [STORE_KEY]: "{}", "consolecheat-lang": "en", "consolecheat-theme": "dark", [AVATAR_KEY]: "avatar" });
  assert.ok(resetStore(r));
  assert.deepEqual([...r.m.keys()].sort(), [AVATAR_KEY, "consolecheat-lang", "consolecheat-theme"].sort());
});
