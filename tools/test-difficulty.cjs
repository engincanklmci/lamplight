/* Difficulty harness: plays the shipped file with three aim profiles and reports what
   each one actually reaches. The README quotes these rows, so they are the contract
   the tuning pass has to satisfy — not a comment claiming a number.

   Profiles (window.__autoAim):
     clean    presses inside the hit window every time  -> the skilled ceiling
     human    presses at a random offset in [-1.4, 1.4] * win -> a sloppy first-timer
     early    presses past the window (SKEW-style)      -> the masher that must not win

   Usage:
     node tools/test-difficulty.cjs
     PROFILES=clean,human DUR=60 node tools/test-difficulty.cjs
*/
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const OUT = process.env.OUT || (require('os').tmpdir() + '/lamplight-difficulty');
const UDD = process.env.UDD || (require('os').tmpdir() + '/lamplight-diff-chrome');
const PORT = Number(process.env.PORT || 9384);
const FILE = 'file://' + path.resolve(__dirname, '..', 'index.html');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE_SPEC = (process.env.PROFILES || 'clean,h1,h2,h3,early').split(',').filter(Boolean);
/* h1..h3 are the same sloppy bot with different aim quality: h1 is a cautious newcomer who
   mostly lands near the lamp, h3 is someone mashing at roughly the right tempo. */
const SKILL = { h1: .72, h2: .50, h3: .28 };
function profName(x){ return x.startsWith('h') ? 'human' : x; }
const DUR = Number(process.env.DUR || 75);          // seconds of autopilot per profile
const RUNS = Number(process.env.RUNS || 1);         // repeats per profile
const CAP = Number(process.env.CAP || 200);         // safety cap on run length (s)

fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${UDD}`, '--no-first-run', '--disable-gpu', '--mute-audio', 'about:blank'],
  { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* Installed once per page. Drives the game from its own requestAnimationFrame loop so the
   bot is never stalled by a Node round-trip, and records the first-60-second trace the
   opening claims are made from. */
const BOOTSTRAP = `(function(){
  var S = window.__game.state();
  window.__prof = 'clean';
  window.__trace = [];
  window.__runDone = null;
  window.__seed = 1;
  window.__rnd = function(){ window.__seed = (window.__seed * 1103515245 + 12345) & 0x7fffffff; return window.__seed / 0x7fffffff; };
  window.__startRun = function(prof, seed){
    window.__prof = prof; window.__seed = seed; window.__trace = []; window.__runDone = null;
    window.__lastLit = 0; window.__want = null; window.__presses = 0; window.__draws = 0; window.__goodAims = 0;
    window.__game.start();
  };
  /* angDist wraps to [-PI, PI], and the flare sweeps d from -PI up through 0 (the hit) to +PI.
     So an approach BEGINS at a large negative d and ENDS at a large positive one: draw the aim
     once, while d is still deeply negative, then hold it. "human" aims within the window about
     half the time and outside it about half, which is the sloppy first-timer. */
  var ARM = Math.PI * 0.95;
  function press(){
    var st = window.__game.state();
    if (st.lamps.length === 0) return;
    var d = window.__angDist(st.angle, window.__lampAngle(st.primed));
    var win = window.__winFor();
    var p = window.__prof;
    if (p === 'clean') {
      if (Math.abs(d) < win * 0.45) { window.__presses++; window.__game.tap(); }
      return;
    }
    if (p === 'early') {
      if (d > win * 1.15) { window.__presses++; window.__game.tap(); }   // only once the lamp is behind it
      return;
    }
    if (window.__want === null) {
      /* Aim on EVERY approach. skill spreads the aim around the centre: the offset is drawn
         from [-spread, spread] * win, so skill .5 lands inside the window about half the time
         and skill .9 mostly misses. This is what a real first minute looks like. */
      if (d < -ARM) {
        var spread = (1 - (window.__skill === undefined ? .5 : window.__skill)) * 2.4 + .35;
        window.__want = (window.__rnd() * 2 - 1) * spread * win;
        window.__draws++;
      }
    } else if (d >= window.__want) {
      window.__presses++; window.__game.tap();
      if (Math.abs(window.__want) <= win) window.__goodAims++;
      window.__want = null;
    }
  }
  var last = performance.now();
  function tick(now){
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (window.__mode() === 'play'){
      var st = window.__game.state();
      press();
      var p = window.__probe();
      p.time = Math.round((st.elapsed || 0) * 10) / 10;
      if (p.lit !== window.__lastLit){
        window.__lastLit = p.lit;
        window.__trace.push({ t: p.time, ring: p.ring, lit: p.lit, score: p.score, tl: Math.round(p.timeLeft * 10) / 10 });
      }
    } else if (window.__mode() === 'over' && !window.__runDone) {
      var q = window.__probe();
      q.time = Math.round((window.__game.state().elapsed || 0) * 10) / 10;
      window.__runDone = { mode:'over', ring:q.ring, score:q.score, lit:q.lit, combo:q.combo, time:q.time, presses:window.__presses, draws:window.__draws, goodAims:window.__goodAims, trace:window.__trace.slice() };
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})()`;

/* The game keeps its maths inside an IIFE, so the bot needs the same helpers. Rebuilt here
   from the exposed state rather than poking private closures. */
const HELPERS = `(function(){
  window.__mode = function(){ return window.__game.mode(); };
  window.__lampAngle = function(i){ var n = window.__game.state().lamps.length; return -Math.PI/2 + i * (Math.PI*2/n); };
  window.__angDist = function(a,b){ var d=(a-b)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2; return d; };
  window.__winFor = function(){ return window.__probe().win; };
  return true;
})()`;

(async () => {
  let t;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }); t = await r.json(); if (t.webSocketDebuggerUrl) break; } catch (e) {}
    await sleep(250);
  }
  if (!t) throw new Error('chrome bulunamadi');

  const errors = [];
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(res => ws.addEventListener('open', res));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push('EXC: ' + (d.exception && d.exception.description ? d.exception.description.split('\n')[0] : d.text));
    }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
      errors.push('CONSOLE: ' + m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 160));
    }
  });
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (r && r.result && r.result.exceptionDetails) throw new Error('EVAL: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    return r && r.result && r.result.result ? r.result.result.value : null;
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: FILE });
  await sleep(1500);
  await ev(HELPERS);
  await ev(BOOTSTRAP);

  const tune = await ev('window.__game.tune ? JSON.stringify(window.__game.tune()) : null');
  console.log('TUNE:', tune);

  const results = {};
  for (const prof of PROFILE_SPEC) {
    results[prof] = [];
    for (let r = 0; r < RUNS; r++) {
      await ev(`window.__skill = ${SKILL[prof] === undefined ? 'undefined' : SKILL[prof]}; window.__startRun(${JSON.stringify(profName(prof))}, ${1000 + r * 7919})`);
      const t0 = Date.now();
      let done = null;
      while (Date.now() - t0 < CAP * 1000) {
        done = await ev('window.__runDone ? JSON.stringify(window.__runDone) : null');
        if (done) break;
        if (Date.now() - t0 > DUR * 1000) break;
        await sleep(50);
      }
      const live = JSON.parse(await ev('(function(){ var p = window.__probe(); p.time = Math.round(window.__game.state().elapsed * 10) / 10; return JSON.stringify(p); })()'));
      const rec = done ? JSON.parse(done) : Object.assign(JSON.parse(await ev('JSON.stringify(window.__runDone || {})')) || {}, live, { truncated: true, trace: JSON.parse(await ev('JSON.stringify(window.__trace)')) });
      rec.profile = prof;
      results[prof].push(rec);
      const first = rec.trace.filter(x => x.t <= 60);
      const reached = first.length ? first[first.length - 1] : null;
      console.log(`${prof.padEnd(6)} run${r}  ${rec.mode.padEnd(4)} ring ${rec.ring}  lamps ${rec.lit}  bestCombo x${rec.combo}  warmth ${rec.score}  presses ${rec.presses ?? '-'} hits ${rec.goodAims ?? '-'}/${rec.draws ?? '-'}  t=${rec.time}s${rec.truncated ? ' (still alive at cap)' : ''}`);
      console.log(`       first60: ${reached ? 'ring ' + reached.ring + ', ' + reached.lit + ' lamps, ' + reached.score + ' warmth, ' + reached.tl + 's left @ ' + reached.t + 's' : 'no lamp lit in 60 s'}`);
      fs.writeFileSync(path.join(OUT, `${prof}-${r}.json`), JSON.stringify(rec, null, 1));
    }
  }

  /* Contract checks against the collected runs. Before the tuning pass lands, `tune` does
     not exist yet, so only the play rows are reported and no assertion can fire. */
  const fails = [];
  const tn = tune ? JSON.parse(tune) : null;
  if (!tn) console.log('NOTE: window.__game.tune() is not exposed yet — contract checks skipped');
  else {
    if (!(tn.windowFloor > 0)) fails.push('NO-WINDOW-FLOOR: tune.windowFloor must be > 0');
    if (!(tn.timeFloor > 0)) fails.push('NO-TIME-FLOOR: tune.timeFloor must be > 0');
    if (!(tn.warmupSeconds > 0)) fails.push('NO-WARMUP: tune.warmupSeconds must be > 0');
    if (!(tn.missPenalty > 0)) fails.push('MISS-PENALTY-READ: tune.missPenalty missing');
  }

  /* Bars for the three aim profiles, measured on the shipping build rather than guessed:
     h1 (.72 aim) lights its first lamp at 5.7 s and clears stage 1 at 21 s, h2 (.50) at 9.7 s /
     30.7 s, h3 (.28, a player who is barely aiming) at 19 s / 48.4 s, and all three are still
     alive at 80 s. The limits below sit outside those numbers so run variance cannot flip them,
     and they are the promise the opening makes: something lights in the first seconds, and the
     first stage is a slow climb rather than a verdict. */
  const human = [].concat(results.h1 || [], results.h2 || [], results.h3 || []);
  if (tn) for (const h of human) {
    if (h.ring < 2) fails.push(`FIRST-STAGE-DEATH ${h.profile} reached ring ${h.ring} only`);
    const first = h.trace[0];
    if (!first) fails.push(`HUMAN-NO-PROGRESS ${h.profile}: no lamp lit at all`);
    else if (first.t > 25) fails.push(`HUMAN-FIRST-LAMP ${h.profile}: first lamp only at ${first.t}s`);
    const r2 = h.trace.find(x => x.ring >= 2);
    if (!r2) fails.push(`HUMAN-SLOW ${h.profile}: never cleared stage 1`);
    else if (r2.t > 60) fails.push(`HUMAN-SLOW ${h.profile}: stage 1 cleared at ${r2.t}s`);
    if (h.mode === 'over' && h.time < 60) fails.push(`HUMAN-EARLY-DEATH ${h.profile}: over at ${h.time}s`);
  }
  const early = results.early || [];
  const cleanR = results.clean || [];
  for (const e of early) if (e.score > 0) fails.push(`MASHER-SCORES early profile scored ${e.score}`);
  if (tn) for (const c of cleanR) {
    if (c.ring < 3) fails.push(`CLEAN-TOO-HARD clean bot died at ring ${c.ring}`);
    /* The ceiling is part of the contract: perfect play must still END, or the ladder and the
       ranks stop meaning anything. */
    if (c.mode !== 'over') fails.push(`CEILING-LOST clean bot never died (ring ${c.ring})`);
  }

  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ tune: tn, results }, null, 1));
  console.log('\nFAILS: ' + (fails.length ? fails.join('\n  ') : 'yok'));
  console.log('screenshots/json: ' + OUT);
  ws.close(); chrome.kill();
  process.exit(fails.length || errors.length ? 1 : 0);
})().catch(e => { console.error('FAIL', e); chrome.kill(); process.exit(1); });
