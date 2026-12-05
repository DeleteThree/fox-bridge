'use strict';
// The tab lock's lifecycle in extension/background.js, against a stub browser and a fake clock.
// Run from the project root: node --test tests/activity-lock.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
const flush = () => new Promise((r) => setImmediate(r));
const HOME = 'moz-extension://test/';
const POPUP = { url: `${HOME}popup.html` };
const PAGE = { url: 'https://example.test/', tab: { id: 1 }, frameId: 0 };
const never = () => new Promise(() => {});

function load({ hangInject = false, hangLockMessage = false } = {}) {
  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const reports = [];
  const log = [];     // lock messages and captures, in order
  const waiting = {}; // evaluate code 'wait...' -> function that lets it finish
  const faults = { capture: false };
  const event = () => {
    const listeners = [];
    return { addListener: (f) => listeners.push(f), fire: (...a) => listeners.map((f) => f(...a)) };
  };
  const browser = {
    runtime: { getManifest: () => ({ version: 'test' }), getURL: (p) => HOME + p, onMessage: event(), onInstalled: event() },
    storage: { local: { get: never }, onChanged: event() }, // keeps the poll loop from starting
    windows: { onRemoved: event() },
    webNavigation: { onDOMContentLoaded: event(), getAllFrames: async () => [] },
    browserAction: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: {
      onCreated: event(), onRemoved: event(), onUpdated: event(),
      create: async () => ({ id: 1 }),
      remove: async () => {},
      get: async (id) => ({ id, url: 'https://example.test/', title: 'Example', active: true, status: 'complete' }),
      getZoom: async () => 1,
      captureTab: async () => {
        log.push({ capture: true });
        if (faults.capture) throw new Error('no picture');
        return 'data:image/jpeg;base64,AAAA';
      },
      executeScript: (id, { file, code }) => {
        if (file === '/content.js' && faults.onContent) return Promise.resolve(faults.onContent()).then(() => []);
        if (file) return file === '/lock.js' && hangInject ? never() : Promise.resolve([]);
        if (code.startsWith('wait')) return new Promise((r) => { waiting[code] = () => r(['waited']); });
        if (code === 'hang') return never();
        return Promise.resolve([code.startsWith('[window') ? [800, 600, 1] : 'ran']);
      },
      sendMessage: (id, msg) => {
        if (!msg.foxBridgeLock) return Promise.resolve({ value: 'page words' });
        log.push({ id, mode: msg.mode, hidden: msg.hidden, at: now });
        return hangLockMessage ? never() : Promise.resolve(true);
      },
    },
  };
  const context = vm.createContext({
    browser,
    URL,
    Date: { now: () => now },
    setTimeout: (fn, ms) => { timers.set(nextTimer, { at: now + (ms || 0), fn }); return nextTimer++; },
    clearTimeout: (id) => { timers.delete(id); },
    AbortController,
    fetch: (url, opts) => { reports.push(JSON.parse(opts.body)); return Promise.resolve({}); },
  });
  vm.runInContext(SOURCE, context);

  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      await flush();
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
    await flush();
  }

  let n = 0;
  const send = (name, args) => { const id = `c${++n}`; context.accept({ id, name, args }); return id; };
  const run = async (name, args, ms = 1000) => { const id = send(name, args); await advance(ms); return reply(id); };
  const reply = (id) => reports.find((r) => r.id === id);
  const message = async (msg, sender) => { const [r] = browser.runtime.onMessage.fire(msg, sender); await flush(); return r; };
  const messages = () => log.filter((m) => m.mode);
  const last = () => messages().pop();
  const evaluate = (code = 'quick') => run('evaluate', { tabId: 1, code });
  return { send, run, reply, advance, message, messages, last, evaluate, log, waiting, faults, browser, context, timers };
}

async function withSharedTab(options) {
  const ext = load(options);
  await ext.run('tab_open', {}, 0);
  return ext;
}

const take = (ext) => ext.message({ foxBridgeLockButton: 'takeover' }, PAGE);
const give = (ext) => ext.message({ foxBridgeLockButton: 'giveback' }, PAGE);
const paused = (ext) => ext.browser.storage.onChanged.fire({ paused: { newValue: true } }, 'local');

