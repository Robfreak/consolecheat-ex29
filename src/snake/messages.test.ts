import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copy, fill, initialLang, isLang } from "./messages.ts";

function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path + ":" + [...value.matchAll(/\{([A-Za-z0-9]+)\}/g)].map((m) => m[1]).sort().join(",")];
  if (Array.isArray(value)) return [path + ":len" + value.length, ...value.flatMap((v, i) => shape(v, path + "[" + i + "]"))];
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((key) => shape((value as Record<string, unknown>)[key], path + "." + key));
  return [path + ":?"];
}

test("German and English have the same keys and placeholders", () => {
  assert.deepEqual(shape(copy.de), shape(copy.en));
  for (const lang of ["de", "en"] as const) for (const line of shape(copy[lang])) assert.ok(!line.endsWith(":?"), line);
});

test("German is the default language", () => {
  assert.equal(initialLang(null), "de");
  assert.equal(initialLang("fr"), "de");
  assert.equal(initialLang("en"), "en");
  assert.ok(isLang("de"));
  assert.equal(fill("{a} und {b}", { a: 1 }), "1 und {b}");
});

test("storage note, power-ups and death causes are complete", () => {
  for (const lang of ["de", "en"] as const) {
    assert.match(copy[lang].storageNote, /consolecheat-snake-v1/);
    assert.equal(Object.keys(copy[lang].powers).length, 6);
    assert.equal(Object.keys(copy[lang].causes).length, 5);
    assert.equal(copy[lang].dirs.length, 4);
  }
});

test("the arena wires a11y, pad polling, pause on hide and shortcut guards", () => {
  const ui = readFileSync(new URL("./SnakeArena.tsx", import.meta.url), "utf8");
  assert.match(ui, /aria-live="polite"/);
  assert.match(ui, /pollPads\(readPads\(\), memoryRef\.current\)/);
  assert.match(ui, /isFormControl\(target\)/);
  assert.match(ui, /visibilitychange/);
  assert.match(ui, /new FixedStepper/);
  assert.match(ui, /data-testid="summary"/);
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /image-rendering: pixelated/);
});
