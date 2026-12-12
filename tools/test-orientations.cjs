/* LAMPLIGHT orientation gate: seven viewports, both ways round, with a notch faked on.
   A screenshot alone cannot prove a canvas label was not clipped — nothing visibly
   tells you a glyph was eaten by the edge. So this measures three things instead:

     1. every fillText/strokeText the game actually issues, resolved back to CSS
        pixels through the live CTM, then tested against the canvas box and the
        resolved safe-area insets;
     2. the DOM chrome's own boxes, for horizontal overflow and off-screen text;
     3. the pixels themselves (PNG decoded here, no dependencies) for where the ring
        really landed and how much of the screen the game uses.

     node tools/test-orientations.cjs
     ONLY=iphone-landscape,android-landscape node tools/test-orientations.cjs
*/
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const GAME = 'file://' + path.join(ROOT, 'index.html');
const OUT = process.env.OUT || path.join(ROOT, 'shots', 'orientations');
const UDD = process.env.UDD || path.join(process.env.TMPDIR || '/tmp', 'lamp-orient-chrome');
const PORT = 9411;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

/* deviceScaleFactor 2 everywhere: the game caps its backing store at DPR 2, so a 3x
   phone has to be proven at the store the game will actually allocate. */
const VIEWPORTS = [
  { name: 'iphone-portrait', w: 390, h: 844, mobile: true, touch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    insets: { top: 47, left: 0, right: 0, bottom: 34 } },
  { name: 'iphone-landscape', w: 844, h: 390, mobile: true, touch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    insets: { top: 0, left: 47, right: 47, bottom: 21 } },
  { name: 'android-portrait', w: 360, h: 640, mobile: true, touch: true,
    ua: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
    insets: { top: 24, left: 0, right: 0, bottom: 48 } },
  { name: 'android-landscape', w: 640, h: 360, mobile: true, touch: true,
    ua: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
    insets: { top: 0, left: 24, right: 24, bottom: 24 } },
  { name: 'tablet-portrait', w: 768, h: 1024, mobile: true, touch: true, ua: null, insets: null },
  { name: 'tablet-landscape', w: 1024, h: 768, mobile: true, touch: true, ua: null, insets: null },
  { name: 'desktop', w: 1440, h: 900, mobile: false, touch: false, ua: null, insets: null },
];

/* Installed before any page script runs. Pushes each glyph box through the live
   transformation matrix so the recorded rect is in CSS pixels — the only unit that
   means the same thing on a 1x laptop and a 3x phone. */
const RECORDER = `(function(){
  var P = CanvasRenderingContext2D.prototype;
  var of = P.fillText, os = P.strokeText;
  window.__labels = [];
  function box(ctx, text, x, y) {
    try {
      var cv = ctx.canvas;
      var cw = cv.clientWidth || cv.width, chh = cv.clientHeight || cv.height;
      var dpr = cv.width / (cw || 1);
      var m = ctx.getTransform();
      var mt = ctx.measureText(String(text));
      var asc = mt.actualBoundingBoxAscent, desc = mt.actualBoundingBoxDescent;
      var lef = mt.actualBoundingBoxLeft, rig = mt.actualBoundingBoxRight;
      if (!isFinite(asc) || !isFinite(desc) || !isFinite(lef) || !isFinite(rig)) {
        var mm = (ctx.font || '16px').match(/([0-9.]+)(px|em)/);
        var size = mm ? parseFloat(mm[1]) * (mm[2] === 'em' ? 16 : 1) : 16;
        var al = ctx.textAlign, bl = ctx.textBaseline;
        lef = al === 'center' ? mt.width / 2 : (al === 'right' || al === 'end') ? mt.width : 0;
        rig = lef + mt.width;
        asc = bl === 'top' ? 0 : bl === 'middle' ? size / 2 : size * 0.8;
        desc = bl === 'top' ? size : bl === 'middle' ? size / 2 : size * 0.25;
      }
      var pts = [[x - lef, y - asc], [x + rig, y - asc], [x - lef, y + desc], [x + rig, y + desc]];
      var X0 = 1e9, Y0 = 1e9, X1 = -1e9, Y1 = -1e9;
      for (var i = 0; i < 4; i++) {
        var px = m.a * pts[i][0] + m.c * pts[i][1] + m.e;
        var py = m.b * pts[i][0] + m.d * pts[i][1] + m.f;
        if (px < X0) X0 = px; if (px > X1) X1 = px;
        if (py < Y0) Y0 = py; if (py > Y1) Y1 = py;
      }
      /* The declared font size in CSS px, not the ink height: an uppercase label is
         shorter than its em box, and judging legibility on the ink would fail a
         perfectly readable 10px label. */
      var fm = (ctx.font || '16px').match(/([0-9.]+)(px|em)/);
      var fUser = fm ? parseFloat(fm[1]) * (fm[2] === 'em' ? 16 : 1) : 16;
      window.__labels.push({
        t: String(text).slice(0, 26),
        x0: +(X0 / dpr).toFixed(1), y0: +(Y0 / dpr).toFixed(1),
        x1: +(X1 / dpr).toFixed(1), y1: +(Y1 / dpr).toFixed(1),
        fpx: +(fUser * Math.abs(m.a) / dpr).toFixed(1),
        hpx: +((Y1 - Y0) / dpr).toFixed(1), wpx: +((X1 - X0) / dpr).toFixed(1)
      });
    } catch (e) { window.__labels.push({ t: String(text).slice(0, 26), err: String(e).slice(0, 60) }); }
  }
  P.fillText = function (t, x, y) { box(this, t, x, y); return of.apply(this, arguments); };
  P.strokeText = function (t, x, y) { box(this, t, x, y); return os.apply(this, arguments); };
})();`;

