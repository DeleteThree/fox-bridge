'use strict';
// Runs extension/background.js against a stub browser and a fake clock.
// Run from the project root: node --test tests/command-queue.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
const flush = () => new Promise((r) => setImmediate(r));

function load({ stallReportOf } = {}) {
  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const reports = [];
  const scripts = []; // code of every evaluate that reached the browser
  const event = { addListener() {} };
  const browser = {
    runtime: { getManifest: () => ({ version: 'test' }), getURL: (p) => `moz-extension://test/${p}`, onMessage: event, onInstalled: event },
    storage: { local: { get: () => new Promise(() => {}) }, onChanged: event }, // keeps the poll loop from starting
    windows: { onRemoved: event },
    webNavigation: { onDOMContentLoaded: event },
    browserAction: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: {
      onCreated: event, onRemoved: event, onUpdated: event,
      create: async () => ({ id: 1 }),
      get: async (id) => ({ id, url: 'https://example.test/', title: 'Example', active: true }),
      sendMessage: async () => true,
      executeScript: (id, { code }) => {
        if (code === undefined) return Promise.resolve([]); // the lock script, injected as a file
        scripts.push(code);
        return code === 'hang' ? new Promise(() => {}) : Promise.resolve(['ran']);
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
    fetch: (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.id === stallReportOf) { // the bridge never answers this one
        return new Promise((_, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
      }
      reports.push(body);
      return Promise.resolve({});
    },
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
  const reply = (id) => reports.find((r) => r.id === id);
  return { send, reply, advance, scripts, timers };
}

async function withSharedTab(options) {
  const ext = load(options);
  ext.send('tab_open', {});
  await ext.advance(0);
  return ext;
}

test('a command that never finishes is reported as failed and the next one still runs', async () => {
  const ext = await withSharedTab();
  const hung = ext.send('evaluate', { tabId: 1, code: 'hang' });
  const next = ext.send('tabs_list');
  await ext.advance(74000); // the bridge gives up at 75s
  assert.strictEqual(ext.reply(hung).ok, false);
  assert.match(ext.reply(hung).error, /"evaluate" did not finish within 60s/);
  assert.strictEqual(ext.reply(next).ok, true);
});

test('a command the bridge has already given up on is not run late', async () => {
  const ext = await withSharedTab();
  ext.send('evaluate', { tabId: 1, code: 'hang' });
  ext.send('evaluate', { tabId: 1, code: 'hang' });
  const late = ext.send('evaluate', { tabId: 1, code: 'late' });
  await ext.advance(130000);
  assert.ok(!ext.scripts.includes('late'));
  assert.strictEqual(ext.reply(late).ok, false);
  assert.match(ext.reply(late).error, /was not run/);
});

test('a command that waited in line is answered before the bridge gives up', async () => {
  const ext = await withSharedTab();
  ext.send('evaluate', { tabId: 1, code: 'hang' });
  const second = ext.send('evaluate', { tabId: 1, code: 'hang' });
  await ext.advance(74000);
  assert.ok(ext.reply(second), 'no answer within 74s of being sent');
  assert.match(ext.reply(second).error, /did not finish within 12s/);
});

test('a result the bridge never accepts does not hold up the next command', async () => {
  const ext = await withSharedTab({ stallReportOf: 'c2' });
  ext.send('evaluate', { tabId: 1, code: 'quick' });
  const next = ext.send('tabs_list');
  await ext.advance(30000);
  assert.strictEqual(ext.reply(next).ok, true);
});

test('a command that finishes in time leaves no timer behind', async () => {
  const ext = await withSharedTab();
  const id = ext.send('evaluate', { tabId: 1, code: 'quick' });
  await ext.advance(0);
  assert.strictEqual(ext.reply(id).ok, true);
  await ext.advance(30000); // the tab lock's idle timer; a leaked 60s limit timer would remain
  assert.strictEqual(ext.timers.size, 0);
});
