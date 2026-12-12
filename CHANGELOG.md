# Changelog

All notable changes to this project are documented in this file.
Sections follow Conventional Commit types; versions follow SemVer.

This file starts at 2026-12-12 — the releases before it are in the git history
(`270ccbc` rank ladder, `a71f977` real audio and HUD).

## Unreleased — 2026-12-13 — the easing pass

### Added

* `tools/test-difficulty.cjs` — the missing measurement. Until now every difficulty claim came from
  two bots: one that never misses and one that always misses. Neither is a player. The harness plays
  the shipped file over CDP with five aim profiles — `clean`, `h1`/`h2`/`h3` (aim skill .72/.50/.28,
  i.e. a newcomer who mostly aims near the lamp down to someone mashing at roughly the right tempo)
  and `early` — and turns the opening minute into a contract: first lamp inside 25 s, stage 1 cleared
  inside 60 s, never dead before a minute, `clean` must still *end*, and the masher must still score
  exactly zero. Records a per-lamp trace plus the run-end summary per profile into
  `$TMPDIR/lamplight-difficulty/`.

### Changed

* every number a first-time player meets moved into one `TUNE` block, because the old knobs were
  spread over four constants and two magic literals and no comment said which one was load-bearing.
  The window now floors at **0.44 rad** instead of 0.205 and loses 0.020/ring instead of 0.026, so a
  late ring stays pressable; the ring opens at `3 + ring` lamps rather than `4 + ring`; starting
  warmth is 32 s instead of 22; a miss costs 0.35 s instead of 0.55 and stutters for 0.24 s instead of
  0.30; `drainRate()` scales with **lamps on the ring** and ramps a 45-second warm-up out continuously
  (`0.70 → 1.00` of its own base, capped to `[0.55, 2.10]`) instead of the drain jumping when a
  hard-coded warm-up expires.
* `timeGain()` refunds the warmth the clock actually spent since the last hit — `owed = max(gap,
  S.sinceGain)` — capped at `refundCeil` 0.74 of it. A gap-derived refund over-paid at speed, which is
  the exact mistake the previous pass was written to fix: it made the reward depend on spacing while
  the cost depended on time. Below 1.0 that cap is what keeps every run mortal.
* the ring-up gift decays (`ringGift()`: 3 s at ring ≤ 8, then 3/(1 + 0.9·(ring−8))) and the pool is
  capped by `TIME_MAX_CEIL` 32. Both were needed: without them a clean run at ring 26 was alive at the
  150 s cap, i.e. the ladder, the ranks and the report all stopped meaning anything.
* new comeback bank: a miss deposits a token (max 5), a clean lamp redeems one, and the redeemed value
  is folded **inside** the `refundCeil` rather than stacked on top of it. `drawHud()` draws it as a
  dashed outline over the drain bar, so the debt is visible and walkable instead of compounding.

### Fixed

* `tools/capture-docs.cjs` published a fake hall of fame. The board frame was seeded with five
  invented runs (`[[5350,7,50,62,26], …]` written straight into `window.__game.save()`) because an
  empty table photographed badly, which made the README's "no mockups" line untrue and the screenshot
  a lie about what the game records. The frame now shows the one run the harness actually played, and
  the capture fails if the board's top row is not the run that just ended.
* `04-over.png` was a play frame. The wait for `mode === "over"` was 150 x 200 ms and the eased run
  outlives it, so the docs shipped a mid-run screenshot labelled "game over". The wait is 180 s and
  an over state that never arrives is now an error instead of a silent fallback.

### Verified

* `node tools/test-difficulty.cjs` — `FAILS: yok`, exit 0. `clean` over at ring 16, 162 lamps,
  x192 combo, 54 214 warmth, 85.6 s. `h1` over at ring 5 / 1 743 / 86.2 s, `h2` alive at the 90 s cap
  with ring 4 / 755, `h3` alive with ring 3 / 526. `early` over at ring 1 with 0 lamps and 0 warmth
  after 856 presses, in 15.8 s.
* `node tools/capture-docs.cjs && python3 tools/build-docs.py` — five frames from the shipping file.
  `04-over.png` now records `mode:"over"` at ring 11 / 14 501 warmth / 92 lamps, and `05-board.png`
  renders that one run and nothing else. The README alt texts were rewritten from `docs/raw/state.json`
  and checked against the images.
* `node tools/test-lamplight.cjs` — `AG_ISTEKLERI: 1 harici: 0`, `HATALAR: yok`, `KONSOL: temiz`,
  exit 0; the autopiloted run reaches ring 6 / 2 235 warmth and the over card renders it.
* `node tools/test-orientations.cjs` — seven viewports × five frames, `safe-area emulation: yes`,
  `HATALAR: yok`, exit 0 (this is the run that caught the rail overflow above; it failed first).
