# LAMPLIGHT

<div align="center">
  <img src="docs/preview.png" width="860" alt="LAMPLIGHT gameplay: a ring of eight lamps around a dark field, some of them lit in amber, a flare travelling the ring, the centre reading 1 679 warmth with x35 BLAZING and RING 5 on the right rail">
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
runtime from 41 KB of JavaScript inside one 52 KB HTML file (17.5 KB gzipped).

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

Difficulty is measured by `tools/test-difficulty.cjs`, which boots this exact file in headless
Chrome over CDP and plays it with five aim profiles. `clean` presses whenever the flare is inside
45% of the window; `h1`/`h2`/`h3` are the same sloppy bot with descending aim quality (offset drawn
from `[-spread, spread] * window`, spread from skill .72/.50/.28); `early` presses only once the
lamp is behind it. Latest run on the shipped file, 90 s cap, **`FAILS: yok`, exit 0**:

| Autopilot | Aim | Result |
|---|---|---|
| `clean` | never misses | **over** at ring 16, 162 lamps, combo x192, 54 214 warmth, 85.6 s |
| `h1` | cautious newcomer | **over** at ring 5, 22 lamps, 1 743 warmth, 86.2 s |
| `h2` | roughly on tempo | alive at the cap: ring 4, 16 lamps, 755 warmth, 19.3 s left at 58.9 s |
| `h3` | barely aiming | alive at the cap: ring 3, 12 lamps, 526 warmth, 18.4 s left at 60 s |
| `early` | fires past the window | **over** at ring 1, 0 lamps, 0 warmth after 856 presses, out in 15.8 s |

Two properties are asserted, not described. A newcomer climbs: every human profile lights its first
lamp inside 25 s, clears stage 1 inside 60 s, and is never dead before a minute. And the ladder still
ends: `clean` must reach ring 3 **and** must die — perfect machine timing buys depth, not immortality.
Before the easing pass the second property was the only one holding; a run of the same bot reached
ring 26 and was still alive at the 150 s cap.

The masher row is the reason the game is not a slot machine: 856 presses score exactly zero, because
a press outside the window buys nothing but drain.

### Time economy

The refund is derived from what the clock actually took since the last lamp, and it is capped below
break-even:

```js
function timeGain(){
  var gap  = (Math.PI * 2 / S.lamps.length) / curSpeed();
  var owed = Math.max(gap, S.sinceGain);          // real elapsed time, not one ideal spacing
  var cost = owed * drainRate();                  // what the meter paid for that time
  return Math.min(owed * TUNE.refundK + carryCap(), cost * TUNE.refundCeil);
}
```

`refundCeil` is 0.74: a lamp never hands back more than 74% of the warmth the clock spent to reach
it, so any pace at all walks the meter down. That is also why the refund has to be measured in
elapsed drain rather than in one ideal gap — at speed 4.4 rad/s the real gap between hits is shorter
than the spacing, and a gap-derived reward over-refunds exactly the players who got good.

Three other numbers keep the late game from opening back up. `TIME_MAX_CEIL` (32 s) stops the pool
from growing with every ring, because a wider tank that drains proportionally is not a reward, it is
a postponement. `ringGift(ring)` decays past ring 8 (`RING_GIFT_LAP`, decay 0.9/lap) so lap bonuses
stop arriving at a flat +3 s. And the carry bank — one token per five clean hits, 0.55 s each — sits
*inside* the ceiling instead of stacked on top of it, so repairing a broken streak can buy a fuller
refund but cannot buy an infinite one.

### Targeting

The primed lamp is always the nearest unlit one *ahead* of the flare along its travel direction
(`pickPrimed()`). The first version picked a random unlit lamp, which meant that after a hit the
flare often had to sweep most of a revolution before there was anything to do. Measured effect:
the skilled autopilot reached ring 2 at 4 s instead of still being on ring 1 with one lamp lit.
A timing game cannot afford dead air at the start of a run.

## Milestones

A streak is the only thing the score multiplies, so it is the only thing worth celebrating. Five
thresholds sit on the combo counter:

```js
var TIERS = [
  { at: 8,  name: "STEADY",    col: "green" },
  { at: 16, name: "WARM",      col: "amber" },
  { at: 24, name: "GLOWING",   col: "amber" },
  { at: 32, name: "BLAZING",   col: "warm"  },
  { at: 48, name: "LAMPLIGHT", col: "warm"  }
];
```

Crossing one fires a screen flash tinted to the tier colour (0.61–0.85 alpha), a 5.6–12 px shake, a 23–59 particle burst
from the ring centre, and a `riser()` — a bandpassed noise swell from 420 Hz to 6.8 kHz under a sine
fifth stack that bends up 6% across the swell. Nothing about it is random: the tier is drawn from the
combo, so a player who understands the streak can see exactly what the next one costs.

A miss zeroes the tier and the hold value with it, which is why the tier name fades in rather than
snapping — `0.5 + 0.5 * min(1, tierHold)` keeps the label half-lit for the first second, so the
reward reads as something being *held* rather than a badge being stamped.

