// ==UserScript==
// @name         Manga Dịch – Local AI Translator (VI)
// @namespace    local-manga-translator-ts
// @version      2.0.0
// @description  Dịch trang manga/comic sang tiếng Việt (Groq / Ollama) – không cần server: ảnh được chuyển sang tab Web UI để OCR + dịch ngay trong trình duyệt. Tự nhận diện trang trên novelcool.com, chọn ảnh bằng chuột trên mọi trang khác.
// @author       you
// @match        *://*/*
// @noframes
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_openInTab
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Config (persisted with GM_setValue)
  // ---------------------------------------------------------------------------
  const DEFAULTS = {
    uiUrl: 'https://hosutrungnguyen3105.github.io/local-manga-translator-ts/', // the Web UI tab that does OCR + translation
    sourceLang: '', // '' = use the language chosen in the Web UI
    concurrency: 2,
    autoMode: false, // translate pages automatically as you scroll
    enabledHosts: [], // extra sites where the HUD is shown (novelcool is always on)
    hudCollapsed: false,
  };
  const cfg = Object.assign({}, DEFAULTS, GM_getValue('mt_config', {}));
  const saveCfg = () => GM_setValue('mt_config', cfg);

  // ---------------------------------------------------------------------------
  // BRIDGE MODE – this copy of the script runs inside the Web UI tab.
  // It moves jobs from GM storage → page (postMessage) and results back.
  // Nothing is stored permanently: job/result keys are deleted as soon as they are read.
  // ---------------------------------------------------------------------------
  if (document.querySelector('meta[name="manga-dich-app"]')) {
    runBridge();
    return;
  }

  function runBridge() {
    const post = (msg) => window.postMessage(Object.assign({ mt: 'us' }, msg), location.origin);
    let appReady = false;

    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.mt !== 'app') return;
      const d = e.data;
      if (d.type === 'READY') {
        appReady = true;
        heartbeat();
        pull();
      } else if (d.type === 'RESULT' && d.pageId) {
        GM_setValue('mt_res_' + d.pageId, {
          translatedBase64: d.translatedBase64 || null,
          error: d.error || null,
          bubbles: d.bubbles || 0,
          ts: Date.now(),
        });
      }
    });

    function heartbeat() {
      if (appReady) GM_setValue('mt_app_alive', Date.now());
    }

    function pull() {
      if (!appReady) return;
      const now = Date.now();
      for (const key of GM_listValues()) {
        if (key.startsWith('mt_job_')) {
          const job = GM_getValue(key);
          GM_deleteValue(key);
          if (job && job.pageId && job.imageBase64) post({ type: 'TRANSLATE', job });
        } else if (key.startsWith('mt_res_')) {
          // Results nobody picked up (manga tab closed) – clean up
          const r = GM_getValue(key);
          if (!r || now - (r.ts || 0) > 120000) GM_deleteValue(key);
        }
      }
    }

    GM_addValueChangeListener('mt_signal', () => pull());
    setInterval(heartbeat, 2000);
    setInterval(pull, 1500);
    post({ type: 'HELLO' });
  }

  const HOST = location.hostname.replace(/^www\./, '');
  const IS_NOVELCOOL = /(^|\.)novelcool\.com$/i.test(HOST);
  const enabledHere = IS_NOVELCOOL || cfg.enabledHosts.includes(HOST);

  GM_registerMenuCommand(enabledHere ? `Tắt Manga Dịch trên ${HOST}` : `Bật Manga Dịch trên ${HOST}`, () => {
    if (IS_NOVELCOOL) return alert('novelcool.com luôn được bật.');
    const i = cfg.enabledHosts.indexOf(HOST);
    if (i >= 0) cfg.enabledHosts.splice(i, 1);
    else cfg.enabledHosts.push(HOST);
    saveCfg();
    location.reload();
  });
  GM_registerMenuCommand('Đổi địa chỉ Web UI', () => {
    const v = prompt('Địa chỉ Web UI (tab dịch):', cfg.uiUrl);
    if (v) {
      cfg.uiUrl = v.replace(/\/+$/, '');
      saveCfg();
    }
  });

  if (!enabledHere) return;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function hash(str) {
    // FNV-1a 32-bit, twice with different seeds → 16 hex chars
    let h1 = 0x811c9dc5,
      h2 = 0x01000193 ^ 0x5bd1e995;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

  function gmRequest(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        timeout: 300000,
        ...opts,
        onload: (res) => resolve(res),
        onerror: (e) => reject(new Error(`Network error: ${opts.url} ${e && e.error ? e.error : ''}`)),
        ontimeout: () => reject(new Error(`Timeout: ${opts.url}`)),
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Talking to the Web UI tab through Tampermonkey storage (no HTTP server)
  // ---------------------------------------------------------------------------
  const pending = new Map(); // pageId → { resolve, reject, timer }
  const listening = new Set();

  const appAlive = () => Date.now() - (GM_getValue('mt_app_alive', 0) || 0) < 6000;

  function listenResult(pageId) {
    if (listening.has(pageId)) return;
    listening.add(pageId);
    GM_addValueChangeListener('mt_res_' + pageId, (name, _old, val) => {
      if (!val) return; // our own delete
      GM_deleteValue(name);
      const p = pending.get(pageId);
      if (p) {
        pending.delete(pageId);
        clearTimeout(p.timer);
        if (val.error) p.reject(new Error(val.error));
        else p.resolve(val);
      } else if (val.translatedBase64) {
        // Later update: the page was edited / re-translated in the Web UI
        const img = byPageId.get(pageId);
        if (img) {
          applyTranslated(img, val.translatedBase64);
          img.dataset.mtState = 'done';
        }
      }
    });
  }

  let opening = null;
  async function ensureApp() {
    if (appAlive()) return;
    toast('Đang mở tab Web UI để dịch…');
    GM_openInTab(cfg.uiUrl, { active: false, insert: true, setParent: true });
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (appAlive()) return;
    }
    throw new Error(`Không thấy Web UI tại ${cfg.uiUrl} – chạy "npm run dev" rồi mở trang đó.`);
  }

  async function requestTranslation(job) {
    if (!opening) opening = ensureApp().finally(() => (opening = null));
    await opening;
    listenResult(job.pageId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(job.pageId);
        GM_deleteValue('mt_job_' + job.pageId);
        reject(new Error('Hết thời gian chờ Web UI (5 phút)'));
      }, 300000);
      pending.set(job.pageId, { resolve, reject, timer });
      GM_setValue('mt_job_' + job.pageId, job);
      GM_setValue('mt_signal', job.pageId + ':' + Date.now());
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  /** Real image URL (handles lazy-loading attributes used by manga sites). */
  function imgSrc(img) {
    const lazy =
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      img.getAttribute('data-lazy-src') ||
      img.getAttribute('data-url') ||
      img.getAttribute('data-echo');
    const cur = img.dataset.mtOriginal || img.currentSrc || img.src || '';
    if (img.dataset.mtOriginal) return img.dataset.mtOriginal;
    if (lazy && (!cur || cur.startsWith('data:image/gif') || /placeholder|loading|blank/i.test(cur))) {
      return new URL(lazy, location.href).href;
    }
    return cur;
  }

  /**
   * Download the image bypassing CORS / hotlink protection:
   * GM_xmlhttpRequest runs outside the page and lets us send a proper Referer.
   * Falls back to canvas capture for same-origin / blob images.
   */
  async function fetchImageAsDataUrl(img) {
    const src = imgSrc(img);
    if (!src) throw new Error('Ảnh không có src');
    if (src.startsWith('data:')) return src;
    if (src.startsWith('blob:')) return canvasCapture(img);
    try {
      const res = await gmRequest({
        method: 'GET',
        url: src,
        responseType: 'blob',
        headers: { Referer: location.href, Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*' },
        anonymous: false,
      });
      if (res.status >= 400 || !res.response) throw new Error(`HTTP ${res.status}`);
      return await blobToDataUrl(res.response);
    } catch (err) {
      console.warn('[MangaDịch] GM download failed, trying canvas:', err);
      return canvasCapture(img);
    }
  }

  function canvasCapture(img) {
    if (!img.complete || !img.naturalWidth) throw new Error('Ảnh chưa tải xong');
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.95); // throws on tainted canvas
  }

  function chapterTitle() {
    const sel = [
      '.chapter-title',
      '.mangaread-title',
      '.chp-title',
      'h1.title',
      'h1',
      '.reading-title',
      '.chapter-name',
    ];
    for (const s of sel) {
      const el = document.querySelector(s);
      const t = el && el.textContent && el.textContent.trim();
      if (t && t.length < 200) return t.replace(/\s+/g, ' ');
    }
    return document.title.replace(/\s*[-|–].*?(novelcool|read).*$/i, '').trim() || location.pathname;
  }

  /** Novelcool splits long chapters into ".../xxx-2.html" pages – keep global order. */
  function urlPageOffset() {
    const m = location.pathname.match(/-(\d{1,3})\.html?$/i);
    return m ? (parseInt(m[1], 10) - 1) * 100 : 0;
  }

  // ---------------------------------------------------------------------------
  // Page detection
  // ---------------------------------------------------------------------------
  const NOVELCOOL_SELECTORS = [
    '.mangaread-img img',
    '.mangaread-pagenav img',
    'img.mangaread-manga-pic',
    '.mangaread-manga-pic img',
    '.chapter-img-box img',
    '.pic_box img',
    '#manga_pic img',
    '.reader img',
  ];
  const JUNK_RE = /logo|avatar|icon|banner|ads?[\/_.-]|sprite|emoji|button|thumb|cover_small|gravatar/i;

  function isPageLike(img) {
    const r = img.getBoundingClientRect();
    const w = img.naturalWidth || r.width;
    const h = img.naturalHeight || r.height;
    if (JUNK_RE.test(imgSrc(img))) return false;
    if (r.width < 250 && w < 400) return false;
    if (h < 300 && r.height < 300) return false;
    return true;
  }

  function detectPages() {
    let imgs = [];
    if (IS_NOVELCOOL) {
      for (const s of NOVELCOOL_SELECTORS) {
        imgs = [...document.querySelectorAll(s)].filter((i) => imgSrc(i));
        if (imgs.length) break;
      }
    }
    if (!imgs.length) imgs = [...document.images].filter((i) => imgSrc(i) && isPageLike(i));
    // Document order, unique
    imgs = [...new Set(imgs)];
    const offset = urlPageOffset();
    imgs.forEach((img, i) => {
      if (!img.dataset.mtIndex) img.dataset.mtIndex = String(offset + i + 1);
      if (!img.dataset.mtState) img.dataset.mtState = 'idle';
      tracked.add(img);
    });
    return imgs;
  }

  // ---------------------------------------------------------------------------
  // Translation queue
  // ---------------------------------------------------------------------------
  const tracked = new Set();
  const byPageId = new Map(); // pageId → img
  const queue = [];
  let active = 0;
  let showingVI = true;
  const stats = { done: 0, error: 0 };

  function pageIdFor(img) {
    if (!img.dataset.mtPageId) img.dataset.mtPageId = 'us_' + hash(location.pathname + '|' + imgSrc(img));
    return img.dataset.mtPageId;
  }

  function enqueue(img, force = false) {
    const st = img.dataset.mtState;
    if (!force && (st === 'queued' || st === 'working' || st === 'done')) return;
    img.dataset.mtState = 'queued';
    tracked.add(img);
    queue.push({ img, force });
    renderHud();
    pump();
  }

  function pump() {
    while (active < cfg.concurrency && queue.length) {
      const job = queue.shift();
      active++;
      translateImage(job.img, job.force)
        .catch(() => {})
        .finally(() => {
          active--;
          renderHud();
          pump();
        });
    }
  }

  async function translateImage(img, force) {
    img.dataset.mtState = 'working';
    renderHud();
    try {
      const imageBase64 = await fetchImageAsDataUrl(img);
      const pageId = pageIdFor(img);
      byPageId.set(pageId, img);
      const res = await requestTranslation({
        pageId,
        chapterTitle: chapterTitle(),
        imageBase64,
        sourceLang: cfg.sourceLang || undefined,
        sourceUrl: imgSrc(img),
        index: parseInt(img.dataset.mtIndex || '0', 10),
        force,
      });
      if (!res.translatedBase64) throw new Error(res.error || 'Không có ảnh dịch');
      applyTranslated(img, res.translatedBase64);
      img.dataset.mtState = 'done';
      img.title = `Đã dịch – ${res.bubbles || 0} bong bóng`;
      stats.done++;
    } catch (err) {
      console.error('[MangaDịch]', err);
      img.dataset.mtState = 'error';
      img.title = `Lỗi dịch: ${err.message}`;
      stats.error++;
      toast(`Lỗi: ${err.message}`, true);
    }
  }

  function applyTranslated(img, dataUrl) {
    if (!img.dataset.mtOriginal) img.dataset.mtOriginal = imgSrc(img);
    img.dataset.mtTranslated = dataUrl;
    if (showingVI) setImg(img, dataUrl);
  }

  function setImg(img, src) {
    img.dataset.mtSetting = '1';
    if (img.hasAttribute('srcset')) {
      img.dataset.mtSrcset = img.getAttribute('srcset');
      img.removeAttribute('srcset');
    }
    // Picture elements would override src
    const pic = img.closest('picture');
    if (pic) pic.querySelectorAll('source').forEach((s) => s.remove());
    img.src = src;
    setTimeout(() => delete img.dataset.mtSetting, 0);
  }

  function toggleOriginal() {
    showingVI = !showingVI;
    for (const img of tracked) {
      if (!img.dataset.mtTranslated) continue;
      setImg(img, showingVI ? img.dataset.mtTranslated : img.dataset.mtOriginal);
    }
    renderHud();
  }

  // Some lazy loaders reset `src` after we replaced it – put the translation back.
  const srcGuard = new MutationObserver((muts) => {
    for (const m of muts) {
      const img = m.target;
      if (img.dataset.mtSetting || !img.dataset.mtTranslated) continue;
      const want = showingVI ? img.dataset.mtTranslated : img.dataset.mtOriginal;
      if (img.src !== want && showingVI) setImg(img, want);
    }
  });

  // ---------------------------------------------------------------------------
  // Auto mode: IntersectionObserver scroll queue
  // ---------------------------------------------------------------------------
  const io = new IntersectionObserver(
    (entries) => {
      if (!cfg.autoMode) return;
      // Translate in reading order
      entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        .forEach((e) => enqueue(e.target));
    },
    { rootMargin: '1500px 0px 1500px 0px' },
  );

  function observeAll() {
    for (const img of detectPages()) {
      io.observe(img);
      srcGuard.observe(img, { attributes: true, attributeFilter: ['src'] });
    }
  }

  function translateVisible() {
    const imgs = detectPages();
    const vh = window.innerHeight;
    const visible = imgs.filter((img) => {
      const r = img.getBoundingClientRect();
      return r.bottom > -200 && r.top < vh + 200;
    });
    if (!visible.length) return toast('Không thấy trang nào trong màn hình');
    visible.forEach((img) => enqueue(img));
  }

  function translateAll() {
    const imgs = detectPages();
    if (!imgs.length) return toast('Không tìm thấy trang truyện');
    imgs.forEach((img) => enqueue(img));
  }

  // New images appearing (infinite scroll / next page loaded via AJAX)
  let mutTimer;
  new MutationObserver(() => {
    clearTimeout(mutTimer);
    mutTimer = setTimeout(() => {
      observeAll();
      renderHud();
    }, 800);
  }).observe(document.body, { childList: true, subtree: true });

  // ---------------------------------------------------------------------------
  // Interactive element picker (hover & click)
  // ---------------------------------------------------------------------------
  let picking = false;
  let pickTarget = null;
  const pickBox = document.createElement('div');
  pickBox.id = 'mt-pick-box';

  function findImageAt(el) {
    if (!el || el.closest('#mt-hud-host')) return null;
    if (el.tagName === 'IMG') return el;
    const pic = el.closest('picture');
    if (pic) return pic.querySelector('img');
    // Overlays commonly sit on top of the image – look underneath the cursor
    const imgs = el.querySelectorAll ? el.querySelectorAll('img') : [];
    if (imgs.length === 1) return imgs[0];
    return null;
  }

  function imageUnderPoint(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      const img = findImageAt(el);
      if (img) return img;
    }
    return null;
  }

  function onPickMove(e) {
    const img = imageUnderPoint(e.clientX, e.clientY);
    pickTarget = img;
    if (!img) {
      pickBox.style.display = 'none';
      return;
    }
    const r = img.getBoundingClientRect();
    Object.assign(pickBox.style, {
      display: 'block',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
    pickBox.dataset.label = `${img.naturalWidth}×${img.naturalHeight} – bấm để dịch`;
  }

  function onPickClick(e) {
    if (e.target.closest && e.target.closest('#mt-hud-host')) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (pickTarget) {
      if (!pickTarget.dataset.mtIndex) pickTarget.dataset.mtIndex = String(tracked.size + 1);
      tracked.add(pickTarget);
      srcGuard.observe(pickTarget, { attributes: true, attributeFilter: ['src'] });
      enqueue(pickTarget, pickTarget.dataset.mtState === 'error');
      toast('Đã thêm ảnh vào hàng đợi');
    }
    if (!e.shiftKey) stopPicking(); // Shift+Click to pick several
  }

  function onPickKey(e) {
    if (e.key === 'Escape') stopPicking();
  }

  function startPicking() {
    if (picking) return stopPicking();
    picking = true;
    document.body.appendChild(pickBox);
    document.addEventListener('mousemove', onPickMove, true);
    document.addEventListener('click', onPickClick, true);
    document.addEventListener('keydown', onPickKey, true);
    document.documentElement.classList.add('mt-picking');
    toast('Rê chuột lên ảnh rồi bấm để dịch · Shift+Click chọn nhiều · Esc để thoát');
    renderHud();
  }

  function stopPicking() {
    picking = false;
    pickBox.remove();
    pickBox.style.display = 'none';
    document.removeEventListener('mousemove', onPickMove, true);
    document.removeEventListener('click', onPickClick, true);
    document.removeEventListener('keydown', onPickKey, true);
    document.documentElement.classList.remove('mt-picking');
    renderHud();
  }

  // ---------------------------------------------------------------------------
  // Page-level styles (image state indicators + picker box)
  // ---------------------------------------------------------------------------
  const pageStyle = document.createElement('style');
  pageStyle.textContent = `
    img[data-mt-state="queued"]  { outline: 3px dashed #f0b44c !important; outline-offset: -3px; }
    img[data-mt-state="working"] { outline: 3px solid #f0b44c !important; outline-offset: -3px; animation: mt-pulse 1.2s ease-in-out infinite; }
    img[data-mt-state="error"]   { outline: 3px solid #e8452c !important; outline-offset: -3px; }
    img[data-mt-state="highlight"], img.mt-highlight { outline: 3px solid #3fbf8f !important; outline-offset: -3px; }
    @keyframes mt-pulse { 50% { opacity: .55; } }
    html.mt-picking, html.mt-picking * { cursor: crosshair !important; }
    #mt-pick-box { position: fixed; z-index: 2147483646; pointer-events: none; border: 3px solid #e8452c;
      background: rgba(232,69,44,.12); border-radius: 4px; box-shadow: 0 0 0 99999px rgba(0,0,0,.35); display: none; transition: all .06s; }
    #mt-pick-box::after { content: attr(data-label); position: absolute; left: -3px; top: -26px; background: #e8452c; color: #fff;
      font: 600 12px/1 system-ui, sans-serif; padding: 6px 8px; border-radius: 4px 4px 0 0; white-space: nowrap; }
  `;
  document.head.appendChild(pageStyle);

  // ---------------------------------------------------------------------------
  // HUD (Shadow DOM so site CSS can't break it)
  // ---------------------------------------------------------------------------
  const host = document.createElement('div');
  host.id = 'mt-hud-host';
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif; }
      .hud { width: 272px; background: #141417; color: #d9d9de; border: 1px solid #2c2c33; border-radius: 14px;
        box-shadow: 0 20px 50px rgba(0,0,0,.5); overflow: hidden; font-size: 13px; }
      .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #1a1a1e; border-bottom: 1px solid #2c2c33; cursor: pointer; user-select: none; }
      .logo { width: 24px; height: 24px; border-radius: 7px; background: #e8452c; color: #fff; font-weight: 900; font-size: 11px; display: grid; place-items: center; }
      .title { font-weight: 700; color: #fff; flex: 1; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #5a5a66; }
      .dot.ok { background: #3fbf8f; } .dot.bad { background: #e8452c; }
      .body { padding: 10px; display: grid; gap: 6px; }
      .hud.collapsed .body, .hud.collapsed .foot { display: none; }
      button { all: unset; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; background: #212126;
        border: 1px solid #2c2c33; color: #d9d9de; cursor: pointer; font-size: 13px; font-weight: 500; transition: background .15s, border-color .15s; }
      button:hover { background: #2c2c33; border-color: #3b3b44; }
      button.primary { background: #e8452c; border-color: #e8452c; color: #fff; }
      button.primary:hover { filter: brightness(1.1); }
      button.on { border-color: #e8452c; color: #fff; background: rgba(232,69,44,.15); }
      .row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .k { margin-left: auto; font-size: 11px; color: #8a8a96; }
      .stats { display: flex; gap: 10px; font-size: 11px; color: #8a8a96; padding: 2px 2px 0; }
      .stats b { color: #d9d9de; font-weight: 600; }
      .foot { display: flex; gap: 6px; align-items: center; padding: 8px 10px; border-top: 1px solid #2c2c33; background: #1a1a1e; }
      select { flex: 1; background: #212126; color: #d9d9de; border: 1px solid #2c2c33; border-radius: 6px; padding: 5px; font-size: 12px; }
      .switch { display: flex; align-items: center; justify-content: space-between; padding: 6px 2px; font-size: 12px; color: #b4b4bd; cursor: pointer; }
      .sw { width: 32px; height: 18px; border-radius: 99px; background: #3b3b44; position: relative; transition: background .15s; }
      .sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left .15s; }
      .sw.on { background: #e8452c; } .sw.on::after { left: 16px; }
      .toast { position: absolute; right: 0; bottom: calc(100% + 8px); max-width: 300px; background: #212126; color: #fff; border: 1px solid #3b3b44;
        padding: 8px 12px; border-radius: 10px; font-size: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.4); opacity: 0; transform: translateY(6px); transition: all .2s; pointer-events: none; }
      .toast.show { opacity: 1; transform: none; } .toast.err { border-color: #e8452c; }
      a { color: #e8452c; font-size: 11px; text-decoration: none; } a:hover { text-decoration: underline; }
    </style>
    <div class="toast" id="toast"></div>
    <div class="hud" id="hud">
      <div class="head" id="head">
        <div class="logo">VI</div><div class="title">Manga Dịch</div><span class="k" id="srv">…</span><div class="dot" id="dot"></div>
      </div>
      <div class="body">
        <button id="detect">🔍 Auto-Detect Pages<span class="k" id="count"></span></button>
        <button id="pick">🎯 Pick Image (Hover & Click)</button>
        <div class="row">
          <button id="visible" class="primary">▶ Translate Visible</button>
          <button id="all">⏩ Dịch cả chương</button>
        </div>
        <button id="toggle">🔁 Toggle Original / VI<span class="k" id="mode"></span></button>
        <label class="switch" id="auto"><span>Tự dịch khi cuộn trang</span><span class="sw" id="autosw"></span></label>
        <div class="stats"><span>Hàng đợi <b id="q">0</b></span><span>Đang dịch <b id="a">0</b></span><span>Xong <b id="d">0</b></span><span>Lỗi <b id="e">0</b></span></div>
      </div>
      <div class="foot">
        <select id="lang" title="Ngôn ngữ gốc">
          <option value="">Ngôn ngữ: theo Web UI</option>
          <option value="auto">Tự động</option>
          <option value="spa">Tây Ban Nha</option>
          <option value="eng">Tiếng Anh</option>
          <option value="jpn">Tiếng Nhật</option>
          <option value="chi_sim">Tiếng Trung</option>
          <option value="kor">Tiếng Hàn</option>
        </select>
        <a id="ui" href="#" target="_blank" rel="noreferrer">Mở Web UI ↗</a>
      </div>
    </div>`;

  const $ = (id) => root.getElementById(id);
  const hud = $('hud');
  if (cfg.hudCollapsed) hud.classList.add('collapsed');

  $('head').onclick = () => {
    hud.classList.toggle('collapsed');
    cfg.hudCollapsed = hud.classList.contains('collapsed');
    saveCfg();
  };
  $('detect').onclick = () => {
    const imgs = detectPages();
    observeAll();
    imgs.forEach((i) => i.classList.add('mt-highlight'));
    setTimeout(() => imgs.forEach((i) => i.classList.remove('mt-highlight')), 1800);
    if (imgs[0]) imgs[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(imgs.length ? `Tìm thấy ${imgs.length} trang` : 'Không tìm thấy trang – dùng Pick Image');
    renderHud();
  };
  $('pick').onclick = startPicking;
  $('visible').onclick = translateVisible;
  $('all').onclick = translateAll;
  $('toggle').onclick = toggleOriginal;
  $('auto').onclick = (e) => {
    e.preventDefault();
    cfg.autoMode = !cfg.autoMode;
    saveCfg();
    if (cfg.autoMode) {
      observeAll();
      // Re-trigger the observer for images already in range
      for (const img of tracked) {
        io.unobserve(img);
        io.observe(img);
      }
    }
    renderHud();
  };
  $('ui').href = cfg.uiUrl;
  $('lang').value = cfg.sourceLang;
  $('lang').onchange = (e) => {
    cfg.sourceLang = e.target.value;
    saveCfg();
  };

  let toastTimer;
  function toast(msg, isErr = false) {
    const t = $('toast');
    t.textContent = msg;
    t.className = `toast show${isErr ? ' err' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = 'toast'), isErr ? 5000 : 2500);
  }

  function renderHud() {
    const count = [...tracked].filter((i) => i.isConnected).length;
    $('count').textContent = count ? `${count} trang` : '';
    $('q').textContent = queue.length;
    $('a').textContent = active;
    $('d').textContent = stats.done;
    $('e').textContent = stats.error;
    $('mode').textContent = showingVI ? 'đang xem VI' : 'đang xem gốc';
    $('pick').classList.toggle('on', picking);
    $('autosw').classList.toggle('on', cfg.autoMode);
  }

  function checkApp() {
    const dot = $('dot');
    if (appAlive()) {
      dot.className = 'dot ok';
      $('srv').textContent = 'Web UI sẵn sàng';
      dot.title = `Tab Web UI đang mở (${cfg.uiUrl})`;
    } else {
      dot.className = 'dot bad';
      $('srv').textContent = 'Web UI chưa mở';
      dot.title = `Mở ${cfg.uiUrl} (npm run dev) – sẽ tự mở khi bạn bấm dịch`;
    }
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  checkApp();
  setInterval(checkApp, 3000);
  observeAll();
  renderHud();
})();
