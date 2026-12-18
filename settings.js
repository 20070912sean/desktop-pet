(() => {
  'use strict';
  const api = window.pet;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const patchOf = (p, v) => p.split('.').reduceRight((acc, k) => ({ [k]: acc }), v);
  const urlOf = (f) => 'user/' + f.split('/').map(encodeURIComponent).join('/');

  let cfg = null;
  let rt = { hook: false, live2d: { status: 'idle', msg: '', groups: {}, expressions: [] } };
  let local = { text: '', err: false };

  const STATES = [
    ['idle', '待機', '一直循環播放的基本動作；其他狀態沒設定時也會用它'],
    ['hover', '摸摸', '滑鼠移到牠身上時'],
    ['click', '點擊', '點一下牠時播放一次'],
    ['drag', '拖曳', '被拖著走的時候'],
    ['key', '按鍵', '你敲鍵盤的時候'],
    ['key2', '按鍵（輪流）', '選填：和「按鍵」交替出現，像 Bongo Cat 左右手輪流敲'],
    ['walk', '走路', '追著滑鼠跑或隨機走動時'],
    ['sleep', '睡覺', '閒置一段時間之後'],
  ];
  const L2D_EVENTS = [['click', '點擊'], ['key', '按鍵'], ['hover', '摸摸'], ['drag', '拖曳'], ['sleep', '睡覺']];
  const FMT = {
    size: (v) => v + ' px', opacity: (v) => v + '%', speed: (v) => v,
    'live2d.scale': (v) => Math.round(v * 100) + '%', 'live2d.offsetX': (v) => v + ' px', 'live2d.offsetY': (v) => v + ' px',
  };

  // ---------- 導覽 ----------
  function go(name) {
    $$('[data-sec]').forEach((s) => { s.hidden = s.dataset.sec !== name; });
    $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.go === name));
  }
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-go]'); if (b) go(b.dataset.go); });

  // ---------- 通用綁定：data-k = 設定路徑 ----------
  function bind() {
    $$('[data-k]').forEach((el) => {
      const k = el.dataset.k;
      if (el.dataset.seg !== undefined) {
        el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) api.setConfig(patchOf(k, b.dataset.v)); });
        return;
      }
      el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
        let v = el.type === 'checkbox' ? el.checked : el.value;
        if (el.type === 'range' || el.type === 'number' || el.dataset.num !== undefined) v = Number(v);
        if (el.dataset.lines !== undefined) v = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
        api.setConfig(patchOf(k, v));
      });
    });
  }

  function fillSelect(sel, items, current, emptyLabel) {
    const cur = current || '';
    const list = cur && !items.some(([v]) => v === cur) ? [...items, [cur, cur + '（這個模型沒有）']] : items;
    const sig = JSON.stringify([emptyLabel, list]);
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      sel.innerHTML = `<option value="">${esc(emptyLabel)}</option>` + list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    }
    sel.value = cur;
  }

  // ---------- 圖片 / GIF 素材 ----------
  function renderMedia() {
    const box = $('#mediaRows');
    if (!box.dataset.built) {
      box.dataset.built = '1';
      box.innerHTML = STATES.map(([k, name, hint]) => `
        <div class="mrow" data-state="${k}">
          <div class="thumb"><img alt="" hidden><span>無</span></div>
          <div class="mlab"><b>${name}</b><small>${hint}</small></div>
          <div class="mbtn"><button data-act="pick">選擇檔案</button><button data-act="test">預覽</button><button data-act="clear" class="ghost">清除</button></div>
        </div>`).join('');
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const state = b.closest('.mrow').dataset.state;
        if (b.dataset.act === 'pick') {
          const r = await api.pickImage();
          if (r) api.setConfig({ media: { [state]: r.file }, mediaMs: { [state]: r.ms } });
        } else if (b.dataset.act === 'clear') api.setConfig({ media: { [state]: '' }, mediaMs: { [state]: 0 } });
        else if (b.dataset.act === 'test') api.trigger(state);
      });
    }
    $$('.mrow', box).forEach((row) => {
      const f = cfg.media[row.dataset.state] || '';
      const im = $('img', row), sp = $('span', row);
      if (im.dataset.f !== f) {
        im.dataset.f = f;
        if (f) im.src = urlOf(f); else im.removeAttribute('src');
      }
      im.hidden = !f; sp.hidden = !!f;
      $('[data-act=clear]', row).disabled = !f;
    });
  }

  // ---------- Live2D ----------
  function buildL2DMap() {
    $('#l2dMap').innerHTML = L2D_EVENTS.map(([k, name]) => `
      <div class="erow"><b>${name}</b>
        <select data-dyn data-kind="motion" data-k="live2d.map.${k}.motion"></select>
        <select data-dyn data-kind="expr" data-k="live2d.map.${k}.expr"></select></div>`).join('');
  }
  const groupItems = () => Object.entries((rt.live2d && rt.live2d.groups) || {}).map(([g, n]) => [g, `${g}（${n} 個）`]);
  const exprItems = () => ((rt.live2d && rt.live2d.expressions) || []).map((e) => [e, e]);
  function renderL2D() {
    const l = rt.live2d || {};
    $('#modelName').textContent = cfg.live2d.model ? cfg.live2d.model.split('/').pop() : '尚未選擇';
    const m = $('#l2dMsg');
    const text = local.text || (l.status === 'ready' ? '模型已載入' : l.msg || '');
    m.textContent = text;
    m.className = 'msg' + (local.text ? (local.err ? ' err' : '') : l.status === 'error' ? ' err' : '');
    $$('#l2dMap select').forEach((sel) => {
      const cur = get(cfg, sel.dataset.k) || '';
      if (sel.dataset.kind === 'motion') fillSelect(sel, groupItems(), cur, '自動挑選');
      else fillSelect(sel, exprItems(), cur, '不換表情');
    });
  }
  $('#pickModel').addEventListener('click', async () => {
    const r = await api.pickModel();
    if (!r) return;
    if (r.error) { local = { text: r.error, err: true }; renderL2D(); return; }
    local = { text: '', err: false };
    const map = {};
    L2D_EVENTS.forEach(([k]) => { map[k] = { motion: '', expr: '' }; });
    api.setConfig({
      mode: 'live2d', live2d: { model: r.model, map },
      keyRules: (cfg.keyRules || []).map((x) => ({ ...x, motion: '', expr: '' })),
    });
  });

  // ---------- 按鍵規則 ----------
  function patchRule(i, patch) {
    api.setConfig({ keyRules: cfg.keyRules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  }
  function renderRules() {
    const box = $('#rules');
    const rules = cfg.keyRules || [];
    const l = rt.live2d || {};
    const sig = JSON.stringify([rules, cfg.mode, l.groups, l.expressions]);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = rules.length ? '' : '<p class="empty">還沒有規則。</p>';
    rules.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'rule';
      row.innerHTML = `<kbd>${esc(r.label)}</kbd><div class="rbody"></div><button class="ghost" data-del>刪除</button>`;
      const body = $('.rbody', row);
      if (cfg.mode === 'image') {
        body.innerHTML = `<div class="thumb">${r.file ? `<img src="${urlOf(r.file)}" alt="">` : '無'}</div><button data-pick>選擇 GIF / 圖片</button>`;
        $('[data-pick]', row).onclick = async () => { const x = await api.pickImage(); if (x) patchRule(i, { file: x.file, ms: x.ms }); };
      } else {
        body.innerHTML = '<select data-m></select><select data-e></select>';
        fillSelect($('[data-m]', row), groupItems(), r.motion, '不播動作');
        fillSelect($('[data-e]', row), exprItems(), r.expr, '不換表情');
        $('[data-m]', row).onchange = (e) => patchRule(i, { motion: e.target.value });
        $('[data-e]', row).onchange = (e) => patchRule(i, { expr: e.target.value });
      }
      $('[data-del]', row).onclick = () => api.setConfig({ keyRules: rules.filter((_, j) => j !== i) });
      box.appendChild(row);
    });
  }
  $('#addRule').addEventListener('click', async (e) => {
    const btn = e.currentTarget, old = btn.textContent;
    btn.disabled = true; btn.textContent = '請按下要指定的按鍵…（15 秒內）';
    const k = await api.captureKey();
    btn.disabled = false; btn.textContent = old;
    if (!k) return;
    const rest = (cfg.keyRules || []).filter((r) => r.code !== k.code);
    api.setConfig({ keyRules: [...rest, { code: k.code, label: k.label, file: '', ms: 0, motion: '', expr: '' }] });
  });

  $('#resetPos').addEventListener('click', () => api.resetPos());
  $('#openData').addEventListener('click', () => api.openData());

  // ---------- 畫面同步 ----------
  function render() {
    $$('[data-k]').forEach((el) => {
      if (el.dataset.dyn !== undefined) return;
      const v = get(cfg, el.dataset.k);
      if (el.dataset.seg !== undefined) { $$('button', el).forEach((b) => b.classList.toggle('on', b.dataset.v === String(v))); return; }
      if (document.activeElement === el) return;
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.dataset.lines !== undefined) el.value = (v || []).join('\n');
      else el.value = v == null ? '' : v;
    });
    $$('output[data-v]').forEach((o) => { const f = FMT[o.dataset.v]; const v = get(cfg, o.dataset.v); o.textContent = f ? f(v) : v; });
    $$('[data-mode]').forEach((el) => { el.hidden = el.dataset.mode !== cfg.mode; });
    const on = $('#nav button.on');
    if (!on || on.hidden) go('look');
    $('#hookWarn').hidden = rt.hook; $('#hookWarn2').hidden = rt.hook;
    renderMedia(); renderL2D(); renderRules();
  }

  (async () => {
    const r = await api.getConfig();
    cfg = r.cfg; rt = r.runtime;
    buildL2DMap(); bind(); render();
    api.onConfig((c) => { cfg = c; render(); });
    api.onRuntime((x) => { rt = x; renderL2D(); renderRules(); });
  })();
})();
