# LAMPLIGHT

<div align="center">
  <img src="docs/preview.png" width="860" alt="LAMPLIGHT gameplay: a ring of ten lamps around a dark field, eight of them lit in amber, a flare travelling the ring, the centre reading 3.898 warmth, combo x53, ring 6">
</div>

One button. A flare runs a ring of unlit lamps; you press while it is passing the lamp that is
primed. Light the whole ring and it grows. Every lamp you light gives back a little of the warmth
you are spending, and the warmth is the timer.

**[▶ Play it in the browser](https://engincanklmci.github.io/lamplight/)** ·
[itch.io release](https://engincanklmci.itch.io/lamplight) ·
[devlog: how the difficulty was measured](https://engincanklmci.itch.io/lamplight/devlog/1849645/the-difficulty-curve-is-a-headless-chrome-run-not-a-feeling)

Single file, no build step, no dependencies, no network.

```
open index.html
```

That is the entire installation. The whole thing — geometry, particles, audio — is generated at
runtime from about 18 KB of JavaScript inside one 24 KB HTML file.

## Why it is built this way

It is an entry for the [AI Browser Game Jam 6](https://itch.io/jam/ai-jam-6), whose rules require
the game to run in a browser and to be built with AI assistance. The interesting constraint was not
"can it fit in one file" — it was that a single file has to carry the art direction too, because
there is no asset pipeline to hide behind.

So the theme is a data object:

```js
var SKIN = {
  game: "LAMPLIGHT", unit: "lamp", verb: "lit", collect: "warmth", agent: "the flare",
  bg: "#151514", ink: "#1b120c", cream: "#e5e1d8", warm: "#f6e9d7",
  amber: "#e8b04b", green: "#7fb069", red: "#e2574c"
};
```

Nouns, verbs and palette live there. Reskinning for a jam theme is a `SKIN` edit plus the copy in
the menu card, not a rewrite.

## The feel numbers

Everything below was measured, not estimated. The game exposes `window.__probe()`,
`window.__autoTick()` and `window.__game` so a headless Chrome session can play it and report state.
The harness drives it with an autopilot whose aim is configurable through `window.__autoSkew`.

| Autopilot | Result at 26 s |
|---|---|
| Skilled (fires at 45% of the window) | ring 7, 4 993 warmth, 45 lamps lit, 11.94 s of timer left, combo x57 |
| Early presser (fires past the window) | ring 1, 0 lamps lit, score 0, out before 21 s |

Two profiles, because a difficulty curve that only has one end is not a curve. The skilled run still
*ends*: the timer drains faster than perfect play refunds it by roughly ring 7. The bad run scores
exactly zero, so the game cannot be won by mashing.

### Time economy

The refund per lamp is derived from the gap between lamps rather than being a constant:

```js
function timeGain(){
  var gap = (Math.PI * 2 / S.lamps.length) / curSpeed();
  return Math.min(TIME_PER_LAMP, gap * 1.32);
}
```

A constant refund silently breaks at high rings — the lamps get closer together while the reward
stays the same, so the run becomes infinite. Deriving it from the gap keeps the trade-off identical
at ring 1 and ring 9, and the drain scales with the number of lamps on the ring instead of the ring
index.

### Targeting

The primed lamp is always the nearest unlit one *ahead* of the flare along its travel direction
(`pickPrimed()`). The first version picked a random unlit lamp, which meant that after a hit the
flare often had to sweep most of a revolution before there was anything to do. Measured effect:
the skilled autopilot reached ring 2 at 4 s instead of still being on ring 1 with one lamp lit.
A timing game cannot afford dead air at the start of a run.

## Audio

No sound files. Every sound is synthesised through WebAudio on a pentatonic scale:

- `pluck()` — triangle oscillator through a lowpass, pitch stepping up the scale with the combo
- `clatter()` — noise buffer through a 900 Hz highpass for a miss
- `ring_chime()` — full ring completed
- `startPad()` — two detuned sine oscillators at 98 Hz with a 0.11 Hz LFO on the gain

The AudioContext is created on the first user gesture, so nothing is blocked by autoplay policy.

## Testing

```
node tools/test-lamplight.cjs
```

The harness in `tools/` launches headless Chrome over CDP, loads the file, plays it with the
autopilot, and asserts: no `Runtime.exceptionThrown`, no console errors, exactly one network
request (the file itself), and a readable final state. Latest run:

```
AG_ISTEKLERI: 1 harici: 0
HATALAR: yok
KONSOL: temiz
```

## What a run looks like

| The menu | First refunds | The ring went dark |
|---|---|---|
| ![The LAMPLIGHT card: the rules in one paragraph, a LIGHT THE FIRST button, and the control line reading space or tap, M mute, ESC pause](docs/menu.png) | ![Early run: warmth 330, combo x12, five lamps lit on the ring with the flare mid-sweep and the drain bar under it](docs/play.png) | ![Game over card: THE RING WENT DARK, 3.898 warmth, ring 6, 43 lamps, best 3.898, and an AGAIN button](docs/gameover.png) |

Every frame above is the game itself at 1280×800, captured headlessly — no mockups, no
promotional renders.

## Credits

Made by one person in Istanbul as [Upstate Interactive](https://engincanklmci.itch.io).

Development was AI-assisted: the file was written and iterated with an AI agent, and the tuning
decisions above came out of headless play tests rather than intuition. Direction, timing feel and
the final pass were human.

## Licence

MIT — see [LICENSE](LICENSE).
