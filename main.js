'use strict';
const { app, BrowserWindow, Tray, Menu, screen, ipcMain, dialog, protocol, nativeImage, net, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const lib = require('./lib');

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'renderer');
const { BUBBLE_H, MIN_W } = lib;
const CORE_URL = 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.apng': 'image/apng', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
};

// pet:// 自訂協定：讓介面與使用者素材都在同一個 origin，避免跨來源問題
protocol.registerSchemesAsPrivileged([
  { scheme: 'pet', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) { app.quit(); return; }

let ASSETS = '';
let CFG_FILE = '';
let cfg = lib.deepMerge(lib.DEFAULTS, {});
let win = null, settingsWin = null, tray = null, saveTimer = null;
let uIOhook = null, UiohookKey = null, captureDone = null;
const runtime = { hook: false, live2d: { status: 'idle', msg: '', groups: {}, expressions: [] } };
const S = {
  pos: { x: 0, y: 0 }, w: 0, h: 0, applied: { x: NaN, y: NaN }, sent: { x: NaN, y: NaN },
  dragging: false, dragOff: { x: 0, y: 0 }, vy: 0,
  last: { x: -1, y: -1 }, lastTick: Date.now(), lastActivity: Date.now(),
  sleeping: false, moving: false, dir: 1, wander: { tx: null, pauseUntil: 0 },
};

const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
const dims = () => ({ w: Math.max(cfg.size, MIN_W), h: cfg.size + BUBBLE_H });
const alive = (w) => w && !w.isDestroyed() && !w.webContents.isDestroyed();
const sendPet = (ch, d) => { if (alive(win)) win.webContents.send(ch, d); };
const sendSettings = (ch, d) => { if (alive(settingsWin)) settingsWin.webContents.send(ch, d); };

// ---------- 設定 ----------
function loadConfig() {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { /* 第一次執行 */ }
  cfg = lib.deepMerge(lib.DEFAULTS, data);
}
function saveNow() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(path.dirname(CFG_FILE), { recursive: true });
    fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2));
  } catch (e) { console.error('save failed', e); }
}
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); };

function updateConfig(patch) {
  const prev = cfg;
  cfg = lib.deepMerge(cfg, patch);
  if (alive(win)) {
    if (cfg.size !== prev.size) resizeWin();
    if (cfg.alwaysOnTop !== prev.alwaysOnTop) win.setAlwaysOnTop(cfg.alwaysOnTop, 'screen-saver');
    if (cfg.clickThrough !== prev.clickThrough || cfg.pixelHit !== prev.pixelHit) applyIgnore();
  }
  if (cfg.autoStart !== prev.autoStart) setAutoStart(cfg.autoStart);
  sendPet('cfg', cfg);
  sendSettings('cfg', cfg);
  refreshTray();
  saveSoon();
  return cfg;
}

function setAutoStart(v) {
  try {
    app.setLoginItemSettings({ openAtLogin: !!v, path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });
  } catch (e) { console.error(e); }
}

// ---------- 視窗位置 ----------
function pointVisible(x, y) {
  return screen.getAllDisplays().some((d) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height);
}
const displayAt = (x, y) => screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
function groundY() {
  const d = displayAt(S.pos.x + S.w / 2, S.pos.y + S.h / 2);
  return d.workArea.y + d.workArea.height - S.h + (cfg.groundOffset || 0);
}
function resetPosition() {
  const wa = screen.getPrimaryDisplay().workArea;
  S.pos = { x: wa.x + wa.width - S.w - 40, y: wa.y + wa.height - S.h + (cfg.groundOffset || 0) };
  S.vy = 0; S.applied = { x: NaN, y: NaN };
  cfg.pos = { x: Math.round(S.pos.x), y: Math.round(S.pos.y) };
  saveSoon();
}
function resizeWin() {
  const { w, h } = dims();
  S.pos.x += (S.w - w) / 2;   // 以底部中心為基準縮放，角色不會跳位置
  S.pos.y += S.h - h;
  S.w = w; S.h = h; S.applied = { x: NaN, y: NaN };
}
function ensureVisible() {
  if (alive(win) && !pointVisible(S.pos.x + S.w / 2, S.pos.y + S.h / 2)) resetPosition();
}
function applyIgnore() {
  if (!alive(win)) return;
  if (cfg.clickThrough) win.setIgnoreMouseEvents(true);
  else if (cfg.pixelHit) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
}

// ---------- 主迴圈：游標、拖曳、追逐、走動、重力、睡眠 ----------
function endDrag(notify) {
  if (!S.dragging) return;
  S.dragging = false;
  cfg.pos = { x: Math.round(S.pos.x), y: Math.round(S.pos.y) };
  saveSoon();
  if (notify) sendPet('drag-ended');
}

