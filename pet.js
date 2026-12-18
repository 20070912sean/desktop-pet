(() => {
  'use strict';
  const api = window.pet;
  const BUBBLE_H = 70, MIN_W = 220;
  const $ = (id) => document.getElementById(id);
  const stage = $('stage'), look = $('look'), sprite = $('sprite'), builtin = $('builtin'), img = $('img');
  const canvas = $('live2d'), bubble = $('bubble'), eyes = $('eyes');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const now = () => performance.now();

  let cfg = null, SIZE = 280, W = MIN_W, H = 350;
  const cur = { x: -9999, y: -9999 };
  const st = {
    dragging: false, hover: false, moving: false, dir: 1, sleeping: false,
    action: '', actionUntil: 0, ruleFile: '', keyUntil: 0, keyAlt: true, preview: '', previewUntil: 0,
  };
  const lk = { r: 0, tx: 0, ty: 0, sx: 1 }, tg = { r: 0, tx: 0, ty: 0 };
  let shown = '', pressed = null, lastHit = null, faceDir = 1, seq = 0, raf = 0;
  let keyTimer = 0, bubbleTimer = 0, chatTimer = 0, remindTimer = 0, lastFast = 0;
  const keyTimes = [];
  const l2d = { app: null, model: null, groups: {}, libs: false, token: 0, loaded: '', failed: false };
  const isLive = () => cfg && cfg.mode === 'live2d' && !l2d.failed;

  // ---------- 台詞 / 氣泡 ----------
  const LINES = {
    click: ['哎呀！', '嘿嘿～', '不要戳我啦！', '再摸一下試試？', '你在叫我嗎？'],
    wake: ['啊～我醒了！', '你回來啦！'],
    chat: ['今天過得怎麼樣？', '要不要休息一下？', '我會一直陪著你～', '記得伸展一下肩膀！', '喝水了嗎？'],
    fast: ['打字好快！', '手指要冒煙了～'],
  };
  const userLines = () => (cfg.lines && cfg.lines.length ? cfg.lines : null);
  const line = (k) => pick(k === 'click' || k === 'chat' ? userLines() || LINES[k] : LINES[k]);
  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? '這麼晚了，早點休息吧…' : h < 11 ? '早安！今天也要加油喔～' : h < 14 ? '午餐時間到了，吃飽了嗎？'
      : h < 18 ? '下午好，記得喝水～' : h < 23 ? '晚上好，辛苦了！' : '夜深了，別熬太晚喔';
  }
  function say(text, ms = 3200, force = false) {
    if (!text || !cfg || (!cfg.bubbles && !force)) return;
    bubble.textContent = text;
    bubble.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('show'), ms);
  }
  function scheduleChat() {
    clearTimeout(chatTimer);
    chatTimer = setTimeout(() => { if (cfg && !st.sleeping) say(line('chat')); scheduleChat(); }, (150 + Math.random() * 240) * 1000);
  }
  function setupReminder() {
    clearInterval(remindTimer);
    if (cfg.remindEvery > 0) remindTimer = setInterval(() => say(cfg.remindText, 7000, true), cfg.remindEvery * 60000);
  }

  // ---------- 狀態 ----------
  function resolveState() {
    const t = now();
    if (st.previewUntil > t) return st.preview;
    if (st.dragging) return 'drag';
    if (st.actionUntil > t) return st.action;
    if (cfg.keyReact && st.keyUntil > t) return st.keyAlt ? 'key2' : 'key';
    if (st.moving) return 'walk';
    if (st.sleeping) return 'sleep';
    if (st.hover) return 'hover';
    return 'idle';
  }
  const mediaUrl = (f) => 'user/' + f.split('/').map(encodeURIComponent).join('/');
  function fileFor(s) {
    const m = cfg.media || {};
    if (s === 'rule') return st.ruleFile;
    if (s === 'key2') return m.key2 || m.key || '';
    return m[s] || '';
  }
  const msFor = (s) => (cfg.mediaMs || {})[s] || 0;

  function render(force) {
    if (!cfg) return;
    const s = resolveState();
    if (!force && s === shown) return;
    const prev = shown;
    shown = s;
    stage.dataset.state = s;
    if (isLive()) { onL2dState(prev, s); return; }
    const own = fileFor(s);
    const f = own || (cfg.media.idle || '');
    sprite.className = (own ? 'm-' : 's-') + s;
    if (!f) {
      builtin.style.display = 'block'; img.style.display = 'none';
    } else {
      builtin.style.display = 'none'; img.style.display = 'block';
      const url = mediaUrl(f) + (own && (s === 'click' || s === 'rule') ? '?r=' + ++seq : '');
      if (img.dataset.url !== url) { img.dataset.url = url; img.src = url; }
    }
    kick();
  }
  function startAction(name, ms) {
    st.action = name; st.actionUntil = now() + ms;
    render(true);
    setTimeout(() => render(), ms + 30);
  }

  // ---------- 命中測試（只有點到角色的不透明像素才互動） ----------
  const hc = document.createElement('canvas');
  hc.width = hc.height = 1;
  const hx = hc.getContext('2d', { willReadFrequently: true });
  function alphaAt(src, sx, sy) {
    hx.clearRect(0, 0, 1, 1);
    hx.drawImage(src, sx, sy, 1, 1, 0, 0, 1, 1);
    return hx.getImageData(0, 0, 1, 1).data[3];
  }
  function toSprite(x, y) { // 反推 #look 的 translate/rotate/scaleX
    const ox = W / 2, oy = BUBBLE_H + SIZE;
    const px = x - ox - lk.tx, py = y - oy - lk.ty;
    const a = (-lk.r * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return { x: (px * c - py * s) * lk.sx + ox, y: px * s + py * c + oy };
  }
  function hitAt(x, y) {
    try {
      if (isLive()) {
        if (!l2d.model || !canvas.clientWidth) return false;
        const k = canvas.width / canvas.clientWidth;
        return alphaAt(canvas, Math.floor(x * k), Math.floor(y * k)) > 20;
      }
      if (builtin.style.display !== 'none') {
        const el = document.elementFromPoint(x, y);
        return !!el && el !== builtin && builtin.contains(el);
      }
      const nw = img.naturalWidth, nh = img.naturalHeight;
      if (!nw || !nh) return false;
      const p = toSprite(x, y);
      const sc = Math.min(SIZE / nw, SIZE / nh), dw = nw * sc, dh = nh * sc;
      const ix = (p.x - (W - dw) / 2) / sc, iy = (p.y - (BUBBLE_H + SIZE - dh)) / sc;
      if (ix < 0 || iy < 0 || ix >= nw || iy >= nh) return false;
      return alphaAt(img, Math.floor(ix), Math.floor(iy)) > 20;
    } catch { return true; }
  }
  function updateHit() {
    if (!cfg || pressed || cfg.clickThrough) return;
    const inside = cur.x >= 0 && cur.y >= 0 && cur.x < W && cur.y < H;
    const hit = inside && (!cfg.pixelHit || hitAt(cur.x, cur.y));
    if (hit === lastHit) return;
    lastHit = hit;
    api.setIgnore(!hit);
    st.hover = hit;
    render();
  }
  setInterval(() => { if (cfg && lastHit) updateHit(); }, 250); // GIF 換格後，滑鼠下的像素可能變透明

  // ---------- 跟隨滑鼠（圖片模式：擺動 / 面向 / 內建貓眼睛） ----------
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }
  function loop() {
    raf = 0;
    if (!cfg || isLive()) return;
    if (cfg.follow !== 'none' && !st.sleeping && !st.dragging) {
      const dx = cur.x - W / 2, dy = cur.y - (BUBBLE_H + SIZE / 2);
      tg.r = clamp(dx / 300, -1, 1) * 9; tg.tx = clamp(dx / 500, -1, 1) * 12; tg.ty = clamp(dy / 500, -1, 1) * 5;
    } else { tg.r = tg.tx = tg.ty = 0; }
    if (st.moving) faceDir = st.dir;
    else if (cfg.follow === 'face' && !st.sleeping) {
      const dx = cur.x - W / 2;
      if (dx > 40) faceDir = 1; else if (dx < -40) faceDir = -1;
    }
    const art = cfg.facing === 'left' ? -1 : 1;
    lk.sx = (faceDir === art ? 1 : -1) * (cfg.flip ? -1 : 1);
    lk.r += (tg.r - lk.r) * 0.2; lk.tx += (tg.tx - lk.tx) * 0.2; lk.ty += (tg.ty - lk.ty) * 0.2;
    look.style.transform = `translate(${lk.tx.toFixed(2)}px,${lk.ty.toFixed(2)}px) rotate(${lk.r.toFixed(2)}deg) scaleX(${lk.sx})`;
    eyesTrack();
    if (Math.abs(tg.r - lk.r) > 0.02 || Math.abs(tg.tx - lk.tx) > 0.05 || Math.abs(tg.ty - lk.ty) > 0.05) kick();
  }
  function eyesTrack() {
    if (builtin.style.display === 'none') return;
    if (cfg.follow === 'none' || st.sleeping) { eyes.style.transform = ''; return; }
    const dx = cur.x - W / 2, dy = cur.y - (BUBBLE_H + SIZE * 0.6), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 160);
    eyes.style.transform = `translate(${((dx / d) * 6 * k).toFixed(2)}px, ${((dy / d) * 4 * k).toFixed(2)}px)`;
  }

  // ---------- Live2D ----------
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('載入失敗：' + src));
      document.head.appendChild(s);
    });
  }
  const PAT = {
    click: /tap|touch|click|body|head/i, key: /key|type|flick|shake|tap/i, hover: /hover|touch|head|poke/i,
    drag: /drag|shake|flick|angry|surprise|scare/i, sleep: /sleep|rest|nap/i,
  };
  function autoGroup(kind) {
    const names = Object.keys(l2d.groups).filter((n) => !/^idle$/i.test(n));
    return names.find((n) => PAT[kind].test(n)) || (kind === 'click' || kind === 'key' ? names[0] || '' : '');
  }
  function l2dReact(kind, force) {
    const m = l2d.model;
    if (!m) return;
    const map = (cfg.live2d.map || {})[kind] || {};
    try { if (map.expr) m.expression(map.expr); } catch { /* ignore */ }
    const g = map.motion && l2d.groups[map.motion] ? map.motion : autoGroup(kind);
    if (g) { try { m.motion(g, undefined, force ? 3 : 2).catch(() => {}); } catch { /* ignore */ } }
  }
  function l2dRelax() {
    const m = l2d.model;
    if (!m) return;
    try { const em = m.internalModel.motionManager.expressionManager; if (em) em.resetExpression(); } catch { /* ignore */ }
    try { m.internalModel.motionManager.stopAllMotions(); } catch { /* ignore */ }
  }
  function onL2dState(prev, s) {
    if (!l2d.model) return;
    if (s === 'drag' && prev !== 'drag') l2dReact('drag', true);
    else if (s === 'sleep' && prev !== 'sleep') l2dReact('sleep', true);
    else if (s === 'hover' && prev !== 'hover') l2dReact('hover');
    if ((prev === 'drag' || prev === 'sleep') && s !== 'drag' && s !== 'sleep') l2dRelax();
  }
  function fitModel() {
    const m = l2d.model;
    if (!m) return;
    const nw = m.internalModel.originalWidth || m.internalModel.width, nh = m.internalModel.originalHeight || m.internalModel.height;
    const s = Math.min(SIZE / nw, SIZE / nh) * (cfg.live2d.scale || 1);
    m.scale.set(s);
    m.anchor.set(0.5, 1);
    m.position.set(W / 2 + (cfg.live2d.offsetX || 0), H + (cfg.live2d.offsetY || 0));
  }
  function status(o) { api.live2dStatus(Object.assign({ status: 'idle', msg: '', groups: l2d.groups, expressions: [] }, o)); }

  async function startLive2D() {
    const token = ++l2d.token, path = cfg.live2d.model;
    l2d.failed = false;
    if (!path) { l2d.failed = true; status({ status: 'error', msg: '還沒選擇 Live2D 模型' }); document.body.classList.remove('l2d'); say('請先到設定選擇 Live2D 模型', 5000, true); render(true); return; }
    try {
      if (l2d.model && l2d.loaded === path) {
        document.body.classList.add('l2d'); l2d.app.ticker.start(); fitModel(); applyL2dOptions(); render(true);
        status({ status: 'ready', expressions: l2dExpressions() });
        return;
      }
      status({ status: 'loading', msg: '載入中…（第一次需下載 Live2D 核心元件）' });
      if (!l2d.libs) {
        const core = await api.live2dCore();
        if (!core.ok) throw new Error(core.error);
        await loadScript(core.url);
        await loadScript('vendor/pixi.min.js');
        await loadScript('vendor/live2d-cubism4.min.js');
        l2d.libs = true;
      }
      if (token !== l2d.token) return;
      if (!l2d.app) {
        l2d.app = new PIXI.Application({
          view: canvas, width: W, height: H, backgroundAlpha: 0, antialias: true, autoDensity: true,
          resolution: window.devicePixelRatio || 1, powerPreference: 'low-power', preserveDrawingBuffer: true,
        });
      }
      applyL2dOptions();
      const m = await PIXI.live2d.Live2DModel.from('user/' + path.split('/').map(encodeURIComponent).join('/'), { autoInteract: false });
      if (token !== l2d.token) { m.destroy(); return; }
      if (l2d.model) { l2d.app.stage.removeChild(l2d.model); l2d.model.destroy(); }
      l2d.model = m; l2d.loaded = path;
      l2d.app.stage.addChild(m);
      const defs = m.internalModel.motionManager.definitions || {};
      l2d.groups = {};
      Object.keys(defs).forEach((g) => { l2d.groups[g] = (defs[g] || []).length; });
      document.body.classList.add('l2d');
      l2d.app.ticker.start();
      fitModel();
      render(true);
      status({ status: 'ready', expressions: l2dExpressions() });
    } catch (e) {
      if (token !== l2d.token) return;
      l2d.failed = true;
      document.body.classList.remove('l2d');
      status({ status: 'error', msg: String(e.message || e) });
      say('Live2D 載入失敗：' + String(e.message || e).slice(0, 60), 7000, true);
      render(true);
    }
  }
  function l2dExpressions() {
    try {
      const em = l2d.model.internalModel.motionManager.expressionManager;
      return ((em && em.definitions) || []).map((e, i) => e.Name || e.name || String(i));
    } catch { return []; }
  }
  function applyL2dOptions() {
    try { PIXI.live2d.config.sound = !!cfg.live2d.sound; } catch { /* ignore */ }
    if (l2d.app) l2d.app.ticker.maxFPS = cfg.fps || 60;
  }
  function stopLive2D() {
    l2d.token++;
    document.body.classList.remove('l2d');
    if (l2d.app) l2d.app.ticker.stop();
  }
  function applyMode() {
    if (cfg.mode === 'live2d') startLive2D(); else { l2d.failed = false; stopLive2D(); }
    shown = ''; lastHit = null; render(true);
  }

  // ---------- 事件 ----------
  function onClick() {
    if (isLive()) { l2dReact('click'); say(line('click')); return; }
    if (st.actionUntil > now()) return;
    startAction('click', fileFor('click') ? clamp(msFor('click') || 1500, 400, 8000) : 600);
    say(line('click'));
  }
  window.addEventListener('mousedown', (e) => { if (e.button === 0) pressed = { sx: e.screenX, sy: e.screenY, dragged: false }; });
  window.addEventListener('mousemove', (e) => {
    if (!pressed || pressed.dragged) return;
    if (Math.hypot(e.screenX - pressed.sx, e.screenY - pressed.sy) > 4) {
      pressed.dragged = true; st.dragging = true; api.dragStart();
      document.body.classList.add('dragging'); render();
    }
  });
  function endPress() {
    const p = pressed;
    pressed = null;
    if (!p) return;
    if (p.dragged) { st.dragging = false; api.dragEnd(); document.body.classList.remove('dragging'); render(); }
    else onClick();
    lastHit = null; updateHit();
  }
  window.addEventListener('mouseup', (e) => { if (e.button === 0) endPress(); });
  api.onDragEnded(() => { // 主程序偵測到放開滑鼠（保險機制）
    if (pressed && pressed.dragged) { pressed = null; st.dragging = false; document.body.classList.remove('dragging'); render(); lastHit = null; updateHit(); }
  });
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); api.showMenu(); });
  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (cfg) api.setConfig({ size: clamp(cfg.size + (e.deltaY < 0 ? 10 : -10), 80, 800) });
  }, { passive: false });

  function runRule(rule) {
    if (isLive()) {
      const m = l2d.model;
      if (!m) return;
      try { if (rule.expr) m.expression(rule.expr); } catch { /* ignore */ }
      if (rule.motion && l2d.groups[rule.motion]) m.motion(rule.motion, undefined, 3).catch(() => {});
      return;
    }
    st.ruleFile = rule.file || '';
    startAction('rule', clamp(rule.ms || 1500, 400, 8000));
  }
  function trackTyping(t) {
    keyTimes.push(t);
    while (keyTimes.length && t - keyTimes[0] > 10000) keyTimes.shift();
    if (keyTimes.length >= 45 && t - lastFast > 90000) { lastFast = t; say(pick(LINES.fast), 2600); }
  }
  api.onKey(({ code, down, repeat }) => {
    if (!cfg) return;
    const t = now();
    if (down) {
      if (!repeat) {
        const rule = (cfg.keyRules || []).find((r) => r.code === code);
        if (rule) { runRule(rule); return; }
        trackTyping(t);
      }
      if (!cfg.keyReact) return;
      if (!repeat) st.keyAlt = !st.keyAlt;
      st.keyUntil = t + 260;
      if (!repeat && isLive()) l2dReact('key');
    } else {
      if (!cfg.keyReact || st.keyUntil <= t) return;
      st.keyUntil = Math.max(st.keyUntil, t + 160);
    }
    render();
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => render(), Math.max(0, st.keyUntil - now()) + 30);
  });
  api.onCursor(({ x, y }) => {
    cur.x = x; cur.y = y;
    updateHit();
    if (isLive() && l2d.model && cfg.follow !== 'none' && !st.sleeping) l2d.model.focus(x, y);
    kick();
  });
  api.onMove(({ moving, dir }) => { st.moving = moving; st.dir = dir; render(); kick(); });
  api.onSleep((v) => {
    const was = st.sleeping;
    st.sleeping = v;
    if (was && !v) say(pick(LINES.wake), 2500);
    render(); kick();
  });
  api.onTrigger((name) => { // 設定頁的「預覽」按鈕 / 右鍵「說句話」
    if (!cfg) return;
    if (name === 'say') { say(line('chat'), 3000, true); return; }
    if (isLive()) { l2dReact(name === 'key2' ? 'key' : name, true); return; }
    if (name === 'click') { st.actionUntil = 0; startAction('click', fileFor('click') ? clamp(msFor('click') || 1500, 400, 8000) : 600); return; }
    st.preview = name; st.previewUntil = now() + 2200;
    render(true);
    setTimeout(() => render(), 2250);
  });

  // ---------- 設定同步 ----------
  function onCfg(next) {
    const prev = cfg;
    cfg = next;
    SIZE = cfg.size; W = Math.max(SIZE, MIN_W); H = SIZE + BUBBLE_H;
    document.documentElement.style.setProperty('--size', SIZE + 'px');
    document.body.style.opacity = String(clamp(cfg.opacity, 10, 100) / 100);
    if (!prev || prev.facing !== cfg.facing) faceDir = cfg.facing === 'left' ? -1 : 1;
    if (l2d.app) { l2d.app.renderer.resize(W, H); fitModel(); applyL2dOptions(); }
    if (!prev || prev.mode !== cfg.mode || (cfg.mode === 'live2d' && prev.live2d.model !== cfg.live2d.model)) applyMode();
    else { shown = ''; render(true); }
    if (!prev || prev.remindEvery !== cfg.remindEvery) setupReminder();
    lastHit = null; updateHit(); kick();
  }
  (async () => {
    const { cfg: c } = await api.getConfig();
    onCfg(c);
    api.onConfig(onCfg);
    scheduleChat();
    say(greeting(), 4000);
  })();
})();
