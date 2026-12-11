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
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }); return r && r.result && r.result.result ? r.result.result.value : null; };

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
  }

  console.log('HATALAR:', errors.length ? errors.join(' ;; ') : 'yok');
  ws.close(); chrome.kill();
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); chrome.kill(); process.exit(1); });
