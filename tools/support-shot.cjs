/* LAMPLIGHT support kartının gerçek kanıtı: menüden açılıyor, çift dilli, itch.io'ya gidiyor,
   360/390/844x390/1440'da taşmıyor, dokunma hedefi >=44px, Back ve Escape menüye döndürüyor,
   ve hiçbir ağ isteği yapmıyor. Headless Chrome + CDP; her iddia burada ölçülür, README'de değil.
   node tools/support-shot.cjs   (PORT=9473; 9471/9472 dolu, 9473 çalınıysa kendi boş portunu alır) */
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const FILE = path.join(__dirname, '..', 'index.html');
const URL = 'file://' + FILE;
const BASE_PORT = +(process.env.PORT || 9473);
const OUT = process.env.OUT || path.join(__dirname, '..', 'shots', 'support');
const UDD = path.join(os.tmpdir(), 'lamsup-chrome');
const SLUG = 'lamplight';
const ITCH = 'https://engincanklmci.itch.io/' + SLUG;
const WANT = (process.env.VPS || 'phone-360,phone-390,phone-land,desktop').split(',');

fs.rmSync(UDD, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].find(p => fs.existsSync(p));
if (!CHROME) { console.error('Chrome bulunamadı'); process.exit(2); }

const wait = ms => new Promise(r => setTimeout(r, ms));
const F = [];
const ok = (c, label, extra) => { if (!c) F.push(label + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); };
const listening = p => {
  try { cp.execSync(`lsof -nP -iTCP:${p} -sTCP:LISTEN`, { stdio: 'pipe' }); return true; } catch (e) { return false; }
};

/* A sibling harness can already own 9473. Attaching to someone else's Chrome reads that page
   instead of this one — which is a false pass, not a false fail — so the port is only taken
   once the page in it is proven to be this file. */
