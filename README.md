# Pixel-Snake-Arena · consolecheat-ex29

Snake für 1 bis 4 Spieler an einem Gerät, mit Gamepad, Tastatur oder Touch, Power-ups, Runden und lokalen Highscores. Teil der consolecheat-Werkzeuge. Inoffiziell, nicht von Sony.

**Live:** https://robfreak.github.io/consolecheat-ex29/ (nachdem GitHub Pages eingeschaltet ist, siehe unten)

## Ablauf

- Einstellungen wählen, dann **Anmeldung**: Eine Taste des eigenen Tastensatzes oder eine Taste am Controller drücken, um mitzuspielen (1–4 Spieler). Controller werden beim Drücken dem nächsten freien Spieler zugeordnet. Auf Touch-Geräten gibt es „Per Touch mitspielen“ für Spieler 1.
- Vor jeder Runde läuft ein Countdown von 3 Sekunden.
- **Letzte Schlange gewinnt**: Die Runde endet, wenn höchstens eine Schlange übrig ist. **Zeitmodus**: 720 Ticks (90 s bei Starttempo); es gewinnt, wer die meisten Punkte hat. Eine einzelne Schlange spielt, bis sie stirbt.
- Runden (1–9, Standard 3) mit Punktetafel. Rundenpunkte = gesammelte Punkte + 3 für einen alleinigen Rundensieg (+1 bei geteiltem ersten Platz). Das Spiel gewinnt, wer am Ende die meisten Gesamtpunkte hat.
- Pause: Esc oder Options/Start (Knopf 9) pausiert alles und setzt fort. Ein versteckter Tab und ein getrennter, zugeordneter Controller pausieren ebenfalls (mit Hinweis).

## Simulation

- Fester Tick, unabhängig von der Bildrate (`FixedStepper`, wie im Level-Editor ex24). Gerendert wird auf Canvas mit Interpolation zwischen zwei Ticks.
- Tempo: Start **8 Ticks/s**, **+0,4 Ticks/s pro gefressenem Futter** (alle Spieler zusammen), höchstens **20 Ticks/s**. Tempo-Boost ×1,5, Zeitlupe ×0,6.
- Zufall über einen gesetzten PRNG (mulberry32), gleicher Seed und gleiche Eingaben ergeben dasselbe Spiel.
- **Eingabepuffer**: bis zu 2 Abbiegungen pro Spieler. Eine Abbiegung wird nur eingereiht, wenn sie weder gleich noch entgegengesetzt zu der Richtung ist, in die die Schlange sich bewegt, **wenn diese Abbiegung drankommt**: also zur letzten schon eingereihten Abbiegung, sonst zur aktuellen Bewegungsrichtung. Pro Tick wird höchstens eine Abbiegung ausgeführt. Rechts, dann schnell Hoch + Links reiht Hoch und danach Links ein (Links wird gegen Hoch geprüft) und führt nie zu einer 180°-Wende.
- **Gleichzeitige Kollisionen**: Alle Züge eines Ticks werden zusammen ausgewertet.
  - **Frontal** (zwei oder mehr Köpfe ziehen auf dasselbe Feld): alle beteiligten Schlangen sterben.
  - **Platztausch** (A zieht auf B's Kopffeld und B auf A's Kopffeld): beide sterben.
  - Ein Schwanzfeld, das im selben Tick frei wird, ist frei, außer die Schlange frisst in diesem Tick (wächst).
  - Eine Schlange, die in diesem Tick stirbt, bleibt liegen; ihre Felder bleiben besetzt.
  - Wände töten, außer im Modus „Durch Wände gehen“.
  - Schild fängt einen tödlichen Treffer ab: Die Schlange überlebt, bleibt diesen Tick stehen und verliert das Schild.
  - Geist: geht durch Schlangen, aber nicht durch Wände.

## Power-ups