function tick() {
  if (!alive(win)) return;
  const t = Date.now();
  const dt = clampN((t - S.lastTick) / 16.667, 0.2, 4);
  S.lastTick = t;
  const cur = screen.getCursorScreenPoint();
  const cursorMoved = cur.x !== S.last.x || cur.y !== S.last.y;
  if (cursorMoved) { S.last = cur; S.lastActivity = t; }

  const sleeping = cfg.sleepAfter > 0 && !S.dragging && t - S.lastActivity > cfg.sleepAfter * 60000;
  if (sleeping !== S.sleeping) { S.sleeping = sleeping; sendPet('sleep', sleeping); }

  const w = S.w, h = S.h;
  const step = cfg.speed * 0.8 * dt;
  let moving = false, dir = S.dir;

  if (S.dragging) {
    S.pos.x = cur.x - S.dragOff.x;
    S.pos.y = cur.y - S.dragOff.y;
    S.vy = 0;
  } else if (win.isVisible() && !S.sleeping) {
    if (cfg.follow === 'chase') {
      const cx = S.pos.x + w / 2, cy = S.pos.y + BUBBLE_H + cfg.size / 2;
      const dx = cur.x - cx, dy = cur.y - cy, stop = cfg.size * 0.55;
      if (cfg.gravity) {
        if (Math.abs(dx) > stop) { S.pos.x += Math.sign(dx) * Math.min(step, Math.abs(dx) - stop); moving = true; dir = dx >= 0 ? 1 : -1; }
      } else {
        const dist = Math.hypot(dx, dy);
        if (dist > stop) {
          const m = Math.min(step, dist - stop);
          S.pos.x += (dx / dist) * m; S.pos.y += (dy / dist) * m;
          moving = true; if (Math.abs(dx) > 2) dir = dx >= 0 ? 1 : -1;
        }
      }
    } else if (cfg.wander) {
      const inside = cur.x >= S.pos.x && cur.x <= S.pos.x + w && cur.y >= S.pos.y && cur.y <= S.pos.y + h;
      if (!inside && t >= S.wander.pauseUntil) {
        const wa = displayAt(S.pos.x + w / 2, S.pos.y + h / 2).workArea;
        if (S.wander.tx == null) S.wander.tx = wa.x + Math.random() * Math.max(1, wa.width - w);
        const dx = S.wander.tx - S.pos.x;
        if (Math.abs(dx) < 2) { S.wander.tx = null; S.wander.pauseUntil = t + 2500 + Math.random() * 7000; }
        else { S.pos.x += Math.sign(dx) * Math.min(step * 0.6, Math.abs(dx)); moving = true; dir = dx >= 0 ? 1 : -1; }
      }
    }
  }

  if (!S.dragging && cfg.gravity) {
    const g = groundY();
    if (S.pos.y < g - 0.5) { S.vy = Math.min(S.vy + 0.9 * dt, 30); S.pos.y = Math.min(g, S.pos.y + S.vy * dt); }
    else { S.pos.y = g; S.vy = 0; }
  }

  const rx = Math.round(S.pos.x), ry = Math.round(S.pos.y);
  if (rx !== S.applied.x || ry !== S.applied.y) {
    win.setBounds({ x: rx, y: ry, width: w, height: h }); // 固定寬高，避免 Windows 縮放時尺寸漂移
    S.applied = { x: rx, y: ry };
  }
  if (moving !== S.moving || (moving && dir !== S.dir)) { S.moving = moving; S.dir = dir; sendPet('move', { moving, dir }); }
  if (cursorMoved || rx !== S.sent.x || ry !== S.sent.y) {
    S.sent = { x: rx, y: ry };
    sendPet('cursor', { x: cur.x - rx, y: cur.y - ry });
  }
}

