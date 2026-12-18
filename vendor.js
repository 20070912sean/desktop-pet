// 把 Live2D 需要的前端函式庫從 node_modules 複製到 renderer/vendor
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'renderer', 'vendor');
const files = [
  ['pixi.js/dist/browser/pixi.min.js', 'pixi.min.js'],
  ['pixi-live2d-display/dist/cubism4.min.js', 'live2d-cubism4.min.js'],
];
fs.mkdirSync(out, { recursive: true });
for (const [from, to] of files) {
  const src = path.join(root, 'node_modules', from);
  try { fs.copyFileSync(src, path.join(out, to)); }
  catch (e) { console.warn('[vendor] 複製失敗（Live2D 模式會無法使用）:', from, e.message); }
}
