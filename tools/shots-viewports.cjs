const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const OUT = process.env.OUT || '/tmp/upstate/lamp-viewports';
const UDD = '/tmp/upstate/lamp-vp-chrome';
const PORT = 9387;
fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${UDD}`, '--no-first-run', '--disable-gpu', '--mute-audio', 'about:blank'],
  { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GAME = 'file://' + path.resolve(__dirname, '..', 'index.html');

const VIEWPORTS = [
  { name: 'phone-portrait', w: 390, h: 844, mobile: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  { name: 'phone-landscape', w: 844, h: 390, mobile: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  { name: 'phone-small', w: 360, h: 640, mobile: true, ua: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
  { name: 'tablet-landscape', w: 1024, h: 768, mobile: false, ua: null },
  { name: 'desktop', w: 1440, h: 900, mobile: false, ua: null },
];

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
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 140));
    }
  });
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  /* An injected expression that throws comes back as exceptionDetails with no value,
     which otherwise reads as "the probe returned nothing" and hides the real failure. */
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    const inner = r && r.result ? r.result : {};
    if (inner.exceptionDetails) {
      const e = inner.exceptionDetails;
      errors.push('EVAL: ' + (e.exception ? (e.exception.description || e.exception.value || '').split('\n')[0] : e.text));
      return null;
    }
    return inner.result ? inner.result.value : null;
  };

  await send('Page.enable'); await send('Runtime.enable');

  for (const vp of VIEWPORTS) {
    await send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: vp.mobile });
    if (vp.ua) await send('Network.setUserAgentOverride', { userAgent: vp.ua });
    await send('Page.navigate', { url: GAME });
    await sleep(1500);

    // menu card
    await send('Page.captureScreenshot', { format: 'png' }).then(s =>
      fs.writeFileSync(`${OUT}/${vp.name}-menu.png`, Buffer.from(s.result.data, 'base64')));

    const menuFit = await ev(`(function(){
      var c=document.querySelector('#menu .card')||document.getElementById('menu');
      var r=c.getBoundingClientRect();
      return JSON.stringify({top:Math.round(r.top),bottom:Math.round(r.bottom),
        vh:window.innerHeight, vw:window.innerWidth,
        scrollable:c.scrollHeight>c.clientHeight+1,
        offTop:r.top<0, offBottom:r.bottom>window.innerHeight+1});
    })()`);

    const M = JSON.parse(menuFit || '{}');
    if (M.scrollable || M.offTop || M.offBottom) errors.push(vp.name + ' MENU-FIT: ' + menuFit);

    await ev('window.__autoSkew = 0.45; window.__game.start()');
    // drive to a milestone tier
    const t0 = Date.now(); let peak = null;
    while (Date.now() - t0 < 14000) {
      const r = await ev(`(function(){ window.__autoTick(); return window.__probe(); })()`);
      if (r) { if (!peak || r.combo > peak.combo) peak = r; if (r.combo >= 34) break; }
      await sleep(16);
    }
    await sleep(120);
    await send('Page.captureScreenshot', { format: 'png' }).then(s =>
      fs.writeFileSync(`${OUT}/${vp.name}-play.png`, Buffer.from(s.result.data, 'base64')));

    // Layout probe: pin the HUD to a representative high tier so the milestone
    // label is on screen in every orientation, even where 14 s of autopilot
    // cannot reach it. This checks geometry, not gameplay.
    await ev(`(function(){
      var S = window.__game.state();
      S.score = 4851; S.combo = 45; S.bestCombo = 45; S.ring = 6; S.litTotal = 35;
      S.tier = 4; S.tierPulse = 0.9; S.tierHold = 1.4;
      S.timeLeft = S.timeMax * 0.16;
      for (var i = 0; i < S.lamps.length; i++) { S.lamps[i].on = i % 3 !== 0; S.lamps[i].pop = 0; }
      return true;
    })()`);
    await sleep(200);
    await send('Page.captureScreenshot', { format: 'png' }).then(sh =>
      fs.writeFileSync(`${OUT}/${vp.name}-tier.png`, Buffer.from(sh.result.data, 'base64')));

    // where did the HUD text actually land?
    const hud = await ev(`(function(){
      var S=window.__game.state(); var U=Math.min(innerWidth,innerHeight);
      var R=Math.min(innerWidth,innerHeight)*(innerWidth>=innerHeight*1.12?0.38:0.36);
      if(R>Math.min(innerWidth,innerHeight)*0.42)R=Math.min(innerWidth,innerHeight)*0.42;
      return JSON.stringify({combo:S.combo,tier:S.tier,ring:S.ring,score:S.score,
        R:Math.round(R),U:Math.round(U),land:innerWidth>=innerHeight*1.12});
    })()`);
    console.log(vp.name.padEnd(16), 'menu', menuFit, '| play', hud);

    /* The board has to be the product of a real run. The profile is shared across
       viewports, so the ledger is reset first: otherwise every assertion below
       measures whichever run count the previous viewport happened to leave behind. */
    await ev(`(function(){
      var S = window.__game.state(), sv = window.__game.save();
      sv.best = 0; sv.scores = []; sv.deepest = 0; sv.mostLit = 0; sv.longestRun = 0;
      S.score = 4851; S.ring = 6; S.litTotal = 35; S.bestCombo = 45; S.elapsed = 61;
      window.__game.over();
    })()`);
    await sleep(220);
    await send('Page.captureScreenshot', { format: 'png' }).then(sh =>
      fs.writeFileSync(`${OUT}/${vp.name}-over.png`, Buffer.from(sh.result.data, 'base64')));
    const ov = await ev(`JSON.stringify({
      shown: document.getElementById('over').classList.contains('show'),
      rank: (document.getElementById('overRank').textContent || '').trim(),
      note: (document.getElementById('bestNote').textContent || '').trim(),
      noteOn: document.getElementById('bestNote').classList.contains('show')
    })`);

    await ev(`document.getElementById('overBoard').click()`);
    await sleep(220);
    await send('Page.captureScreenshot', { format: 'png' }).then(sh =>
      fs.writeFileSync(`${OUT}/${vp.name}-board.png`, Buffer.from(sh.result.data, 'base64')));
    const bd = await ev(`(function(){
      var c = document.getElementById('board'), r = c.getBoundingClientRect();
      var stored = (JSON.parse(localStorage.getItem('lamplight.v2') || '{}').scores || []);
      return JSON.stringify({
        shown: c.classList.contains('show'),
        rows: document.querySelectorAll('#boardRows tr').length,
        cols: document.querySelectorAll('#board .tbl th').length,
        cells: (document.querySelector('#boardRows tr') || {}).childElementCount || 0,
        rank: (document.getElementById('boardRank').textContent || '').trim(),
        gap: (document.getElementById('boardGap').textContent || '').trim(),
        stored: stored.length, run: stored[0] || null,
        offBottom: Math.round(r.bottom - innerHeight), offTop: Math.round(-r.top),
        scrolls: document.documentElement.scrollHeight - window.innerHeight,
        cardX: c.scrollWidth - c.clientWidth, cardY: c.scrollHeight - c.clientHeight
      });
    })()`);
    console.log(vp.name.padEnd(16), 'over', ov, '| board', bd);
    const O = JSON.parse(ov || '{}'), B = JSON.parse(bd || '{}');
    if (!O.shown || O.rank !== 'Beacon') errors.push(vp.name + ' RANK: ' + ov);
    if (!O.noteOn || !/promoted/i.test(O.note)) errors.push(vp.name + ' PROMOTE: ' + ov);
    if (!B.shown || B.rows !== 1 || B.cols !== 7 || B.cells !== 7) errors.push(vp.name + ' BOARD: ' + bd);
    if (B.stored !== 1 || !B.run || B.run.t !== 61 || B.run.ring !== 6) errors.push(vp.name + ' STORE: ' + bd);
    if (B.rank !== 'Beacon' || B.gap !== '1 149 to Sunkeeper') errors.push(vp.name + ' GAP: ' + bd);
    if (B.offBottom > 1 || B.offTop > 1 || B.scrolls > 1) errors.push(vp.name + ' FIT: ' + bd);
    if (B.cardX > 0 || B.cardY > 0) errors.push(vp.name + ' CARD-OVERFLOW: ' + bd);

    /* Mid-ladder is the state a player actually lives in: two runs, a rank that is not
       the top one, a gap to close and a record strip. The single-run case above proves
       none of that wiring. */
    await ev(`(function(){
      var sv = window.__game.save(), S = window.__game.state();
      sv.best = 0; sv.scores = []; sv.deepest = 0; sv.mostLit = 0; sv.longestRun = 0;
      S.score = 850; S.ring = 3; S.litTotal = 12; S.bestCombo = 14; S.elapsed = 28; window.__game.over();
      S.score = 1500; S.ring = 4; S.litTotal = 19; S.bestCombo = 22; S.elapsed = 44; window.__game.over();
      window.__game.board('over');
    })()`);
    await sleep(220);
    const bd2 = await ev(`(function(){
      return JSON.stringify({
        rows: document.querySelectorAll('#boardRows tr').length,
        rank: (document.getElementById('boardRank').textContent || '').trim(),
        gap: (document.getElementById('boardGap').textContent || '').trim(),
        rec: (document.getElementById('boardRec').textContent || '').trim(),
        top: (document.querySelector('#boardRows tr') || {}).textContent || ''
      });
    })()`);
    await ev(`document.getElementById('boardBack').click()`);
    await sleep(160);
    const back = await ev(`(function(){ return JSON.stringify({
      board: document.getElementById('board').classList.contains('show'),
      over: document.getElementById('over').classList.contains('show'),
      mode: window.__game.mode()
    }); })()`);
    console.log(vp.name.padEnd(16), 'board2', bd2, '| back', back);
    const C = JSON.parse(bd2 || '{}'), K = JSON.parse(back || '{}');
    if (C.rows !== 2 || C.rank !== 'Lantern' || C.gap !== '500 to Hearth') errors.push(vp.name + ' LADDER: ' + bd2);
    if (!/deepest ring 4/.test(C.rec) || !/0:44/.test(C.top)) errors.push(vp.name + ' RECORDS: ' + bd2);
    if (K.board || !K.over || K.mode !== 'over') errors.push(vp.name + ' BACK: ' + back);
  }

  console.log('HATALAR:', errors.length ? errors.join(' ;; ') : 'yok');
  ws.close(); chrome.kill();
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); chrome.kill(); process.exit(1); });
