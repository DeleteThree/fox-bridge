'use strict';
// Runs extension/lock.js against a stub page and a fake clock.
// Run from the project root: node --test tests/lock.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'extension', 'lock.js'), 'utf8');

function element(tag) {
  const listeners = {};
  const el = {
    localName: tag,
    parentNode: null,
    children: [],
    style: { setProperty(name, value) { this[name] = value; } },
    offsetHeight: 0,
    get isConnected() { return this.parentNode ? this.parentNode.isConnected : !!this.isDocumentRoot; },
    append(...nodes) { for (const n of nodes) { n.remove(); n.parentNode = el; el.children.push(n); } },
    remove() {
      if (!el.parentNode) return;
      el.parentNode.children.splice(el.parentNode.children.indexOf(el), 1);
      el.parentNode = null;
    },
    attachShadow() {
      el.shadowRoot = element('#shadow-root');
      Object.defineProperty(el.shadowRoot, 'isConnected', { get: () => el.isConnected });
      return el.shadowRoot;
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, props) {
      const e = Object.assign({ type, isTrusted: true, prevented: false, preventDefault() { this.prevented = true; } }, props);
      for (const fn of listeners[type] || []) fn(e);
      return e;
    },
  };
  return el;
}

function load({ subframe = false, leftover = false } = {}) {
  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const listeners = {};
  const sent = [];
  const messageListeners = [];
  const documentElement = element('html');
  documentElement.isDocumentRoot = true;
  if (leftover) documentElement.append(element('fox-bridge-lock'));
  const document = {
    documentElement,
    createElement: element,
    querySelectorAll: (tag) => documentElement.children.filter((c) => c.localName === tag),
  };
  const window = {
    addEventListener(type, fn, options) { (listeners[type] = listeners[type] || []).push({ fn, options }); },
  };
  window.top = subframe ? {} : window;
  const browser = {
    runtime: {
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
      sendMessage: async (msg) => { sent.push({ ...msg }); },
    },
  };
  const context = vm.createContext({
    window,
    document,
    browser,
    Date: { now: () => now },
    setTimeout: (fn, ms) => { timers.set(nextTimer, { at: now + (ms || 0), fn }); return nextTimer++; },
    clearTimeout: (id) => { timers.delete(id); },
  });
  vm.runInContext(SOURCE, context);

  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  }

  const message = (msg) => messageListeners[0](msg);
  const set = (mode, hidden = false) => message({ foxBridgeLock: true, mode, hidden });

  // A user's event as the window's capture listener sees it.
  function input(type, props) {
    const e = Object.assign({
      type, isTrusted: true, prevented: false, stopped: false, path: [],
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
      composedPath() { return this.path; },
    }, props);
    for (const { fn } of listeners[type] || []) fn(e);
    return e;
  }
  const blocked = (type, props) => {
    const e = input(type, props);
    assert.strictEqual(e.prevented, e.stopped);
    return e.prevented;
  };

  const host = () => documentElement.children.find((c) => c.localName === 'fox-bridge-lock');
  const find = (name, from = host() && host().shadowRoot) => {
    if (!from) return undefined;
    if (from.className === name) return from;
    for (const c of from.children) { const hit = find(name, c); if (hit) return hit; }
    return undefined;
  };

  return { window, documentElement, listeners, sent, message, set, input, blocked, advance, host, find };
}

const TYPES = ['click', 'keydown', 'wheel'];

test('locked: the user is blocked, scripts and Claude are not', () => {
  const page = load();
  page.set('lock');
  for (const type of TYPES) {
    assert.strictEqual(page.blocked(type), true, type);
    assert.strictEqual(page.blocked(type, { isTrusted: false }), false, type);
  }
  page.window.__foxBridgeActing = true;
  for (const type of TYPES) assert.strictEqual(page.blocked(type), false, type);
});

test('nothing is blocked when off or taken over', () => {
  const page = load();
  for (const type of TYPES) assert.strictEqual(page.blocked(type), false, type);
  for (const mode of ['taken', 'off']) {
    page.set('lock');
    page.set(mode);
    for (const type of TYPES) assert.strictEqual(page.blocked(type), false, `${mode} ${type}`);
  }
  assert.strictEqual(page.host(), undefined);
});

