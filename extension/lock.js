'use strict';
/*
 * Fox Bridge tab lock. Injected into every frame of a tab Claude is working in.
 * The top frame draws a border and a bar; every frame blocks the user's page
 * input until the background script lifts the lock or the user takes over.
 */
(() => {
  if (window.__foxBridgeLockLoaded) return;
  window.__foxBridgeLockLoaded = true;

  const TAG = 'fox-bridge-lock';
  // An element left by an earlier instance of the extension has nobody to remove it.
  for (const old of document.querySelectorAll(TAG)) old.remove();

  const EXPIRE_MS = 100000; // without renewal the lock lifts by itself, so the user is never stuck
  const UNHIDE_MS = 5000;
  const ORANGE = '#d9480f';
  const isTop = window === window.top;

  let mode = 'off';
  let hidden = false;
  let expires = 0;
  let expireTimer = null;
  let unhideTimer = null;
  let ui = null; // built on first use, top frame only

  // --- the bar and border --------------------------------------------------

  function make(tag, name, style) {
    const el = document.createElement(tag);
    el.className = name;
    Object.assign(el.style, style);
    return el;
  }

  function makeBar(message, label, send, next) {
    const bar = make('div', 'bar', {
      position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', pointerEvents: 'auto',
      display: 'flex', alignItems: 'center', gap: '12px', padding: '6px 8px 6px 14px', whiteSpace: 'nowrap',
      background: '#fff', color: '#1a1a1a', border: `2px solid ${ORANGE}`, borderRadius: '8px',
      boxShadow: '0 2px 12px rgba(0, 0, 0, 0.3)', font: '13px system-ui, sans-serif',
    });
    const words = make('span', 'message', {});
    words.textContent = message;
    const button = make('button', 'button', {
      font: 'inherit', fontWeight: '600', color: '#fff', background: ORANGE,
      border: '0', borderRadius: '5px', padding: '5px 12px', cursor: 'pointer',
    });
    button.type = 'button';
    button.textContent = label;
    // Keeps the focus in whatever field of the page had it.
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', (e) => {
      if (!e.isTrusted) return; // neither page scripts nor Claude may press it
      apply(next, false);
      browser.runtime.sendMessage({ foxBridgeLockButton: send }).catch(() => {});
    });
    bar.append(words, button);
    return bar;
  }

  function build() {
    const host = document.createElement(TAG);
    // Important, so that no page style sheet can hide the way out.
    for (const [name, value] of [['all', 'initial'], ['position', 'fixed'], ['inset', '0'],
      ['z-index', '2147483647'], ['pointer-events', 'none']]) host.style.setProperty(name, value, 'important');
    const root = host.attachShadow({ mode: 'open' });

    // If this script dies with the extension, only CSS is left to lift the lock. Nothing inside
    // the wrapper may set visibility: visible, or it would outlast this.
    const css = document.createElement('style');
    css.textContent = '@keyframes fox-bridge-expire { from, to { visibility: hidden; } }\n'
      + `.wrap { animation: fox-bridge-expire 0s linear ${EXPIRE_MS / 1000}s forwards; }`;

    const wrap = make('div', 'wrap', {});
    // Covers frames, hover effects and inner scrollbars, which event blocking alone would not.
    const catcher = make('div', 'catcher', { position: 'fixed', inset: '0', pointerEvents: 'auto', background: 'transparent' });
    const border = make('div', 'border', { position: 'fixed', inset: '0', pointerEvents: 'none', boxSizing: 'border-box', border: `4px solid ${ORANGE}` });
    const lockBar = makeBar('Claude is working in this tab', 'Take over', 'takeover', 'taken');
    wrap.append(catcher, border, lockBar);
    const takenBar = makeBar('You have control. Claude cannot use this tab.', 'Give back to Claude', 'giveback', 'off');
    root.append(css);
    return { host, root, wrap, border, lockBar, takenBar };
  }

  function paintHidden() {
    if (!ui) return;
    // Removed rather than set to visible, which would override the CSS expiry.
    for (const el of [ui.border, ui.lockBar, ui.takenBar]) el.style.visibility = hidden ? 'hidden' : '';
  }

  function render() {
    if (mode === 'off') {
      if (ui) ui.host.remove();
      return;
    }
    if (!ui) ui = build();
    const [wanted, other] = mode === 'lock' ? [ui.wrap, ui.takenBar] : [ui.takenBar, ui.wrap];
    other.remove();
    if (wanted.parentNode !== ui.root) ui.root.append(wanted);
    if (!ui.host.isConnected) document.documentElement.append(ui.host);
    paintHidden();
    if (mode === 'lock') { // restart the CSS countdown
      ui.wrap.style.animation = 'none';
      void ui.wrap.offsetHeight;
      ui.wrap.style.animation = '';
    }
  }

  // --- state ---------------------------------------------------------------

  function apply(nextMode, nextHidden) {
    mode = nextMode === 'lock' || nextMode === 'taken' ? nextMode : 'off';
    hidden = nextHidden;
    clearTimeout(expireTimer);
    clearTimeout(unhideTimer);
    expires = mode === 'lock' ? Date.now() + EXPIRE_MS : 0;
    if (mode === 'lock') expireTimer = setTimeout(() => apply('off', false), EXPIRE_MS);
    // A screenshot that never reports back must not leave the bar invisible.
    if (hidden) unhideTimer = setTimeout(() => { hidden = false; paintHidden(); }, UNHIDE_MS);
    if (isTop) render();
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.foxBridgeLock !== true) return undefined; // leave it to the other listeners
    apply(msg.mode, msg.hidden === true);
    // Flushes style so that a screenshot taken after the reply sees the change. No waiting for
    // frames or timers: they stall in background tabs.
    void document.documentElement.offsetHeight;
    return Promise.resolve(true);
  });

  // A page restored from the back/forward cache carries an old state.
  window.addEventListener('pageshow', (e) => { if (e.persisted) apply('off', false); });

  // --- blocking ------------------------------------------------------------

  // beforeinput, input, change, submit, focus, scroll and selection events are left alone: the
  // content script's own calls fire trusted ones.
  const POINTER = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'pointerover',
    'mouseover', 'click', 'dblclick', 'auxclick', 'touchstart', 'touchmove', 'touchend'];
  const OTHER = ['contextmenu', 'wheel', 'keydown', 'keypress', 'keyup', 'paste', 'cut', 'dragstart',
    'dragenter', 'dragover', 'drop'];

  function block(e) {
    if (mode !== 'lock' || Date.now() >= expires || !e.isTrusted || window.__foxBridgeActing) return;
    if (ui && POINTER.includes(e.type) && e.composedPath().includes(ui.lockBar)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  for (const type of POINTER.concat(OTHER)) window.addEventListener(type, block, { capture: true, passive: false });
})();