## Audio

No sound files. Everything is synthesised through WebAudio, and the last pass was spent making it
sound like a room rather than a tone generator:

- **A bus, not a speaker.** Every voice goes through `bus → DynamicsCompressor(-15 dB, knee 9,
  ratio 3.4) → master (0.62) → destination`, so a 12-lamp ring completing while the flare is mid-sweep
  cannot clip into a click.
- **A reverb built from noise.** `impulse()` generates a 1.9 s stereo response at runtime: filtered
  noise with a `(1 - t)^2.4` decay, a 6 / 11 ms inter-ear pre-delay, and four early reflections spaced
  13.1 ms apart with alternating polarity. Cheap algorithmic reverb sounds like fizz because the tail
  keeps its treble; a 5.2 kHz lowpass on the wet path takes it away. If the convolver is unavailable
  the `try` block leaves `verbIn` null and the game plays fully dry.
- **Plucks with body.** `pluck()` stacks five partials at `1, 2, 3, 4.02, 5.1` — the detuned fourth
  and fifth are what make it a bell instead of a sine — each lasting `1 / (1 + i·0.55)` as long as the one below it and scaled
  `0.85 / (i+1)^1.7` in level, every partial stretched 0.4% over 200 ms for inharmonic metal. The whole
  voice runs through a lowpass that falls 3 kHz → 780 Hz in 340 ms, so higher combos get brighter
  without getting harsher, and an 8 ms bandpassed noise transient at 2.1 kHz (3.4 kHz on bright hits)
  gives the attack a finger on it. Any partial above 42% of the sample rate is skipped, so the pitch
  ladder can climb without aliasing.
- **Misses are stereo noise.** `clatter()` fills a two-channel buffer with independently enveloped
  filtered noise and sweeps a bandpass from 1.4 kHz to 4.2 kHz in 160 ms, so the shards move instead
  of just stopping.
- **A ring completing is an arpeggio.** `ring_chime()` calls `pluck()` on scale steps 0, 7, 12, 19,
  78 ms apart, all in the bright voice.
- **The pad is a room tone.** `startPad()` runs a 98 Hz sine against a 98 Hz triangle detuned 0.6%
  through a 620 Hz lowpass, panned −0.18, with a 0.11 Hz LFO at depth 0.022 on the gain; it fades in
  over 2.2 s. `stopPad()` nulls the node list before disconnecting so a pause cannot orphan
  oscillators.

The AudioContext is created on the first user gesture, so nothing is blocked by autoplay policy.

## Layout

The ring is sized from the viewport, not from a fixed canvas: `R = min(W, H) * 0.38` in landscape and
`* 0.36` in portrait, capped at 42% of the short edge. Past a 1.12 aspect ratio the HUD switches
columns: the score stays inside the ring, and the combo, tier and ring line move to a right rail,
because the band between a ring and the bottom of a phone held sideways is too small to hold both.
Every label y is clamped against `H - pad`, so a 320 px-tall window cannot push the timer text off
screen.

The DOM chrome uses `calc(14px + env(safe-area-inset-top, 0px))` and its siblings, so the pause and
mute buttons clear a notch instead of hiding under one. Number grouping is done by hand (`3 310`) because `toLocaleString()` prints `3.041` on a Turkish browser and `3,041` on an English
one, and the same run should not look different depending on where the player is.

The canvas backing store is capped at `devicePixelRatio` 2. A 3x phone would otherwise be filling 2.25x
the pixels for a ring of glowing dots, and the frame budget is spent better on the flare trail.

## Ranks and the hall of fame

Every run is recorded locally: the top ten by warmth, each with ring depth, lamps lit, best streak,
run length and date, plus three all-time records (deepest ring, most lamps, longest run). The file
never talks to a server, so the board says so in its own footer — *stored in this browser only ·
nothing is uploaded* — and the rank line says *on this device*. There is no global leaderboard to
rank against, and pretending there is one would be the cheapest way to lose a player's trust.

Warmth buys a title, not a badge. The thresholds were set by running the autopilot four times and
reading what it actually scored — **3 984 / 4 851 / 5 350 / 6 940** — rather than by picking round
numbers. The spread is the timer, not the play: the bot misses nothing, but it cannot choose how
long the clock lets it live.

| Warmth | Title | Why the colour |
|---|---|---|
| 0 | Matchstick | spent ash, the greyest token in the skin |
| 400 | Ember | the coal before it catches |
| 1 000 | Lantern | amber glass |
| 2 000 | Hearth | gold, the colour of a room that is warm |
| 3 400 | Beacon | pale flame, visible from outside |
| 6 000 | Sunkeeper | the whitest token the theme has |

The ladder is one continuous ramp from ash to white, drawn from the same six tokens the ring uses,
so a rank never introduces a colour the game has not already taught the player. Sunkeeper sits above
the median bot run and below its best: reachable, not already handed out.

## Testing