Erscheinen nur auf freien Feldern, höchstens 2 gleichzeitig, erster Versuch bei Tick 16, danach alle 48 Ticks; sie liegen genau 80 Ticks auf dem Feld (sie erscheinen nach dem Herunterzählen, werden also im Tick ihres Erscheinens nicht verringert). Jedes gibt 2 Punkte. Abschaltbar.

Beim Einsammeln wird der Zähler auf die volle Dauer gesetzt und erst ab dem nächsten Tick heruntergezählt. Die Wirkung hält damit genau 40 bzw. 64 Ticks nach dem Tick des Einsammelns.

| Power-up | Wirkung |
| --- | --- |
| Tempo-Boost | alle schneller, 40 Ticks |
| Zeitlupe | alle langsamer, 40 Ticks |
| Schild | fängt einen Treffer ab, bis es verbraucht ist |
| Schrumpfen | 3 Felder kürzer, mindestens Länge 3 |
| Geist | 40 Ticks durch Schlangen |
| Doppelte Punkte | 64 Ticks lang 2 Punkte pro Futter |

Futter: 1 Punkt (2 mit doppelten Punkten). Es liegen 1 (bis 2 Spieler) bzw. 2 Futter (3–4 Spieler) auf dem Feld.

Spielfelder: klein 16×16, mittel 24×24, groß 32×32.

## Steuerung

- Tastatur, Standard: Spieler 1 Pfeiltasten, Spieler 2 WASD, Spieler 3 IJKL, Spieler 4 Ziffernblock 8/4/5/6. Änderbar; jede Taste nur einmal, Esc ist reserviert.
- Controller: Steuerkreuz oder linker Stick (Totzone 0,5, dominante Achse). Der erste Abruf eines Controllers (beim Laden, nach Reconnect oder bei einem anderen Controller) löst nichts aus (`pollPads`, wie `pollPad` in consolecheat-ex15).
- Touch: Wischen auf dem Spielfeld oder Steuerkreuz auf dem Bildschirm für Spieler 1.
- In Textfeldern und Auswahllisten lösen Tasten nichts aus.

## Farben aus dem Pixel-Avatar

Optional werden die Farben aus `consolecheat-avatar-v1` gelesen (Format `{version:1, pixels:"<RLE 64×64>"}`, RLE `COUNT:0` oder `COUNT:RRGGBBAA`). Der Schlüssel wird nur gelesen. Genommen werden die häufigsten deckenden Farben, sofern sie genug Kontrast zum Spielfeld (mindestens 3:1) und Abstand zu den anderen Spielerfarben haben; der Rest wird mit Standardfarben aufgefüllt. Fehlt der Avatar oder ist er kaputt, gelten die Standardfarben.

## Speicher

Eigener Schlüssel `consolecheat-snake-v1`: `{ schema: "consolecheat-snake", version: 1, settings, keys, highscores }`. Highscores: Top 10 je Modus und Spielfeldgröße (`last-small` … `score-large`), Eintrag `{ name, score, players }`, Name höchstens 12 Zeichen; gewertet wird die Gesamtpunktzahl des Spiels. Unlesbares oder eine andere Version fällt auf die Standardwerte zurück. Der Löschknopf unter Datenschutz entfernt nur diesen Schlüssel.

## Offline

Keine Anfragen an Dritte: Schriften kommen per `@fontsource` (nur woff2) vom selben Host. `scripts/check-dist.mjs` prüft den Build.

## Entwickeln

```
npm ci
npm test        # node --experimental-strip-types --test src/snake/*.test.ts
npm run build   # tsc, vite build, check-dist
npm run preview # http://localhost:4290/consolecheat-ex29/
```

Code in `src/snake/`. Base-Pfad `/consolecheat-ex29/`.

## GitHub Pages

Der Workflow `.github/workflows/pages.yml` testet, baut und veröffentlicht `dist/` auf den Branch `gh-pages`. Einmalig in den Repo-Einstellungen: **Settings → Pages → Deploy from a branch → `gh-pages` / `(root)`**.