async function attach() {
  for (let port = BASE_PORT; port < BASE_PORT + 12; port++) {
    if (listening(port)) continue;
    const chrome = cp.spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`,
      `--user-data-dir=${UDD}`, '--no-first-run', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
    let url = null;
    for (let i = 0; i < 120; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
        const t = await r.json();
        url = t.webSocketDebuggerUrl;              /* the page endpoint; /json/version is the browser one */
        if (url) break;
      } catch (e) {}
      await wait(250);
    }
    if (!url) { chrome.kill(); continue; }
    const ws = new WebSocket(url);
    try { await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); }); }
    catch (e) { chrome.kill(); continue; }

    let id = 0;
    const pending = new Map();
    const external = [];
    const jsErrors = [];
    ws.addEventListener('message', e => {
      const m = JSON.parse(e.data);
      if (m.method === 'Network.requestWillBeSent') {
        const u = m.params.request.url;
        if (!/^(file|data|devtools|chrome):/.test(u)) external.push(u);
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        jsErrors.push(String((d.exception || {}).description || d.text || '').split('\n')[0]);
      }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    });
    const send = (method, params = {}, ms = 20000) => new Promise(res => {
      const i = ++id;
      const to = setTimeout(() => { if (pending.has(i)) { pending.delete(i); res({ __timeout: true }); } }, ms);
      pending.set(i, m => { clearTimeout(to); if (m.error) console.log('CDP', method, JSON.stringify(m.error)); res(m); });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    const ev = async expr => {
      const r = await send('Runtime.evaluate', {
        expression: '(function(){try{' + expr + '}catch(e){return JSON.stringify({__err:String(e.message||e)})}})()',
        returnByValue: true, awaitPromise: true });
      if (r.__timeout) return { __err: 'evaluate timed out' };
      const inner = r.result || {};
      if (inner.exceptionDetails) return { __err: String((inner.exceptionDetails.exception || {}).description || '').split('\n')[0] };
      const v = inner.result ? inner.result.value : null;
      try { return JSON.parse(v); } catch (e) { return v; }
    };
    const shot = async name => {
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      if (r.result && r.result.data) fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
    };
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
    /* A headless page reports visibilityState "hidden" and Chrome then refuses to advance CSS
       transitions, so a card that fades correctly for a real player reads as frozen here.
       Focus emulation gives the page a ticking timeline. */
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.setWebLifecycleState', { state: 'active' });
    await send('Page.navigate', { url: URL });
    await send('Page.bringToFront');
    await wait(900);
    const here = await ev("return location.href;");
    if (typeof here !== 'string' || here.indexOf(FILE) < 0) {
      console.log('port ' + port + ' başka bir tarayıcıya ait (' + here + '), deneniyor');
      ws.close(); chrome.kill(); continue;
    }
    console.log('CDP portu: ' + port);
    return { chrome, ws, send, ev, shot, external, jsErrors, port };
  }
  throw new Error('kendi Chrome hedefi bulunamadı (' + BASE_PORT + '..' + (BASE_PORT + 11) + ' dolu)');
}

(async () => {
  const H = await attach();
  const { send, ev, shot, external, jsErrors } = H;

  const VPS = {
    'phone-360': [360, 640, 2], 'phone-390': [390, 844, 3],
    'phone-land': [844, 390, 3], 'tablet': [1024, 768, 2], 'desktop': [1440, 900, 1],
  };
  const rows = [];

  /* The cards cross-fade over 340ms; a headless compositor does not always advance that clock on
     wall time, so every painted-state check polls instead of trusting one fixed delay. */
  const settle = async (sel, want, tries) => {
    for (let i = 0; i < (tries || 20); i++) {
      /* getComputedStyle hands back "1"/"0"; ev() parses that into a number, so compare as text. */
      const got = await ev("return String(getComputedStyle(document.querySelector('" + sel + "')).opacity);");
      if (String(got) === String(want)) return true;
      await wait(100);
    }
    return false;
  };

  for (const name of WANT) {
    const [w, h, dpr] = VPS[name];
    const touch = dpr > 1;
    const MIN = touch ? 44 : 28;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: touch });
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    await send('Page.navigate', { url: URL });
    await send('Page.bringToFront');
    await wait(1100);
    await ev('try{localStorage.clear()}catch(e){}');
    await send('Page.navigate', { url: URL });
    await send('Page.bringToFront');
    await wait(1200);
    /* The host locale can be Turkish and the card auto-detects it: pin EN so the screenshots and
       the EN/TR comparison below mean what their names say. */
    await ev("window.__game.lang('en')");
    const mine = await ev("return location.href.indexOf('" + FILE + "') >= 0 && typeof window.__game.copy === 'function';");
    ok(mine === true, name + ': hedef sayfa bu dosya değil', mine);
    if (mine !== true) { rows.push({ vp: name, error: 'wrong page target' }); continue; }

    /* The entry point lives in the menu's own action row, with its siblings' classes. */
    const btn = await ev(`
      var b=document.getElementById('supportBtn');
      if(!b) return JSON.stringify({btn:false});
      var r=b.getBoundingClientRect();
      var sib=document.getElementById('menuBoard');
      return JSON.stringify({btn:true,label:b.textContent.trim(),w:Math.round(r.width),h:Math.round(r.height),
        inMenu:!!b.closest('#menu'), inActs:!!b.closest('.acts'),
        sameClasses:sib ? b.className===sib.className : null, cls:b.className,
        ovfX:Math.max(0,document.documentElement.scrollWidth-window.innerWidth),
        menuScroll:(function(){var m=document.getElementById('menu');return m.scrollHeight>m.clientHeight+1})()});`);
    ok(btn && btn.btn, name + ': menüde Support butonu yok', btn);
    ok(btn && btn.inMenu, name + ': Support butonu menü kartının dışında', btn);
    ok(btn && btn.inActs, name + ': Support butonu aksiyon satırının (.acts) içinde değil', btn);
    ok(btn && btn.sameClasses === true, name + ': Support butonu kardeşleriyle aynı sınıfları taşımıyor', btn && btn.cls);
    ok(btn && btn.h >= MIN, name + ': Support butonu dokunma hedefinin altında', btn && btn.h);
    ok(btn && btn.ovfX === 0, name + ': buton eklendikten sonra menüde yatay taşma', btn && btn.ovfX);
    ok(btn && !btn.menuScroll, name + ': buton eklendikten sonra menü kartı kendi içinde kaydırıyor', btn);

    await ev("document.getElementById('supportBtn').click();");   /* a real DOM click on the control */
    await settle('#support', '1');
    const open = await ev(`
      var c=document.getElementById('support'), a=document.getElementById('supLink');
      if(!c||!a) return JSON.stringify({__err:'kart yok'});
      var de=document.documentElement, cr=c.getBoundingClientRect();
      var els=c.querySelectorAll('a,button'); var min=1e9, labels=[];
      for(var i=0;i<els.length;i++){ var r=els[i].getBoundingClientRect();
        if(r.width&&r.height) min=Math.min(min,Math.round(Math.min(r.width,r.height)));
        labels.push(els[i].tagName+':'+els[i].textContent.trim()); }
      var cs=getComputedStyle(c);
      var others=['menu','over','board','paused'].filter(function(i){
        var n=document.getElementById(i); return n && !n.classList.contains('hide'); });
      return JSON.stringify({
        mode:window.__game.mode(),
        visible:cs.display!=='none' && !c.classList.contains('hide') && c.classList.contains('show'),
        op:cs.opacity,
        menuHidden:document.getElementById('menu').classList.contains('hide'),
        otherCards:others,
        title:document.getElementById('supTitle').textContent.trim(),
        body:document.getElementById('supBody').textContent.trim(),
        note:document.getElementById('supNote').textContent.trim(),
        back:document.getElementById('supBack').textContent.trim(),
        href:a.getAttribute('href'), target:a.getAttribute('target'), rel:a.getAttribute('rel'),
        linkText:a.textContent.trim(), isAnchor:a.tagName==='A',
        srcLike:(a.getAttribute('src')||a.getAttribute('srcset')||a.getAttribute('poster'))||null,
        ovfX:Math.max(0,de.scrollWidth-window.innerWidth),
        fits:cr.top>=-1 && cr.bottom<=window.innerHeight+1,
        top:Math.round(cr.top), bottom:Math.round(cr.bottom), innerH:window.innerHeight,
        cardScrolls:c.scrollHeight>c.clientHeight+1, scrollH:c.scrollHeight, clientH:c.clientHeight,
        minTap:min===1e9?0:min, labels:labels,
        linkH:Math.round(a.getBoundingClientRect().height),
        backH:Math.round(document.getElementById('supBack').getBoundingClientRect().height),
        urlInAttr:!!document.querySelector('[src*="itch.io"],[srcset*="itch.io"],[poster*="itch.io"],[data-src*="itch.io"],[action*="itch.io"]')
      });`);
    ok(open && !open.__err, name + ': kart okunamadı', open);
    if (!open || open.__err) { rows.push({ vp: name, error: open }); continue; }

    ok(open.visible, name + ': Support kartı görünmüyor', open.mode);
    ok(open.mode === 'support', name + ': MODE support değil', open.mode);
    ok(open.otherCards.length === 0, name + ': Support açıkken başka bir kart da görünüyor', open.otherCards);
    ok(open.menuHidden, name + ': kart açılınca menü kapanmadı');
    ok(open.isAnchor, name + ': bağış bağlantısı <a> değil (src tuzağı)', open.linkText);
    ok(!open.srcLike && !open.urlInAttr, name + ': itch.io adresi bir kaynak niteliğinde', [open.srcLike, open.urlInAttr]);
    ok(open.href === ITCH, name + ': href yanlış', open.href);
    ok(open.target === '_blank', name + ': target=_blank değil', open.target);
    ok(/noopener/.test(open.rel || '') && /noreferrer/.test(open.rel || ''), name + ': rel noopener noreferrer eksik', open.rel);
    ok(open.ovfX === 0, name + ': yatay taşma', open.ovfX);
    ok(open.fits, name + ': kart ekrandan taşıyor', [open.top, open.bottom, open.innerH]);
    ok(!open.cardScrolls, name + ': kart içinde kendi kaydırma çubuğu', [open.scrollH, open.clientH]);
    ok(open.minTap >= MIN, name + ': kart içi dokunma hedefi 44px altı', open.minTap);
    ok(open.linkH >= MIN, name + ': bağlantı yüksekliği 44px altı', open.linkH);
    ok(open.backH >= MIN, name + ': Back yüksekliği 44px altı', open.backH);
    ok(open.body.length > 60, name + ': bağış metni boş', open.body);
    ok(!!open.title && !!open.note, name + ': başlık veya altnot boş');
    ok(/itch\.io/i.test(open.linkText), name + ': bağlantı metninde itch.io geçmiyor', open.linkText);
    ok(/LAMPLIGHT/.test(open.body), name + ': gövde metni oyunun adını taşımıyor', open.body);

    await shot(name + '-support-en');

    /* The card is painted, not templated: switching language while it is on screen has to move the
       copy under the player's eyes, without closing and reopening it. */
    const lang = await ev(`
      var before={title:document.getElementById('supTitle').textContent.trim(),
        body:document.getElementById('supBody').textContent.trim(),
        note:document.getElementById('supNote').textContent.trim(),
        link:document.getElementById('supLink').textContent.trim(),
        label:document.getElementById('supportBtn').textContent.trim()};
      var modeBefore=window.__game.mode();
      window.__game.lang('tr');
      var tr={mode:window.__game.mode(),
        stillOpen:!document.getElementById('support').classList.contains('hide'),
        title:document.getElementById('supTitle').textContent.trim(),
        body:document.getElementById('supBody').textContent.trim(),
        note:document.getElementById('supNote').textContent.trim(),
        back:document.getElementById('supBack').textContent.trim(),
        link:document.getElementById('supLink').textContent.trim(),
        label:document.getElementById('supportBtn').textContent.trim(),
        cred:document.getElementById('menuCred').textContent.trim(),
        cardLang:document.getElementById('support').lang,
        htmlLang:document.documentElement.lang,
        brandLang:(document.querySelector('#supLink [lang]')||{}).lang||null,
        href:document.getElementById('supLink').getAttribute('href')};
      var de=document.documentElement, cr=document.getElementById('support').getBoundingClientRect();
      tr.ovfX=Math.max(0,de.scrollWidth-window.innerWidth);
      tr.fits=cr.top>=-1&&cr.bottom<=window.innerHeight+1;
      tr.cardScrolls=document.getElementById('support').scrollHeight>document.getElementById('support').clientHeight+1;
      var els=document.getElementById('support').querySelectorAll('a,button'), min=1e9;
      for(var i=0;i<els.length;i++){ var r=els[i].getBoundingClientRect();
        if(r.width&&r.height) min=Math.min(min,Math.round(Math.min(r.width,r.height))); }
      tr.minTap=min===1e9?0:min;
      window.__game.lang('en');
      var en={title:document.getElementById('supTitle').textContent.trim(),
        body:document.getElementById('supBody').textContent.trim(),
        note:document.getElementById('supNote').textContent.trim(),
        link:document.getElementById('supLink').textContent.trim(),
        label:document.getElementById('supportBtn').textContent.trim(),
        cred:document.getElementById('menuCred').textContent.trim()};
      return JSON.stringify({before:before,modeBefore:modeBefore,tr:tr,en:en});`);
    ok(lang && lang.tr && !lang.__err, name + ': dil okunamadı', lang);
    if (lang && lang.tr) {
      ok(lang.modeBefore === 'support' && lang.tr.mode === 'support' && lang.tr.stillOpen,
        name + ': dil değişince kart kapandı', [lang.modeBefore, lang.tr.mode]);
      ok(lang.tr.title !== lang.before.title && lang.tr.body !== lang.before.body &&
         lang.tr.link !== lang.before.link && lang.tr.note !== lang.before.note,
        name + ': dil değişince kart boyanmadı', ['title', 'body', 'link', 'note']
          .filter(k => lang.tr[k] === lang.before[k]));
      ok(lang.tr.title !== lang.en.title && lang.tr.body !== lang.en.body &&
         lang.tr.link !== lang.en.link && lang.tr.note !== lang.en.note &&
         lang.tr.label !== lang.en.label && lang.tr.cred !== lang.en.cred,
        name + ': EN ve TR eş anlamlı görünmüyor',
        ['title', 'body', 'link', 'note', 'label', 'cred'].filter(k => lang.tr[k] === lang.en[k]));
      ok(!!lang.tr.title && !!lang.tr.body && !!lang.tr.link && !!lang.tr.note && !!lang.tr.back,
        name + ': TR kartta boş alan');
      ok(/Destek/i.test(lang.tr.label), name + ': TR buton etiketi yanlış', lang.tr.label);
      ok(/itch/i.test(lang.tr.link), name + ': TR bağlantı metninde itch yok', lang.tr.link);
      ok(/itch/i.test(lang.tr.body), name + ': TR gövde metninde itch.io geçmiyor');
      ok(/LAMPLIGHT/.test(lang.tr.body), name + ': TR gövde metni oyunun adını taşımıyor');
      ok(lang.tr.href === ITCH, name + ': TR href değişti', lang.tr.href);
      ok(lang.tr.cardLang === 'tr', name + ': kart TR dilini taşımıyor', lang.tr.cardLang);
      ok(lang.tr.htmlLang === 'en', name + ': html langı değişti (marka adları Türkçe büyük harfe döner)', lang.tr.htmlLang);
      ok(lang.tr.brandLang === 'en', name + ': bağlantıdaki itch.io adı korumasız', lang.tr.brandLang);
      ok(lang.tr.ovfX === 0, name + ': TR kartta yatay taşma', lang.tr.ovfX);
      ok(lang.tr.fits, name + ': TR kart ekrandan taşıyor');
      ok(!lang.tr.cardScrolls, name + ': TR kart kendi içinde kaydırıyor');
      ok(lang.tr.minTap >= MIN, name + ': TR kartta dokunma hedefi 44px altı', lang.tr.minTap);
      if (name !== 'desktop') {
        await ev("window.__game.lang('tr')");
        await wait(220);
        await shot(name + '-support-tr');
        await ev("window.__game.lang('en')");
        await wait(220);
      }
    }

    /* Both dictionaries, every key, both ways. */
    const dict = await ev(`
      var C=window.__game.copy();
      var ek=Object.keys(C.en), tk=Object.keys(C.tr);
      var onlyEn=ek.filter(function(k){return tk.indexOf(k)<0});
      var onlyTr=tk.filter(function(k){return ek.indexOf(k)<0});
      var same=ek.filter(function(k){return typeof C.en[k]==='string' && C.en[k]===C.tr[k]});
      var empty=ek.filter(function(k){return !C.en[k] || !C.tr[k]});
      return JSON.stringify({onlyEn:onlyEn,onlyTr:onlyTr,same:same,empty:empty,n:ek.length});`);
    ok(dict && !dict.__err, name + ': sözlük okunamadı', dict);
    if (dict && !dict.__err) {
      ok(dict.onlyEn.length === 0, name + ': yalnızca EN olan anahtar', dict.onlyEn);
      ok(dict.onlyTr.length === 0, name + ': yalnızca TR olan anahtar', dict.onlyTr);
      ok(dict.same.length === 0, name + ': EN ve TR değeri aynı', dict.same);
      ok(dict.empty.length === 0, name + ': sözlükte boş değer', dict.empty);
    }

    const back = await ev(`
      document.getElementById('supBack').click();
      return JSON.stringify({mode:window.__game.mode(),
        menu:!document.getElementById('menu').classList.contains('hide'),
        hidden:document.getElementById('support').classList.contains('hide')});`);
    ok(back && back.mode === 'menu' && back.menu && back.hidden, name + ': Back menüye döndürmüyor', back);

    const esc = await ev(`
      document.getElementById('supportBtn').click();
      dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      return JSON.stringify({mode:window.__game.mode(),
        hidden:document.getElementById('support').classList.contains('hide'),
        menu:!document.getElementById('menu').classList.contains('hide')});`);
    ok(esc && esc.mode === 'menu' && esc.hidden && esc.menu, name + ': Escape kartı kapatmıyor', esc);

    /* The keyboard has to reach the link itself: the window key handler must not eat Space/Enter
       while the anchor holds focus, otherwise the tip is a dead button for a keyboard player. */
    const kb = await ev(`
      document.getElementById('supportBtn').click();
      var a=document.getElementById('supLink'), blocked=false;
      var guard=function(e){ if(e.defaultPrevented) blocked=true; };
      document.addEventListener('keydown', guard, true);
      a.focus();
      var ev1=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true});
      a.dispatchEvent(ev1);
      var ev2=new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true});
      a.dispatchEvent(ev2);
      var focused=document.activeElement && document.activeElement.id;
      document.removeEventListener('keydown', guard, true);
      var mode=window.__game.mode();
      document.getElementById('supBack').click();
      return JSON.stringify({focused:focused, enterBlocked:ev1.defaultPrevented, spaceBlocked:ev2.defaultPrevented,
        guardBlocked:blocked, mode:mode});`);
    ok(kb && kb.focused === 'supLink' && !kb.enterBlocked && !kb.spaceBlocked && !kb.guardBlocked,
      name + ': klavye bağlantıyı açamıyor (Space/Enter yeniyor)', kb);

    /* No two cards at once, whichever way the player arrives. */
    const play = await ev(`
      document.getElementById('supportBtn').click();
      document.getElementById('startBtn').click();
      return JSON.stringify({mode:window.__game.mode(),
        supportHidden:document.getElementById('support').classList.contains('hide'),
        menuHidden:document.getElementById('menu').classList.contains('hide')});`);
    ok(play && play.mode === 'play' && play.supportHidden && play.menuHidden,
      name + ': Support açıkken oyunu başlatınca kart kapanmadı', play);
    const board = await ev(`
      window.__game.over();
      document.getElementById('overBoard').click();
      return JSON.stringify({mode:window.__game.mode(),
        supportHidden:document.getElementById('support').classList.contains('hide')});`);
    ok(board && board.mode === 'board' && board.supportHidden, name + ': skor tablosunda Support kartı sarkıyor', board);
    await ev("document.getElementById('boardBack').click();");
    await wait(400);

    /* The path a player actually walks: run, game over, records, menu — the Support call has to
       still be there and still open. A card only alive on a cold load is a mockup. */
    const fromMode = await ev("return window.__game.mode();");
    await ev("document.getElementById('supportBtn').click();");
    await settle('#support', '1');
    const openedMode = await ev("return window.__game.mode();");
    await ev("document.getElementById('supBack').click();");
    const afterRun = { from: fromMode, opened: openedMode, back: await ev("return window.__game.mode();") };
    ok(afterRun && afterRun.opened === 'support' && afterRun.back === 'menu',
      name + ': bir turdan sonra Support açılamadı', afterRun);

    const settled = await settle('#support', '0', 25) && await settle('#menu', '1', 25);
    const painted = await ev(`
      var s=document.getElementById('support'), m=document.getElementById('menu');
      return JSON.stringify({mode:window.__game.mode(), sup:getComputedStyle(s).opacity,
        supCls:s.className, menu:getComputedStyle(m).opacity, menuCls:m.className,
        vis:document.visibilityState});`);
    ok(settled && painted.sup === '0' && painted.menu === '1' && painted.mode === 'menu',
      name + ': menüye dönüş boyanmış durumda kapalı kalmadı', painted);
    await shot(name + '-support-menu');
    rows.push({ vp: name, minTap: open.minTap, linkH: open.linkH, ovfX: open.ovfX, fits: open.fits,
      cardH: open.clientH, href: open.href, en: btn && btn.label, tr: lang && lang.tr && lang.tr.label,
      painted: painted.sup + '/' + painted.menu });
  }

  /* static-source guarantees, independent of any viewport */
  const src = fs.readFileSync(FILE, 'utf8');
  const inSrc = (src.match(/(?:^|[\s(])(?:src|srcset|poster|data-src|action)\s*=\s*["'][^"']*itch\.io/gim) || []);
  ok(inSrc.length === 0, 'bağış bağlantısı bir kaynak niteliğinde duruyor (ağ isteği açar)', inSrc.slice(0, 3));
  const total = (src.match(/https:\/\/engincanklmci\.itch\.io\//g) || []).length;
  const inHref = (src.match(/href="https:\/\/engincanklmci\.itch\.io\/[^"]*"/g) || []).length;
  ok(total === inHref && total > 0, 'itch.io adresi href dışında bir yerde geçiyor', { total, inHref });
  const ids = (src.match(/\bid="([A-Za-z0-9_-]+)"/g) || []).map(s => s.split('"')[1]);
  const dup = Array.from(new Set(ids.filter((v, i) => ids.indexOf(v) !== i)));
  ok(dup.length === 0, 'tekrarlanan DOM id', dup);
  ok(/target="_blank"\s+rel="noopener noreferrer"/.test(src), 'kartın bağlantısında noopener noreferrer yok');
  ok(!/Istanbul/i.test(src), 'cred satırında hâlâ lokasyon kokusu var', (src.match(/.{0,40}Istanbul.{0,40}/i) || [])[0]);
  ok(/<b>Upstate Interactive<\/b>/.test(src), 'cred satırı yayıncı atfını yitirdi');
  ok(/AI-assisted/i.test(src) && /yapay zek/i.test(src), 'AI katkısı ifgesi iki dilde de durmuyor');

  ok(jsErrors.length === 0, 'sayfada JS hatası', jsErrors.slice(0, 3));
  ok(external.length === 0, 'sayfa dışarı istek attı (zero-network iddiası kırıldı)', external.slice(0, 4));

  console.log(JSON.stringify(rows, null, 1));
  console.log('harici istek:', external.length ? external.slice(0, 5) : 'yok');
  console.log('JS hatası:', jsErrors.length ? jsErrors.slice(0, 3) : 'yok');
  const pngs = fs.readdirSync(OUT).filter(f => f.endsWith('.png') && !f.startsWith('._')).map(f => path.join(OUT, f));
  console.log('ekran görüntüleri (' + pngs.length + '):');
  pngs.forEach(p => console.log('  ' + p));
  console.log('\nHATALAR:', F.length ? F.join(' ;; ') : 'yok');
  H.ws.close(); H.chrome.kill();
  process.exit(F.length ? 1 : 0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