// ---------- 寵物視窗 ----------
function createPetWindow() {
  const { w, h } = dims();
  S.w = w; S.h = h;
  const wa = screen.getPrimaryDisplay().workArea;
  let p = cfg.pos;
  if (!p || !pointVisible(p.x + w / 2, p.y + h / 2)) p = { x: wa.x + wa.width - w - 40, y: wa.y + wa.height - h + (cfg.groundOffset || 0) };
  S.pos = { x: p.x, y: p.y };

  win = new BrowserWindow({
    x: Math.round(p.x), y: Math.round(p.y), width: w, height: h,
    transparent: true, frame: false, hasShadow: false, resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, focusable: false, show: false, alwaysOnTop: cfg.alwaysOnTop,
    backgroundColor: '#00000000', title: '桌寵',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(cfg.alwaysOnTop, 'screen-saver');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyIgnore();
  win.loadURL('pet://app/pet.html');
  win.once('ready-to-show', () => { win.showInactive(); refreshTray(); });
  win.on('closed', () => { win = null; });
}

// ---------- 設定視窗 ----------
function openSettings() {
  if (alive(settingsWin)) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 780, height: 660, minWidth: 660, minHeight: 540, title: '桌寵設定', autoHideMenuBar: true,
    backgroundColor: '#e4e1ff', icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadURL('pet://app/settings.html');
  settingsWin.on('closed', () => { settingsWin = null; });
}

// ---------- 選單 / 系統匣 ----------
function toggleVisible() {
  if (!alive(win)) return;
  if (win.isVisible()) win.hide(); else win.showInactive();
  refreshTray();
}
function buildMenu() {
  return Menu.buildFromTemplate([
    { label: alive(win) && win.isVisible() ? '隱藏寵物' : '顯示寵物', click: toggleVisible },
    { label: '設定…', click: openSettings },
    { label: '說句話', click: () => sendPet('trigger', 'say') },
    { type: 'separator' },
    { label: '永遠置頂', type: 'checkbox', checked: cfg.alwaysOnTop, click: (i) => updateConfig({ alwaysOnTop: i.checked }) },
    { label: '滑鼠穿透（純裝飾）', type: 'checkbox', checked: cfg.clickThrough, click: (i) => updateConfig({ clickThrough: i.checked }) },
    { label: '重設位置', click: resetPosition },
    { type: 'separator' },
    { label: '結束', click: () => app.quit() },
  ]);
}
function refreshTray() { if (tray) tray.setContextMenu(buildMenu()); }
function createTray() {
  const img = nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('桌寵（點一下開設定，右鍵看選單）');
  tray.on('click', openSettings);
  refreshTray();
}

// ---------- 全域鍵盤 / 滑鼠 ----------
function keyLabel(code) {
  if (!UiohookKey) return 'Key' + code;
  const k = Object.keys(UiohookKey).find((n) => UiohookKey[n] === code);
  return k || 'Key' + code;
}
function startHook() {
  try {
    ({ uIOhook, UiohookKey } = require('uiohook-napi'));
  } catch (e) { console.warn('[hook] uiohook-napi 載入失敗，全域按鍵偵測停用：', e.message); return; }
  const down = new Set();
  uIOhook.on('keydown', (e) => {
    S.lastActivity = Date.now();
    const repeat = down.has(e.keycode);
    down.add(e.keycode);
    if (captureDone) { const f = captureDone; captureDone = null; f({ code: e.keycode, label: keyLabel(e.keycode) }); return; }
    sendPet('key', { code: e.keycode, down: true, repeat });
  });
  uIOhook.on('keyup', (e) => { down.delete(e.keycode); sendPet('key', { code: e.keycode, down: false }); });
  uIOhook.on('mousedown', () => { S.lastActivity = Date.now(); });
  uIOhook.on('mouseup', () => endDrag(true));
  try { uIOhook.start(); runtime.hook = true; } catch (e) { console.warn('[hook] start failed', e.message); }
}

// ---------- 素材匯入 ----------
async function openDialog(opts) {
  return alive(settingsWin) ? dialog.showOpenDialog(settingsWin, opts) : dialog.showOpenDialog(opts);
}
async function pickImage() {
  const r = await openDialog({
    title: '選擇圖片或 GIF', properties: ['openFile'],
    filters: [{ name: '圖片 / GIF', extensions: ['png', 'gif', 'webp', 'apng', 'jpg', 'jpeg'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const src = r.filePaths[0];
  const ext = path.extname(src).toLowerCase();
  const name = 'media/' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + ext;
  const dest = path.join(ASSETS, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return { file: name, ms: ext === '.gif' ? lib.gifDuration(fs.readFileSync(dest)) : 0 };
}

function importModel(srcJson) {
  const dir = path.dirname(srcJson);
  let json;
  try { json = JSON.parse(fs.readFileSync(srcJson, 'utf8')); } catch { throw new Error('讀不到模型設定檔，請選擇 .model3.json'); }
  if (!json.FileReferences || !json.FileReferences.Moc) {
    throw new Error('這不是 Cubism 3/4/5 模型（需要 .model3.json）。舊版 Cubism 2 模型（.model.json）暫不支援。');
  }
  const base = path.basename(srcJson).replace(/\.model3\.json$/i, '').replace(/[^\w\u4e00-\u9fff-]+/g, '_') || 'model';
  const rel = 'models/' + base + '-' + Date.now().toString(36);
  const dest = path.join(ASSETS, rel);
  const files = new Set([path.basename(srcJson), ...lib.collectModelFiles(json)]);
  for (const f of files) {
    const from = path.resolve(dir, f);
    if (!from.startsWith(dir + path.sep) || !fs.existsSync(from)) continue;
    const to = path.join(dest, f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  if (!fs.existsSync(path.join(dest, json.FileReferences.Moc))) throw new Error('找不到模型主檔 ' + json.FileReferences.Moc);
  return rel + '/' + path.basename(srcJson);
}
async function pickModel() {
  const r = await openDialog({
    title: '選擇 Live2D 模型（.model3.json）', properties: ['openFile'],
    filters: [{ name: 'Live2D 模型', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  try { return { model: importModel(r.filePaths[0]) }; } catch (e) { return { error: e.message }; }
}

// Live2D Cubism Core：官方授權不能隨附散布，第一次使用時從官方網址下載並快取
async function ensureCore() {
  const bundled = path.join(RENDERER, 'vendor', 'live2dcubismcore.min.js');
  if (fs.existsSync(bundled)) return 'vendor/live2dcubismcore.min.js';
  const cached = path.join(ASSETS, 'vendor', 'live2dcubismcore.min.js');
  if (fs.existsSync(cached) && fs.statSync(cached).size > 50000) return 'user/vendor/live2dcubismcore.min.js';
  let why = '';
  try {
    const res = await net.fetch(CORE_URL);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 50000 || !buf.includes('Live2DCubismCore')) throw new Error('檔案內容不正確');
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, buf);
    return 'user/vendor/live2dcubismcore.min.js';
  } catch (e) { why = e.message; }
  throw new Error('下載 Live2D 核心元件失敗（' + why + '）。請確認網路，或手動把 live2dcubismcore.min.js 放進 ' + path.dirname(cached));
}

// ---------- IPC ----------
ipcMain.handle('cfg:get', () => ({ cfg, runtime }));
ipcMain.handle('cfg:set', (_e, patch) => updateConfig(patch || {}));
ipcMain.on('drag:start', () => {
  const c = screen.getCursorScreenPoint();
  S.dragging = true; S.dragOff = { x: c.x - S.pos.x, y: c.y - S.pos.y }; S.lastActivity = Date.now();
});
ipcMain.on('drag:end', () => endDrag(false));
ipcMain.on('ignore', (_e, v) => {
  if (!alive(win) || cfg.clickThrough) return;
  win.setIgnoreMouseEvents(!!v, { forward: true });
});
ipcMain.on('menu', () => { if (alive(win)) buildMenu().popup({ window: win }); });
ipcMain.on('trigger', (_e, name) => sendPet('trigger', name));
ipcMain.on('runtime:live2d', (_e, info) => { runtime.live2d = info; sendSettings('runtime', runtime); });
ipcMain.handle('live2d:core', async () => {
  try { return { ok: true, url: await ensureCore() }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('dialog:image', () => pickImage());
ipcMain.handle('dialog:model', () => pickModel());
ipcMain.handle('key:capture', () => new Promise((resolve) => {
  if (!runtime.hook) return resolve(null);
  if (captureDone) captureDone(null);
  const timer = setTimeout(() => { if (captureDone === done) captureDone = null; resolve(null); }, 15000);
  const done = (v) => { clearTimeout(timer); resolve(v); };
  captureDone = done;
}));
ipcMain.on('open:settings', openSettings);
ipcMain.on('move:reset', resetPosition);
ipcMain.on('open:data', () => shell.openPath(app.getPath('userData')));

// ---------- 啟動 ----------
function registerProtocol() {
  protocol.handle('pet', async (req) => {
    try {
      const rel = decodeURIComponent(new URL(req.url).pathname);
      const user = rel.startsWith('/user/');
      const root = user ? ASSETS : RENDERER;
      const file = path.resolve(root, '.' + (user ? rel.slice(5) : rel));
      if (!file.startsWith(root + path.sep)) return new Response('forbidden', { status: 403 });
      const buf = await fs.promises.readFile(file);
      return new Response(buf, {
        headers: { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' },
      });
    } catch { return new Response('not found', { status: 404 }); }
  });
}

app.on('second-instance', openSettings);
app.on('window-all-closed', () => { /* 常駐在系統匣 */ });
app.on('before-quit', () => {
  if (alive(win)) cfg.pos = { x: Math.round(S.pos.x), y: Math.round(S.pos.y) };
  saveNow();
  try { if (uIOhook) uIOhook.stop(); } catch { /* ignore */ }
});

app.whenReady().then(() => {
  app.setAppUserModelId('com.deskpet.app');
  ASSETS = path.join(app.getPath('userData'), 'assets');
  CFG_FILE = path.join(app.getPath('userData'), 'config.json');
  const firstRun = !fs.existsSync(CFG_FILE);
  loadConfig();
  registerProtocol();
  createPetWindow();
  createTray();
  startHook();
  setInterval(tick, 16);
  screen.on('display-removed', ensureVisible);
  screen.on('display-metrics-changed', ensureVisible);
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  if (firstRun) openSettings();
});