/* Ask the page what env(safe-area-inset-*) resolved to. Without this number there is no
   way to tell "the emulation did not apply" from "the CSS ignored the notch". */
const ENV_PROBE = `(function(){
  var d=document.createElement('div');
  d.style.cssText='position:fixed;top:0;left:0;width:0;height:0;pointer-events:none;'
    +'padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);'
    +'padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left);';
  document.body.appendChild(d);
  var c=getComputedStyle(d);
  var out={top:c.paddingTop,right:c.paddingRight,bottom:c.paddingBottom,left:c.paddingLeft};
  d.remove();
  return JSON.stringify(out);
})()`;

const GEOM = `(function(){
  var iw=innerWidth, ih=innerHeight, off=[];
  var els=[].slice.call(document.querySelectorAll('body *'));
  function tag(el){
    if(el.id) return '#'+el.id;
    if(typeof el.className==='string'&&el.className) return '.'+el.className.trim().split(/\\s+/)[0];
    return el.tagName.toLowerCase();
  }
  function shown(el){
    var c=getComputedStyle(el);
    if(c.display==='none'||c.visibility==='hidden'||+c.opacity===0) return false;
    var p=el, ok=true;
    while(p&&p!==document.body){var pc=getComputedStyle(p);
      if(pc.display==='none'||pc.visibility==='hidden'){ok=false;break;} p=p.parentElement;}
    return ok;
  }
  els.forEach(function(el){
    var t=(el.textContent||'').trim();
    if(!t||el.childElementCount||!shown(el)) return;
    var r=el.getBoundingClientRect();
    if(!r.width||!r.height) return;
    if(r.right>iw+0.5||r.left<-0.5||r.bottom>ih+0.5||r.top<-0.5)
      off.push(tag(el)+' L'+Math.round(r.left)+' R'+Math.round(r.right)+' T'+Math.round(r.top)+' B'+Math.round(r.bottom)+' "'+t.slice(0,16)+'"');
  });
  var mn=1e9, mnTag='';
  els.forEach(function(el){
    var t=(el.textContent||'').trim();
    if(!t||el.childElementCount||!shown(el)) return;
    var r=el.getBoundingClientRect(); if(!r.width||!r.height) return;
    var f=parseFloat(getComputedStyle(el).fontSize);
    if(f<mn){mn=f;mnTag=tag(el)+' "'+t.slice(0,14)+'"';}
  });
  var leaves=els.filter(function(el){
    var t=(el.textContent||'').trim();
    if(!t||el.childElementCount||!shown(el)) return false;
    var r=el.getBoundingClientRect(); return r.width>0&&r.height>0;
  }).map(function(el){
    var r=el.getBoundingClientRect();
    return { tag:tag(el), t:(el.textContent||'').trim().slice(0,18), l:Math.round(r.left),
             r:Math.round(r.right), tp:Math.round(r.top), b:Math.round(r.bottom),
             f:parseFloat(getComputedStyle(el).fontSize) };
  });
  var cv=document.getElementById('stage').getBoundingClientRect();
  var cards=[].slice.call(document.querySelectorAll('.card.show')).map(function(c){
    var r=c.getBoundingClientRect();
    return { id:c.id, l:Math.round(r.left), r:Math.round(r.right), t:Math.round(r.top), b:Math.round(r.bottom),
             ox:c.scrollWidth-c.clientWidth, oy:c.scrollHeight-c.clientHeight };
  });
  return JSON.stringify({
    iw:iw, ih:ih,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bodyOverflowX: document.body.scrollWidth - document.body.clientWidth,
    docW: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
    pageScrolls: document.documentElement.scrollHeight - ih,
    textOffscreen: off, minDomFont: mn===1e9?-1:+mn.toFixed(1), minDomEl: mnTag,
    leaves: leaves,
    canvas: [Math.round(cv.left),Math.round(cv.top),Math.round(cv.width),Math.round(cv.height)],
    offCenter: [Math.round(cv.left+cv.width/2-iw/2), Math.round(cv.top+cv.height/2-ih/2)],
    areaPct: Math.round(cv.width*cv.height/(iw*ih)*100),
    cards: cards
  });
})()`;

