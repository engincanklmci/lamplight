/* Captures the four 1280x800 frames used by docs/*.png and tools/build-docs.py.
   The autopilot drives every play frame; nothing is painted in by hand. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const OUT = process.env.OUT || path.resolve(__dirname, '..', 'docs', 'raw');
const UDD = process.env.UDD || path.join(os.tmpdir(), 'lamplight-docs-chrome');
const SKEW = process.env.SKEW || '0.45';
const PORT = 9386;
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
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
  const shot = async name => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(s.result.data, 'base64'));
    const p = JSON.parse(await ev('JSON.stringify(window.__probe ? window.__probe() : {})'));
    state.shots[name] = p;
    console.log(name, JSON.stringify(p));
  };

  const state = { skew: Number(SKEW), viewport: '1280x800', shots: {} };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'file://' + path.resolve(__dirname, '..', 'index.html') });
  await sleep(1600);

  await shot('01-menu.png');

  /* The autopilot is polled by the caller, so a Node-side screenshot would stall
     the run and fake a worse score. Drive it from the page's own frame loop and
     let the capture interrupt nothing. */
  await ev('window.__autoSkew = ' + SKEW + '; window.__game.start();' +
           '(function d(){ window.__autoTick(); requestAnimationFrame(d); })()');

  const marks = [[12000, '02-play.png'], [22000, '03-deep.png']];
  const t0 = Date.now();
  for (const [ms, name] of marks) {
    await sleep(Math.max(0, ms - (Date.now() - t0)));
    await shot(name);
  }

  for (let i = 0; i < 150; i++) {
    if (await ev('window.__probe().mode') === 'over') break;
    await sleep(200);
  }
  await sleep(700);
  await shot('04-over.png');

  /* The hall of fame reads as empty without history, so the docs frame is seeded with
     the run log a returning player would actually have accumulated. */
  await ev('(function(){' +
    'var sv = window.__game.save(), S = window.__game.state();' +
    'sv.best = 0; sv.scores = []; sv.deepest = 0; sv.mostLit = 0; sv.longestRun = 0;' +
    '[[5350,7,50,62,26],[3120,5,32,41,24],[1980,4,21,26,21],[1240,3,14,18,19],[640,2,8,11,15]].forEach(function(r){' +
    'S.score=r[0]; S.ring=r[1]; S.litTotal=r[2]; S.bestCombo=r[3]; S.elapsed=r[4]; window.__game.over(); });' +
    'window.__game.board("over"); return true; })()');
  await sleep(400);
  await shot('05-board.png');

  fs.writeFileSync(path.join(OUT, 'state.json'), JSON.stringify(state, null, 1) + '\n');

  chrome.kill();
  process.exit(0);
})().catch(e => { console.error('FAIL', e); chrome.kill(); process.exit(1); });