```
node tools/test-lamplight.cjs           # assertions + the autopilot difficulty run
SKEW=1.4 node tools/test-lamplight.cjs  # the early-presser profile
node tools/capture-docs.cjs             # the five 1280x800 frames into docs/raw/
python3 tools/build-docs.py             # docs/*.png, captions read from docs/raw/state.json
node tools/shots-viewports.cjs          # five viewports: menu, play, tier, over and board
node tools/test-orientations.cjs        # seven viewports + injected notches, pixel evidence
```

The harness launches headless Chrome over CDP, loads the file, plays it with the autopilot, and
asserts: no `Runtime.exceptionThrown`, no console errors, exactly one network request (the file
itself), and a readable final state. Latest run:

```
AG_ISTEKLERI: 1 harici: 0
HATALAR: yok
KONSOL: temiz
```

`shots-viewports.cjs` is the layout gate. For each of five viewports (390×844, 844×390, 360×640,
1024×768, 1440×900) it plays to a milestone tier, then drives a real `gameOver()` against a reset
profile and opens the board, and asserts the boring things that break first: the menu card fits
without scrolling, the board card has no internal scroll of its own (`scrollWidth - clientWidth` must
be zero — the table used to be sized against `90vw`, which is the viewport and not the card, so it
pushed the date column off by 30 px on every device), one and two-run histories both render the right
row count, the gap line reads `1 149 to Sunkeeper` rather than a made-up number, and Back returns to
the card the player came from. Latest run: `HATALAR: yok`.

`test-orientations.cjs` is the orientation and safe-area gate, and it covers two viewports the
layout gate never touched: 640×360 and 768×1024. Seven viewports (390×844, 844×390, 360×640,
640×360, 768×1024, 1024×768, 1440×900) each get a real notch: `Emulation.setSafeAreaInsetsOverride`
puts 47 px on an iPhone's sides and 21 px under its home bar, 24 px around a small Android, and the
run fails with `SAFE-AREA-CSS` if `env()` does not resolve to what was injected. Every `fillText`
the game issues is wrapped and pushed through the live transform matrix, so each label is a CSS-px
box rather than a guess, and the gate asserts no label crosses the canvas edge or the inset band,
no canvas font drops under 9 CSS px, no DOM text does either, `scrollWidth == clientWidth`, the
ring stays centred, and the drawn field covers the short edge instead of hiding in a corner. Each
frame is also decoded from the PNG in Node — no image library — and reported as an ink bounding box
in CSS px plus a 2 px edge-band ink count, so a clipped label shows up in pixels and not only in
geometry. Screenshots land in `shots/orientations/`. Latest run: `HATALAR: yok`, exit 0.

The canvas HUD cannot carry `env(safe-area-inset-*)` in a coordinate, so `resize()` reads the four
insets back from a throwaway probe element into `SAFE` and `drawHud()` floors its bottom clamps with
it. That is what keeps `THE WARMTH RUNS OUT` above a home bar on a phone held sideways; before it, the
caption sat at y 367.6–374.1 against a safe limit of 369 on 844×390 and 338.9–345.4 against 336 on
640×360.

`capture-docs.cjs` drives the autopilot from the page's own `requestAnimationFrame` loop instead of
polling it from Node. That matters: a screenshot taken between polls stalls the bot, and the README
would then be publishing a score the game never actually allowed. It also writes `docs/raw/state.json`
with the real probe state behind each frame, and `build-docs.py` reads its captions from that file, so
the labels cannot drift away from the images.

## What a run looks like

| The menu | First refunds | The ring went dark | Hall of fame |
|---|---|---|---|
| ![The LAMPLIGHT card: the tagline ONE BUTTON · ZERO ASSETS, the rules in one paragraph, a LIGHT THE FIRST button, the control line reading space or tap, M mute, ESC pause, and the runtime credit line](docs/menu.png) | ![Early run: 409 warmth in the centre of the ring, x13 STEADY on the right rail under RING 3 · 0/6 LIT, and the warmth bar across the bottom](docs/play.png) | ![Game over card: THE RING WENT DARK, 14 501 warmth, ring 11, 92 lamps, best 14 501, the SUNKEEPER rank line, PROMOTED TO SUNKEEPER, and AGAIN and RECORDS buttons](docs/gameover.png) | ![Hall of fame card: SUNKEEPER as the highest rank on this device, one run in a seven column table at 14 501 warmth, ring 11, 92 lamps, streak 112, 1:25, and STORED IN THIS BROWSER ONLY · NOTHING IS UPLOADED](docs/board.png) |

Every frame above is the game itself at 1280×800, captured headlessly — no mockups, no
promotional renders.

## Credits

Made by one person in Istanbul as [Upstate Interactive](https://engincanklmci.itch.io).

Development was AI-assisted: the file was written and iterated with an AI agent, and the tuning
decisions above came out of headless play tests rather than intuition. Direction, timing feel and
the final pass were human.

## Licence

MIT — see [LICENSE](LICENSE).
