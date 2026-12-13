/* Shoots the 5:4 hero frames the itch kit (../../../itch/kit/make-lamplight-cover.py) composites
   its cover, wide header, animated cover and "run" gallery tile from.

   Viewport is 1260x1000 at deviceScaleFactor 2, so every PNG is 2520x2000 — the cover's own 5:4
   ratio. That matters: a wide window screenshot has to be chopped until the ring leaves the frame,
   which is how a game cover turns into a screenshot of a window.

   The autopilot drives itself from the page's own requestAnimationFrame loop, so a screenshot
   taken between Node polls cannot stall the run and fake a worse score.

   OUT defaults to $TMPDIR/upstate/lp-cover3. Frames are named from the state actually on screen:
   <t>s_<tag>_r<ring>_lit<total>_on<lamps on ring>_x<combo>.png

     node tools/capture-cover.cjs
*/
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const OUT = process.env.OUT || path.join(process.env.TMPDIR || os.tmpdir(), 'upstate', 'lp-cover3');
const UDD = process.env.UDD || path.join(os.tmpdir(), 'lamplight-cover-chrome');
const SKEW = process.env.SKEW || '0.45';
const PORT = 9387;
const marks = (process.env.MARKS || '8,14,20,26,32,40,48').split(',').map(Number);
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${UDD}`, '--no-first-run', '--disable-gpu', '--mute-audio', 'about:blank'],
  { stdio: 'ignore' });

(async () => {
  let t = null;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
      t = await r.json();
      if (t.webSocketDebuggerUrl) break;
    } catch (e) {}
    await sleep(250);
  }
  if (!t) throw new Error('chrome bulunamadi');

  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(res => ws.addEventListener('open', res));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise(res => {
    const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    return r && r.result && r.result.result ? r.result.result.value : null;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1260, height: 1000, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: 'file://' + path.resolve(__dirname, '..', 'index.html') });
  await sleep(1600);

  const dims = await ev('JSON.stringify([canvas.width, canvas.height, innerWidth, innerHeight])');
  console.log('canvas/viewport', dims);

  await ev('window.__autoSkew = ' + SKEW + '; window.__game.start();' +
           '(function d(){ window.__autoTick(); requestAnimationFrame(d); })()');

  const shots = [];
  let prevRing = await ev('window.__probe().ring');
  const t0 = Date.now();
  for (const ms of marks) {
    await sleep(Math.max(0, ms * 1000 - (Date.now() - t0)));
    const p = JSON.parse(await ev('JSON.stringify(window.__probe())'));
    if (p.mode !== 'play') { console.log('run ended before', ms, 's — stopping'); break; }
    /* A frame is only worth keeping if the ring is actually full or nearly full: a lit count of 2
       out of 9 reads as a broken game, not as a lamp game mid-sweep. */
    let tag = 'sweep';
    if (p.lit > 0 && p.ring > prevRing) tag = 'ringup';
    else if (p.lit > 0) tag = 'lit';
    const name = `${ms}s_${tag}-r${p.ring}_lit${p.lit}_on${p.lamps}_x${p.combo}.png`;
    const s = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(s.result.data, 'base64'));
    shots.push({ name, ...p });
    console.log(name, JSON.stringify(p));
    prevRing = p.ring;
  }

  fs.writeFileSync(path.join(OUT, 'shots.json'), JSON.stringify(shots, null, 1) + '\n');
  console.log('OUT', OUT, shots.length, 'frames');

  chrome.kill();
  process.exit(0);
})().catch(e => { console.error('FAIL', e); chrome.kill(); process.exit(1); });
