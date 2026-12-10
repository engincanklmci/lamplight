const fs = require('fs');
const { spawn } = require('child_process');

const OUT = process.env.OUT || require('os').tmpdir() + '/lamplight-shots';
const UDD = process.env.UDD || (require('os').tmpdir() + '/lamplight-chrome');
const PORT = 9381;
fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${UDD}`, '--no-first-run', '--disable-gpu', '--mute-audio', 'about:blank'],
  { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let t;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }); t = await r.json(); if (t.webSocketDebuggerUrl) break; } catch (e) {}
    await sleep(250);
  }
  if (!t) throw new Error('chrome bulunamadi');

  const errors = [], logs = [];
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
      logs.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 160));
    }
  });
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'file://' + require('path').resolve(__dirname, '..', 'index.html') });
  await sleep(1800);

  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }); return r && r.result && r.result.result ? r.result.result.value : null; };

  const boot = await ev(`(function(){ return [typeof window.__game, typeof window.__probe, typeof window.__autoTick, document.getElementById('stage')?document.getElementById('stage').width:0].join('|'); })()`);
  console.log('BOOT:', boot);
  if (!String(boot).startsWith('object|function|function')) throw new Error('oyun yuklenmedi: ' + boot);

  // menu visible?
  const menu = await ev(`(function(){ var m=document.getElementById('menu'); return m.className + '/' + getComputedStyle(m).opacity; })()`);
  console.log('MENU:', menu);

  await ev('window.__autoSkew = ' + (process.env.SKEW || '0.45') + '; window.__game.start()');
  await sleep(300);
  const p0 = await ev(`JSON.stringify(window.__probe())`);
  console.log('PROBE0:', p0);

  // autopilot loop: 26 s of real time
  const marks = [];
  const t0 = Date.now();
  const want = [4000, 12000, 21000];
  while (Date.now() - t0 < 26000) {
    const r = await ev(`(function(){ window.__autoTick(); return window.__probe(); })()`);
    if (r && (r.score > 0)) marks.push({ t: Date.now() - t0, ...r });
    if (want.length && (Date.now() - t0) > want[0]) {
      const ms = want.shift();
      const sh = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(`${OUT}/play-${ms}.png`, Buffer.from(sh.result.data, 'base64'));
      console.log('SHOT@' + ms + ':', JSON.stringify(r));
    }
    await sleep(16);
  }
  const last = marks[marks.length - 1] || null;
  console.log('SAMPLES:', marks.length);
  console.log('LAST:', JSON.stringify(last));

  // let it drain to game over
  let over = null;
  for (let i = 0; i < 120; i++) {
    over = await ev(`(function(){ return window.__probe().mode; })()`);
    if (over === 'over') break;
    await sleep(200);
  }
  console.log('MODE_SONU:', over);
  const overUI = await ev(`(function(){ var o=document.getElementById('over'); return [o.className, document.getElementById('finalScore').textContent, document.getElementById('finalRing').textContent, document.getElementById('finalLit').textContent, document.getElementById('finalBest').textContent].join(' | '); })()`);
  console.log('OVER_UI:', overUI);
  const s = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(OUT + '/over.png', Buffer.from(s.result.data, 'base64'));

  // network isolation proof: count outgoing requests after reload
  const seen = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Network.requestWillBeSent') seen.push(m.params.request.url);
  });
  await send('Network.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2500);
  const external = seen.filter(u => !u.startsWith('file://') && !u.startsWith('data:'));
  console.log('AG_ISTEKLERI:', seen.length, 'harici:', external.length, external.slice(0, 5).join(','));
  console.log('HATALAR:', errors.length ? errors.join('\n  ') : 'yok');
  console.log('KONSOL:', logs.length ? logs.join('\n  ') : 'temiz');

  chrome.kill(); process.exit(0);
})().catch(e => { console.error('FAIL', e); chrome.kill(); process.exit(1); });