test('a blank tab is not locked', async () => {
  const ext = await withSharedTab();
  assert.strictEqual(ext.messages().length, 0);
});

test('a command locks the tab, and the lock lifts 30s after it finishes', async () => {
  const ext = await withSharedTab();
  const id = ext.send('evaluate', { tabId: 1, code: 'quick' });
  await ext.advance(0);
  assert.strictEqual(ext.reply(id).ok, true);
  assert.strictEqual(ext.last().mode, 'lock');
  await ext.advance(29999);
  assert.strictEqual(ext.last().mode, 'lock');
  await ext.advance(1);
  assert.strictEqual(ext.last().mode, 'off');
  assert.strictEqual(ext.last().at, 30000);
  assert.strictEqual(ext.timers.size, 0);
});

test('opening a URL locks the new tab until 30s after the load', async () => {
  const ext = load();
  const r = await ext.run('tab_open', { url: 'https://example.test/' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(ext.messages()[0].mode, 'lock');
  await ext.advance(31000);
  assert.strictEqual(ext.last().mode, 'off');
});

test('a command running over 30s stays locked; one abandoned at 60s is unlocked 30s later', async () => {
  const ext = await withSharedTab();
  const id = ext.send('evaluate', { tabId: 1, code: 'hang' });
  await ext.advance(59999);
  assert.ok(ext.messages().every((m) => m.mode === 'lock'));
  await ext.advance(1);
  assert.strictEqual(ext.reply(id).ok, false);
  await ext.advance(29999);
  assert.strictEqual(ext.last().mode, 'lock');
  await ext.advance(1);
  assert.strictEqual(ext.last().mode, 'off');
});

test('a take-over while the page script is going in stops the action', async () => {
  const ext = await withSharedTab();
  let sent = 0;
  const forward = ext.browser.tabs.sendMessage;
  ext.browser.tabs.sendMessage = (id, msg) => { if (msg.foxBridge) sent++; return forward(id, msg); };
  ext.faults.onContent = () => take(ext);
  const r = await ext.run('select_option', { tabId: 1, ref: 1, value: 'a' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /taken over/);
  assert.strictEqual(sent, 0);
});

test('a tab opened from a taken-over tab is taken over too', async () => {
  const ext = await withSharedTab();
  await take(ext);
  ext.browser.tabs.onCreated.fire({ id: 2, openerTabId: 1 });
  await ext.advance(0);
  assert.strictEqual(ext.last().id, 2);
  assert.strictEqual(ext.last().mode, 'taken');
  const r = await ext.run('read_page', { tabId: 2 });
  assert.match(r.error, /taken over tab 2/);
});

test('tabs_list and tab_close do not lock', async () => {
  const ext = await withSharedTab();
  await ext.run('tabs_list', { tabId: 1 });
  await ext.run('tab_close', { tabId: 1 });
  assert.ok(ext.messages().every((m) => m.mode !== 'lock'));
});

for (const fault of ['hangInject', 'hangLockMessage']) {
  test(`a lock that never answers does not stop the command (${fault})`, async () => {
    const ext = await withSharedTab({ [fault]: true });
    const r = await ext.run('evaluate', { tabId: 1, code: 'quick' }, 1000);
    assert.strictEqual(r.ok, true);
    const shot = await ext.run('screenshot', { tabId: 1 }, 3000);
    assert.strictEqual(shot.ok, true);
  });
}

test('Take over refuses further commands until Give back', async () => {
  const ext = await withSharedTab();
  await ext.evaluate();
  await take(ext);
  assert.strictEqual(ext.last().mode, 'taken');
  for (const [name, args] of [['read_page', {}], ['evaluate', { code: 'quick' }], ['tab_close', {}]]) {
    const r = await ext.run(name, Object.assign({ tabId: 1 }, args));
    assert.strictEqual(r.ok, false, name);
    assert.match(r.error, /The user has taken over tab 1\./);
  }
  assert.match((await ext.run('tabs_list')).result.text, /\(the user has taken over\)/);
  await ext.advance(100000);
  assert.strictEqual(ext.last().mode, 'taken');
  await give(ext);
  assert.strictEqual(ext.last().mode, 'off');
  assert.strictEqual((await ext.run('read_page', { tabId: 1 })).ok, true);
});

test('stopping and sharing again from the popup ends a take-over; share() alone does not', async () => {
  const ext = await withSharedTab();
  await take(ext);
  ext.context.share(1); // what resize_window does in mid-command
  assert.strictEqual((await ext.evaluate()).ok, false);
  await ext.message({ popup: 'unshare', tabId: 1 }, POPUP);
  assert.strictEqual(ext.last().mode, 'off');
  await ext.message({ popup: 'share', tabId: 1 }, POPUP);
  assert.strictEqual((await ext.evaluate()).ok, true);
});

test('Take over during a running command adds a note to its result', async () => {
  const ext = await withSharedTab();
  const id = ext.send('evaluate', { tabId: 1, code: 'wait' });
  await ext.advance(0);
  await take(ext);
  ext.waiting.wait();
  await ext.advance(0);
  assert.match(ext.reply(id).result.text, /waited[\s\S]*the user took over this tab during this command/);
  await ext.advance(100000);
  assert.strictEqual(ext.last().mode, 'taken');
});

test('Take over while a new tab is loading adds the note too', async () => {
  const ext = load();
  const id = ext.send('tab_open', { url: 'https://example.test/' });
  await ext.advance(0);
  await take(ext);
  await ext.advance(1000);
  assert.match(ext.reply(id).result.text, /the user took over this tab/);
});

test('messages from the wrong sender are ignored', async () => {
  const ext = await withSharedTab();
  await ext.message({ foxBridgeLockButton: 'takeover' }, Object.assign({}, PAGE, { frameId: 3 }));
  assert.strictEqual((await ext.evaluate()).ok, true);
  await take(ext);
  assert.strictEqual(await ext.message({ popup: 'share', tabId: 1 }, PAGE), undefined);
  await ext.message({ popup: 'unshare', tabId: 1 }, PAGE);
  assert.match((await ext.evaluate()).error, /taken over/);
});

for (const [what, stop] of [['Pause', paused], ['unshare', (ext) => ext.message({ popup: 'unshare', tabId: 1 }, POPUP)]]) {
  test(`${what} lifts the lock at once and the finishing command does not restore it`, async () => {
    const ext = await withSharedTab();
    ext.send('evaluate', { tabId: 1, code: 'wait' });
    await ext.advance(0);
    await stop(ext);
    await flush();
    assert.strictEqual(ext.last().mode, 'off');
    const count = ext.messages().length;
    ext.waiting.wait();
    await ext.advance(100000);
    assert.ok(ext.messages().slice(count).every((m) => m.mode !== 'lock'));
    assert.strictEqual(ext.timers.size, 0);
  });
}

test('navigation re-sends the lock only to locked tabs', async () => {
  const ext = await withSharedTab();
  const navigate = async () => {
    ext.browser.webNavigation.onDOMContentLoaded.fire({ tabId: 1, frameId: 0 });
    ext.browser.tabs.onUpdated.fire(1, { status: 'complete' });
    await flush();
  };
  await navigate();
  assert.strictEqual(ext.messages().length, 0);
  await ext.evaluate();
  const count = ext.messages().length;
  await navigate();
  assert.deepStrictEqual(ext.messages().slice(count).map((m) => m.mode), ['lock', 'lock']);
  await ext.advance(30000); // navigating did not push the unlock back
  assert.strictEqual(ext.last().mode, 'off');
  const after = ext.messages().length;
  await navigate();
  assert.strictEqual(ext.messages().length, after);
});

test('a closed tab leaves no lock timer', async () => {
  const ext = await withSharedTab();
  await ext.evaluate();
  ext.browser.tabs.onRemoved.fire(1);
  assert.strictEqual(ext.timers.size, 0);
});

for (const broken of [false, true]) {
  test(`the lock is hidden around a screenshot${broken ? ', also when the capture fails' : ''}`, async () => {
    const ext = await withSharedTab();
    ext.faults.capture = broken;
    const r = await ext.run('screenshot', { tabId: 1 });
    assert.strictEqual(r.ok, !broken);
    const at = ext.log.findIndex((m) => m.capture);
    assert.strictEqual(ext.log[at - 1].hidden, true);
    assert.strictEqual(ext.log[at + 1].hidden, false);
  });
}