test('taken over: only the bar is shown, and it does not expire', () => {
  const page = load();
  page.set('taken');
  page.advance(500000);
  assert.ok(page.find('bar'));
  assert.strictEqual(page.find('catcher'), undefined);
  assert.strictEqual(page.find('border'), undefined);
  assert.strictEqual(page.find('message').textContent, 'You have control. Claude cannot use this tab.');
});

test('pointer events on the bar pass, keys and the wheel do not', () => {
  const page = load();
  page.set('lock');
  const on = { path: [page.find('button'), page.find('bar')] };
  assert.strictEqual(page.blocked('click', on), false);
  assert.strictEqual(page.blocked('pointerdown', on), false);
  assert.strictEqual(page.blocked('wheel', on), true);
  assert.strictEqual(page.blocked('keydown', on), true);
});

test('events the content script fires as trusted are never listened for', () => {
  const page = load();
  for (const type of ['beforeinput', 'input', 'change', 'submit', 'focus', 'blur', 'scroll']) {
    assert.strictEqual(page.listeners[type], undefined, type);
  }
  const [{ options }] = page.listeners.wheel;
  assert.deepStrictEqual({ ...options }, { capture: true, passive: false });
});

test('hidden: border and bar are invisible, the catcher stays and still blocks', () => {
  const page = load();
  page.set('lock', true);
  assert.strictEqual(page.find('border').style.visibility, 'hidden');
  assert.strictEqual(page.find('bar').style.visibility, 'hidden');
  assert.strictEqual(page.find('catcher').style.visibility, undefined);
  assert.strictEqual(page.blocked('click'), true);
  page.advance(5000);
  assert.strictEqual(page.find('border').style.visibility, '');
  assert.strictEqual(page.find('bar').style.visibility, '');
});

test('the lock lifts after 100 s without renewal', () => {
  const page = load();
  page.set('lock');
  page.advance(99000);
  assert.strictEqual(page.blocked('click'), true);
  page.advance(1000);
  assert.strictEqual(page.host(), undefined);
  assert.strictEqual(page.blocked('click'), false);
});

test('a renewal restarts the count', () => {
  const page = load();
  page.set('lock');
  page.advance(90000);
  page.set('lock');
  page.advance(99000);
  assert.ok(page.host());
  assert.strictEqual(page.blocked('click'), true);
  page.advance(1000);
  assert.strictEqual(page.host(), undefined);
});

test('only a real click takes over, and only a real click gives back', () => {
  const page = load();
  page.set('lock');
  const takeOver = page.find('button');
  takeOver.fire('click', { isTrusted: false });
  assert.deepStrictEqual(page.sent, []);
  assert.strictEqual(page.blocked('click'), true);
  assert.strictEqual(takeOver.fire('mousedown').prevented, true);

  takeOver.fire('click');
  assert.deepStrictEqual(page.sent, [{ foxBridgeLockButton: 'takeover' }]);
  assert.strictEqual(page.blocked('click'), false);

  const giveBack = page.find('button');
  assert.strictEqual(giveBack.textContent, 'Give back to Claude');
  giveBack.fire('click');
  assert.deepStrictEqual(page.sent[1], { foxBridgeLockButton: 'giveback' });
  assert.strictEqual(page.host(), undefined);
});

test('an element the page removed comes back, and an old one is cleared on load', () => {
  const page = load({ leftover: true });
  assert.strictEqual(page.host(), undefined);
  page.set('lock');
  page.host().remove();
  page.set('lock');
  assert.ok(page.host());
  assert.strictEqual(page.documentElement.children.length, 1);
});

test('a page restored from the back/forward cache drops the lock', () => {
  const page = load();
  page.set('lock');
  page.input('pageshow', { persisted: true });
  assert.strictEqual(page.host(), undefined);
  assert.strictEqual(page.blocked('click'), false);
});

test('a subframe adds no element but blocks', () => {
  const page = load({ subframe: true });
  page.set('lock');
  assert.strictEqual(page.documentElement.children.length, 0);
  assert.strictEqual(page.blocked('keydown'), true);
});

test('other messages are left for other listeners', async () => {
  const page = load();
  assert.strictEqual(page.message({ foxBridge: true, action: 'read' }), undefined);
  assert.strictEqual(page.message(null), undefined);
  assert.strictEqual(await page.set('lock'), true);
});