const LABELS = `(function(){
  var out=[], seen={};
  (window.__labels||[]).forEach(function(l){
    if(l.err){ out.push(l); return; }
    var k=l.t+'@'+l.x0+','+l.y0;
    if(seen[k]) return; seen[k]=1; out.push(l);
  });
  var cv=document.getElementById('stage');
  return JSON.stringify({ drawn:(window.__labels||[]).length, uniq:out.length,
    box:[cv.clientWidth, cv.clientHeight], labels: out });
})()`;

/* ---------- minimal PNG reader: Chrome writes 8-bit RGB/RGBA, non-interlaced ---------- */
function pngDecode(buf) {
  let o = 8, w = 0, h = 0, colorType = 6, interlace = 0; const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      if (data[8] !== 8) throw new Error('bit depth ' + data[8]); colorType = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (interlace !== 0) throw new Error('interlaced PNG');
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!ch) throw new Error('color type ' + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch;
  const out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const cur = out.subarray(y * stride, (y + 1) * stride);
    raw.copy(cur, 0, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      if (ft === 1) cur[i] = (cur[i] + a) & 255;
      else if (ft === 2) cur[i] = (cur[i] + b) & 255;
      else if (ft === 3) cur[i] = (cur[i] + ((a + b) >> 1)) & 255;
      else if (ft === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        cur[i] = (cur[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (ft !== 0) throw new Error('filter ' + ft);
    }
  }
  return { w, h, ch, data: out };
}

/* Two readings, both honest:
   - the bbox of everything that is not the dominant page colour (does the game fill
     the screen, does any ink actually touch the edge — a clipped glyph does);
   - the centroid of the bright pixels, which on a play frame IS the ring plus its
     numbers, so a field pushed into a corner shows up here. */
function pngStats(img) {
  const { w, h, ch, data } = img, counts = new Map();
  for (let i = 0; i < data.length; i += ch) {
    const k = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  let bg = 0, best = -1;
  counts.forEach((v, k) => { if (v > best) { best = v; bg = k; } });
  const br = (bg >> 16) & 255, bg2 = (bg >> 8) & 255, bb = bg & 255;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ink = 0;
  let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9, bsum = 0, bxs = 0, bys = 0;
  const edge = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * ch;
    const R = data[i], G = data[i + 1], B = data[i + 2];
    if (Math.abs(R - br) + Math.abs(G - bg2) + Math.abs(B - bb) > 30) {
      ink++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x < 2) edge[0]++; else if (x >= w - 2) edge[1]++;
      if (y < 2) edge[2]++; else if (y >= h - 2) edge[3]++;
    }
    if (0.299 * R + 0.587 * G + 0.114 * B > 150) {
      bsum++;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
      if (y < by0) by0 = y; if (y > by1) by1 = y;
      bxs += x; bys += y;
    }
  }
  return {
    dev: [w, h], bg: '#' + [br, bg2, bb].map(v => v.toString(16).padStart(2, '0')).join(''),
    inkPct: +(ink / (w * h) * 100).toFixed(1),
    inkBox: x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1],
    edgeInk: edge,
    brightPct: +(bsum / (w * h) * 100).toFixed(2),
    brightBox: bsum ? [bx0, by0, bx1 - bx0 + 1, by1 - by0 + 1] : null,
    brightOff: bsum ? [bxs / bsum - w / 2, bys / bsum - h / 2] : null
  };
}

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${UDD}`, '--no-first-run', '--disable-gpu', '--mute-audio',
  '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let t = null;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
      t = await r.json(); if (t.webSocketDebuggerUrl) break; } catch (e) {}
    await sleep(250);
  }
  if (!t) throw new Error('chrome bulunamadi');

  const errors = [], results = [];
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(res => ws.addEventListener('open', res));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', m2 => {
    const m = JSON.parse(m2.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push('EXC: ' + (d.exception && d.exception.description ? d.exception.description.split('\n')[0] : d.text));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 140));
    }
  });
  /* A CDP command that never answers must not park the whole run: every wait here is
     bounded, and a timeout is reported as a failure rather than swallowed. */
  const send = (method, params = {}, ms = 25000) => new Promise((res, rej) => {
    const i = ++id;
    const to = setTimeout(() => { pending.delete(i); rej(new Error('CDP timeout: ' + method)); }, ms);
    pending.set(i, r => { clearTimeout(to); res(r); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async expr => {
    let r;
    try { r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }); }
    catch (e) { errors.push('EVAL-TIMEOUT: ' + e.message + ' :: ' + expr.slice(0, 60)); return null; }
    const inner = r && r.result ? r.result : {};
    if (inner.exceptionDetails) {
      errors.push('EVAL: ' + (inner.exceptionDetails.exception
        ? (inner.exceptionDetails.exception.description || inner.exceptionDetails.exception.value || '').split('\n')[0]
        : inner.exceptionDetails.text));
      return null;
    }
    return inner.result ? inner.result.value : null;
  };
  /* Headless stops driving rAF when nothing forces a paint, so a bare double-raf await
     parks the run forever. Race it against a timer, the way shots-cafe.cjs already does. */
  const frames = () => send('Runtime.evaluate', {
    expression: 'Promise.race([new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r);});}),new Promise(function(r){setTimeout(r,1500);})])',
    awaitPromise: true, returnByValue: true });
  const shot = async file => {
    await send('Page.captureScreenshot', { format: 'jpeg', quality: 5 }).catch(() => {});
    await frames();
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(s.result.data, 'base64');
    fs.writeFileSync(path.join(OUT, file), buf);
    return pngStats(pngDecode(buf));
  };
  const clearLabels = () => ev('window.__labels = []; 1');
  /* The game only repaints from its own rAF chain, and headless parks that chain until
     something demands a frame. A bare double-raf wait therefore reads zero recorded labels
     and silently turns the geometry asserts into no-ops — a PASS that proves nothing. Forcing
     a few cheap captures is what actually pumps the loop. */
  const pump = async () => {
    for (let i = 0; i < 3; i++) {
      await send('Page.captureScreenshot', { format: 'jpeg', quality: 1 }).catch(() => {});
      await frames();
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER });

  let insetSupport = 'yes';
  const setInsets = async insets => {
    const r = await send('Emulation.setSafeAreaInsetsOverride',
      { insets: insets || { top: 0, left: 0, right: 0, bottom: 0 } });
    if (r && r.error) insetSupport = 'UNSUPPORTED: ' + r.error.message;
  };

  const only = process.env.ONLY ? process.env.ONLY.split(',').map(s => s.trim()) : null;
  const minFontFloor = 9; /* CSS px; lamplight's own fs() floors its smallest label at 9 */

  for (const v of VIEWPORTS) {
    if (only && !only.includes(v.name)) continue;
    const fail = [];
    const rep = { vp: v.name, size: v.w + 'x' + v.h, frames: {}, notes: [] };

    await send('Emulation.setTouchEmulationEnabled', { enabled: v.touch, maxTouchPoints: v.touch ? 5 : 1 });
    await send('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: 2, mobile: v.mobile });
    await send('Network.setUserAgentOverride', { userAgent: v.ua ||
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' });
    await setInsets(v.insets);
    await send('Page.navigate', { url: GAME });
    await sleep(1500);

    const env = JSON.parse(await ev(ENV_PROBE) || '{}');
    rep.notes.push('env()=' + ['top', 'right', 'bottom', 'left'].map(k => k[0] + ':' + (env[k] || '0')).join(' '));
    if (v.insets && v.insets.top) {
      const got = parseFloat(env.top) || 0;
      if (Math.abs(got - v.insets.top) > 1) fail.push(`SAFE-AREA-CSS: set ${v.insets.top}px top, env(safe-area-inset-top) resolved ${got}px`);
    }
    const sb = parseFloat(env.bottom) || 0, sl = parseFloat(env.left) || 0, srt = parseFloat(env.right) || 0;

    /* One gate, applied to every frame of every viewport. */
    const check = (tag, g, L, px, field) => {
      /* The screenshot is in device pixels; every other number here is CSS px. Divide
         before comparing or a 2x phone reads as twice as mis-centred as it is. */
      const sc = px.dev[0] / (g.iw || px.dev[0]);
      const rec = { shotPx: px.dev.join('x'), bg: px.bg, inkPct: px.inkPct,
        inkBoxCss: px.inkBox && px.inkBox.map(n => Math.round(n / sc)), edgeInkPx: px.edgeInk };
      if (g.overflowX !== 0) fail.push(`OVERFLOW-X ${tag}: documentElement scrollWidth ${g.docW[0]} vs clientWidth ${g.docW[1]}`);
      if (g.bodyOverflowX) fail.push(`BODY-OVERFLOW-X ${tag}: ${g.bodyOverflowX}px`);
      if (g.pageScrolls > 0) fail.push(`PAGE-SCROLLS ${tag}: +${g.pageScrolls}px`);
      if ((g.textOffscreen || []).length) fail.push(`TEXT-OFFSCREEN ${tag}: ${g.textOffscreen.join(' , ')}`);
      if (g.minDomFont >= 0 && g.minDomFont < minFontFloor) fail.push(`TINY-DOM ${tag}: ${g.minDomFont}px on ${g.minDomEl}`);

      const [cw, ch] = L.box || [0, 0];
      if (field && !(L.labels || []).length) fail.push(`NO-LABELS ${tag}: the recorder captured zero fillText calls, so the canvas text/inset asserts did not run for this frame`);
      const cut = (L.labels || []).filter(l => !l.err && (l.x0 < -0.5 || l.y0 < -0.5 || l.x1 > cw + 0.5 || l.y1 > ch + 0.5));
      if (cut.length) fail.push(`CLIPPED ${tag}: ` + cut.slice(0, 5).map(l => `"${l.t}" box[${l.x0},${l.y0}..${l.x1},${l.y1}] vs canvas ${cw}x${ch}`).join(' | '));
      const bad = (L.labels || []).filter(l => l.err);
      if (bad.length) fail.push(`LABEL-PROBE ${tag}: ${bad[0].err}`);

      /* Notch and home bar: a label drawn inside the band is unreadable on the device,
         and env(safe-area-inset-*) is the only thing that keeps it out. */
      const top = sb || 0, I = v.insets || { top: 0, left: 0, right: 0, bottom: 0 };
      const sTop = Math.max(I.top, parseFloat(env.top) || 0);
      const sBot = Math.max(I.bottom, sb), sL = Math.max(I.left, sl), sR = Math.max(I.right, srt);
      /* DOM chrome first: the top bar and the card text are what a notch eats. */
      const badDom = (g.leaves || []).filter(l =>
        l.tp < sTop - 0.5 || l.b > (g.ih || v.h) - sBot + 0.5 || l.l < sL - 0.5 || l.r > (g.iw || v.w) - sR + 0.5);
      if (badDom.length) fail.push(`DOM-UNDER-INSET ${tag}: ` + badDom.slice(0, 5).map(l =>
        `${l.tag} "${l.t}" [${l.l},${l.tp}..${l.r},${l.b}] vs safe [${Math.round(sL)},${Math.round(sTop)}..${Math.round((g.iw || v.w) - sR)},${Math.round((g.ih || v.h) - sBot)}]`).join(' | '));
      const eaten = (L.labels || []).filter(l => !l.err &&
        (l.y0 < sTop - 0.5 || l.y1 > ch - sBot + 0.5 || l.x0 < sL - 0.5 || l.x1 > cw - sR + 0.5));
      if (eaten.length) fail.push(`UNDER-INSET ${tag}: ` + eaten.slice(0, 5).map(l =>
        `"${l.t}" box[${l.x0},${l.y0}..${l.x1},${l.y1}] vs safe [${sL},${sTop}..${Math.round(cw - sR)},${Math.round(ch - sBot)}]`).join(' | '));

      const sizes = (L.labels || []).filter(l => !l.err && l.fpx > 0).map(l => l.fpx);
      if (sizes.length) {
        rec.smallestFont = +Math.min.apply(null, sizes).toFixed(1);
        rec.smallestInk = +Math.min.apply(null, (L.labels || []).filter(l => !l.err).map(l => l.hpx)).toFixed(1);
        rec.labels = L.uniq;
        if (rec.smallestFont < minFontFloor) fail.push(`TINY ${tag}: smallest drawn label ${rec.smallestFont}px CSS`);
      }
      if (field) {
        const b = px.brightBox && px.brightBox.map(n => n / sc);
        const o = px.brightOff && px.brightOff.map(n => Math.round(n / sc));
        rec.canvas = g.canvas; rec.canvasOffCenter = g.offCenter; rec.canvasAreaPct = g.areaPct;
        rec.brightBoxCss = b && b.map(n => Math.round(n)); rec.brightOffCss = o;
        rec.shortEdge = Math.min(g.iw, g.ih);
        if (g.offCenter[0] !== 0 || g.offCenter[1] !== 0) fail.push(`CANVAS-OFF-CENTER ${tag}: ${g.offCenter[0]},${g.offCenter[1]} px`);
        /* The score is drawn at the ring centre, so its measured box centre is the
           field's centre in CSS pixels. The brightness centroid is not a usable proxy:
           a flare trail parked at the bottom of the ring drags it tens of pixels. */
        const sc0 = (L.labels || []).filter(l => !l.err && /^[\d\s]+$/.test(l.t))[0];
        if (sc0) {
          rec.fieldCentre = [Math.round((sc0.x0 + sc0.x1) / 2), Math.round((sc0.y0 + sc0.y1) / 2)];
          if (Math.abs((sc0.x0 + sc0.x1) / 2 - g.iw / 2) > 2) {
            fail.push(`FIELD-OFF-CENTER ${tag}: ring centre measured at x ${rec.fieldCentre[0]}, viewport centre ${g.iw / 2}`);
          }
        }
        /* Uses the available area, or shrunk into a corner? The drawn content has to
           span a real fraction of the short edge. */
        if (b && Math.max(b[2], b[3]) < rec.shortEdge * 0.55) {
          fail.push(`TINY-FIELD ${tag}: drawn content only ${Math.round(b[2])}x${Math.round(b[3])} CSS px against a ${rec.shortEdge}px short edge (canvas ${g.areaPct}% of viewport)`);
        }
      }
      rep.frames[tag] = rec;
    };

    const l0 = JSON.parse(await ev(LABELS) || '{}');
    const gm = JSON.parse(await ev(GEOM) || '{}');
    const pm = await shot(`${v.name}-menu.png`);
    check('menu', gm, l0, pm, false);
    const mc = (gm.cards || []).find(c => c.id === 'menu') || {};
    rep.notes.push('menuCard top=' + mc.t + ' bottom=' + mc.b + ' of ' + v.h);
    /* The menu is the first thing a player sees; if it scrolls, the call to action is
       below the fold on a sideways phone. */
    if (mc.ox > 0 || mc.oy > 0) fail.push(`MENU-CARD-SCROLL ${v.name}: ${mc.ox}x${mc.oy}`);
    if (mc.b > v.h - 2 || mc.t < 2) fail.push(`MENU-CARD ${v.name}: box top ${mc.t} bottom ${mc.b} in ${v.h}`);

    await clearLabels();
    await ev('window.__autoSkew = 0.45; window.__game.start()');
    const t0 = Date.now();
    while (Date.now() - t0 < 14000) {
      const r = await ev('(function(){ window.__autoTick(); var p = window.__probe(); return p && p.combo; })()');
      if (r >= 34) break;
      await sleep(16);
    }
    const gp = JSON.parse(await ev(GEOM) || '{}');
    const pp = await shot(`${v.name}-play.png`);
    await pump();
    const lPlay = JSON.parse(await ev(LABELS) || '{}');
    check('play', gp, lPlay, pp, true);

    /* Pin the worst case the HUD can ever be: tier 5 is the longest word (LAMPLIGHT) at
       the largest combo size, on a 13-lamp ring. Geometry, not gameplay. */
    await clearLabels();
    await ev(`(function(){
      var S = window.__game.state();
      S.score = 6940; S.combo = 57; S.bestCombo = 57; S.ring = 9; S.litTotal = 59;
      S.tier = 5; S.tierPulse = 0.3; S.tierHold = 1.4; S.timeLeft = S.timeMax * 0.55;
      for (var i = 0; i < S.lamps.length; i++) { S.lamps[i].on = i % 3 !== 0; S.lamps[i].pop = 0; }
      return S.lamps.length;
    })()`);
    const gt = JSON.parse(await ev(GEOM) || '{}');
    const pt = await shot(`${v.name}-tier.png`);
    await pump();
    const lTier = JSON.parse(await ev(LABELS) || '{}');
    check('tier', gt, lTier, pt, true);
    rep.notes.push('tierLabels=' + JSON.stringify((lTier.labels || []).map(l => l.t + ':' + l.fpx + 'px')));
    rep.notes.push('R=' + await ev(`(function(){
      var W=innerWidth,H=innerHeight,U=Math.min(W,H),LAND=W>=H*1.12;
      var R=Math.min(U*(LAND?0.38:0.36),U*0.42);
      return Math.round(R)+'px of short edge '+U+'/LAND='+LAND;})()`));

    await clearLabels();
    await ev(`(function(){
      var S = window.__game.state(), sv = window.__game.save();
      sv.best = 0; sv.scores = []; sv.deepest = 0; sv.mostLit = 0; sv.longestRun = 0;
      S.score = 6940; S.ring = 9; S.litTotal = 59; S.bestCombo = 57; S.elapsed = 88;
      window.__game.over();
    })()`);
    await sleep(260);
    const go = JSON.parse(await ev(GEOM) || '{}');
    const po = await shot(`${v.name}-over.png`);
    await pump();
    check('over', go, JSON.parse(await ev(LABELS) || '{}'), po, false);
    const oc = (go.cards || []).find(c => c.id === 'over') || {};
    if (oc.b > v.h - 2 || oc.t < 2) fail.push(`OVER-CARD ${v.name}: box top ${oc.t} bottom ${oc.b} in ${v.h}`);
    if (oc.ox > 0 || oc.oy > 0) fail.push(`OVER-CARD-SCROLL ${v.name}: ${oc.ox}x${oc.oy}`);

    await clearLabels();
    await ev(`document.getElementById('overBoard').click()`);
    await sleep(260);
    const gb = JSON.parse(await ev(GEOM) || '{}');
    const pb = await shot(`${v.name}-board.png`);
    check('board', gb, JSON.parse(await ev(LABELS) || '{}'), pb, false);
    const bc = (gb.cards || []).find(c => c.id === 'board') || {};
    if (bc.ox > 0) fail.push(`BOARD-CARD-X ${v.name}: table is ${bc.ox}px wider than the card`);
    if (bc.oy > 0) fail.push(`BOARD-CARD-Y ${v.name}: card scrolls ${bc.oy}px`);
    if (bc.r > v.w + 0.5 || bc.l < -0.5) fail.push(`BOARD-CARD-W ${v.name}: ${bc.l}..${bc.r} in ${v.w}`);
    if (bc.b > v.h - 2 || bc.t < 2) fail.push(`BOARD-CARD-V ${v.name}: box top ${bc.t} bottom ${bc.b} in ${v.h}`);
    /* The date column is the one that has always been the first to fall off. */
    rep.notes.push('boardCard=' + JSON.stringify(bc) + ' rows=' +
      await ev('document.querySelectorAll("#boardRows tr").length'));

    rep.status = fail.length ? 'FAIL' : 'PASS';
    rep.fail = fail;
    results.push(rep);
    errors.push(...fail.map(f => v.name + ' ' + f));
    console.log('==== ' + v.name + ' ' + v.w + 'x' + v.h + ' -> ' + rep.status);
    rep.notes.forEach(n => console.log('   · ' + n));
    for (const k of Object.keys(rep.frames)) console.log('   ' + k.padEnd(6) + ' ' + JSON.stringify(rep.frames[k]));
    fail.forEach(f => console.log('   !! ' + f));
  }

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ insetSupport, results }, null, 1));
  console.log('\nsafe-area emulation: ' + insetSupport);
  console.log('screenshots: ' + OUT);
  console.log('HATALAR: ' + (errors.length ? errors.join('\n  ') : 'yok'));
  ws.close(); chrome.kill();
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error('FAIL', e); chrome.kill(); process.exit(1); });