* `node tools/shots-viewports.cjs` — the five-viewport layout gate, `HATALAR: yok`, exit 0, and the
  board gap line still renders `1 149 to Sunkeeper` off a real stored run rather than a string.
* the landscape right rail could hang off the canvas. `comboX` was clamped to `W - padR` at its
  *centre*, which ignores that centred text extends half its width past that centre: at 1024x768 the
  ring line measured x 893.1–1036.3 against a 1024 px canvas (`CLIPPED` + `UNDER-INSET` in
  `test-orientations.cjs`). The rail now measures its widest label at its own font and clamps against
  that, so the ring line, the combo and the tier name all stay inside the canvas at every viewport.
* Against `HEAD` (44,267 bytes / 928 lines) the two passes together put the file at **53,019 bytes /
  1,061 lines**, gzip 14,422 → 17,903 bytes; the easing pass alone is the ~7 KB on top of the
  orientation pass's 45,947. The README quotes the new numbers.

## Unreleased — 2026-12-12 — the orientation pass

### Added

* `tools/test-orientations.cjs` — an orientation and safe-area gate over **seven** viewports
  (390×844, 844×390, 360×640, 640×360, 768×1024, 1024×768, 1440×900) with a real notch injected
  through `Emulation.setSafeAreaInsetsOverride`: 47 px sides and a 21 px home bar on the iPhone,
  24 px around the small Android. It fails with `SAFE-AREA-CSS` if `env()` does not resolve to what
  was injected, so the notch testing cannot silently degrade into nothing.
  Every `fillText`/`strokeText` the game issues is wrapped and pushed through the live transform
  matrix, so each HUD label is checked as a CSS-px box, and every frame is additionally decoded from
  its PNG in Node (chunk parse plus `inflateSync`, no image library) into an ink bounding box and a
  2 px edge-band ink count — geometry and pixels have to agree.
  640×360 and 768×1024 had never been opened by any harness before; `shots-viewports.cjs` still
  covers its own five.
* `shots/` on disk (git-ignored, 101 MB of harness frames — this repo ships one HTML file and should
  not carry a screenshot archive): `shots/orientations/` holds the passing frames, `shots/orientations-before/`
  and `shots/pump-check/` hold the failing ones this entry describes.

### Fixed

* the canvas HUD ignored the system bars. `drawHud()` clamped its bottom cluster against
  `H - pad` with a plain 16 px `pad`, but a phone held sideways puts 21–24 px of home bar there, so
  the drain bar and its caption landed underneath: `THE WARMTH RUNS OUT` measured y 367.6–374.1
  against a safe limit of 369 at 844×390, and 338.9–345.4 against 336 at 640×360. `resize()` now
  reads the four insets back from a throwaway probe element into `SAFE` — a canvas coordinate cannot
  carry `env(safe-area-inset-*)` — and the bottom clamps floor themselves on `SAFE.b`, the right rail
  on `SAFE.r`, the portrait score on `SAFE.t`. Tall viewports are untouched: the clamps only bite
  where the ring already reached the edge.
* the game-over and leaderboard cards scrolled on a sideways Android phone. `#over` overflowed its
  own `max-height` by 21 px at 640×360, which cut `itch.io · source` in half and put what remained
  of it at y 339–352, under the home bar. The short-landscape block now spends the vertical rhythm —
  `.rankline` 16→10, `.acts` 26→12, `#over .row` 14→10, `.cred` 14→10 with line-height 1.7→1.6,
  `.rule` 12→8, `.cta` 14→10, `.keys` 10→8, plus tighter `#board` table and record margins — so both
  cards fit their box with room to spare and the credit line clears the bar.
* the menu tagline was the smallest text in the game at 8.6 CSS px on a 360-wide phone, because
  `h1 span` was a bare `.30em` of an `h1` that a narrower media query had already shrunk to 28.8 px.
  It is `max(.30em, 10px)` now, and the short-landscape override got the same floor.

### Verified

* `node tools/test-orientations.cjs` — seven viewports × five frames (menu, play, tier, over, board):
  `HATALAR: yok`, exit 0. Smallest canvas font across every frame is 9 CSS px (the tier name and the
  warmth caption), smallest DOM text is 9 px (the board table header), `documentElement.scrollWidth`
  equals `clientWidth` at all seven sizes, the canvas covers 100 % of the viewport with the ring
  centred, and no label crosses a canvas edge or an inset band.
* `node tools/shots-viewports.cjs` — the existing five-viewport layout gate still passes: `HATALAR: yok`.
* File grew from 44,267 bytes / 928 lines to 45,947 bytes / 954 lines; gzip -9 went 14,411 → 15,040
  bytes (14.07 → 14.69 KB). The README quotes the new numbers.
