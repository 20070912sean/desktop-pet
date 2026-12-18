'use strict';
// 純函式：設定合併、GIF 長度解析、Live2D 模型檔案清單

const BUBBLE_H = 70; // 視窗上方預留給對話氣泡的高度
const MIN_W = 220;   // 視窗最小寬度（避免氣泡被截掉）

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function deepMerge(base, patch) {
  const out = { ...base };
  for (const k of Object.keys(patch || {})) {
    const v = patch[k];
    out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

const ev = () => ({ motion: '', expr: '' });
const DEFAULTS = {
  mode: 'image',          // image | live2d
  size: 280,              // 寵物大小（px）
  opacity: 100,
  flip: false,            // 手動水平翻轉
  facing: 'right',        // 原圖朝向
  follow: 'sway',         // none | sway | face | chase
  speed: 3,               // 追逐 / 走動速度 1-10
  keyReact: true,
  keyRules: [],           // [{code,label,file,ms,motion,expr}]
  wander: false,
  gravity: false,
  sleepAfter: 5,          // 分鐘，0 = 不睡
  bubbles: true,
  lines: [],
  remindEvery: 0,         // 分鐘，0 = 關
  remindText: '起來動一動、喝杯水吧！',
  alwaysOnTop: true,
  clickThrough: false,
  pixelHit: true,
  autoStart: false,
  groundOffset: 0,
  fps: 60,
  pos: null,
  media: { idle: '', hover: '', click: '', drag: '', key: '', key2: '', walk: '', sleep: '' },
  mediaMs: {},
  live2d: {
    model: '', scale: 1, offsetX: 0, offsetY: 0, sound: false,
    map: { click: ev(), key: ev(), hover: ev(), drag: ev(), sleep: ev() },
  },
};

// 解析 GIF 動畫總長度（毫秒）。失敗回傳 0。
function gifDuration(buf) {
  try {
    if (buf.length < 14 || buf.toString('latin1', 0, 3) !== 'GIF') return 0;
    let p = 13;
    if (buf[10] & 0x80) p += 3 * (1 << ((buf[10] & 7) + 1));
    let cs = 0;
    const skip = () => { let n; while (p < buf.length && (n = buf[p++]) !== 0) p += n; };
    while (p < buf.length) {
      const b = buf[p++];
      if (b === 0x3b) break;
      if (b === 0x21) {
        const label = buf[p++];
        if (label === 0xf9) { const d = buf.readUInt16LE(p + 2); cs += d <= 1 ? 10 : d; }
        skip();
      } else if (b === 0x2c) {
        const f = buf[p + 8];
        p += 9;
        if (f & 0x80) p += 3 * (1 << ((f & 7) + 1));
        p++;
        skip();
      } else break;
    }
    return cs * 10;
  } catch { return 0; }
}

// 列出 .model3.json 會用到的所有檔案（相對路徑）
function collectModelFiles(json) {
  const r = (json && json.FileReferences) || {};
  const out = new Set();
  const add = (f) => { if (typeof f === 'string' && f) out.add(f); };
  [r.Moc, r.Physics, r.Pose, r.DisplayInfo, r.UserData].forEach(add);
  (r.Textures || []).forEach(add);
  (r.Expressions || []).forEach((e) => add(e && e.File));
  Object.values(r.Motions || {}).forEach((arr) => (arr || []).forEach((m) => { add(m && m.File); add(m && m.Sound); }));
  return [...out];
}

module.exports = { BUBBLE_H, MIN_W, DEFAULTS, deepMerge, gifDuration, collectModelFiles };
