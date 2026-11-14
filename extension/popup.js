'use strict';

const $ = (id) => document.getElementById(id);
let currentTab = null;

function canShare(tab) {
  return !!tab && /^https?:/.test(tab.url || '');
}

function render(s) {
  const d = diagnose(s);
  $('dot').className = 'dot' + (s.paused ? ' paused' : s.connected ? ' on' : '');
  $('status').textContent = d.headline;
  $('paused').checked = s.paused;

  // The checklist only appears when something needs fixing.
  $('problems').hidden = s.connected;
  if (!s.connected) renderChecklist($('checklist'), { steps: d.steps.slice(0, 2) });
  $('notice').hidden = !d.notice;
  $('notice').textContent = d.notice;
  if (!s.hasToken || s.tokenRejected) $('setup').open = true;

  const sharedIds = new Set(s.shared.map((t) => t.id));
  const btn = $('shareBtn');
  const isShared = currentTab && sharedIds.has(currentTab.id);
  btn.textContent = isShared ? 'Stop sharing this tab' : 'Share this tab with Claude';
  btn.classList.toggle('active', !!isShared);
  btn.disabled = !isShared && !canShare(currentTab);
  btn.title = btn.disabled ? 'Only web pages (http and https) can be shared.' : '';
  btn.dataset.shared = isShared ? '1' : '';

  const list = $('tabs');
  list.textContent = '';
  for (const t of s.shared) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = t.title;
    name.title = t.url;
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.textContent = 'Stop';
    stop.addEventListener('click', () => ask({ popup: 'unshare', tabId: t.id }));
    li.append(name, stop);
    list.append(li);
  }
  $('noTabs').hidden = s.shared.length > 0;
}

async function ask(msg) {
  render(await browser.runtime.sendMessage(msg));
}

function openGuide(e) {
  if (e) e.preventDefault();
  browser.tabs.create({ url: browser.runtime.getURL('setup.html') });
  window.close();
}

async function init() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  currentTab = tabs[0] || null;

  $('shareBtn').addEventListener('click', () => {
    if (!currentTab) return;
    ask({ popup: $('shareBtn').dataset.shared ? 'unshare' : 'share', tabId: currentTab.id });
  });
  $('paused').addEventListener('change', async (e) => {
    await browser.storage.local.set({ paused: e.target.checked });
    setTimeout(() => ask({ popup: 'state' }), 100);
  });
  $('guide').addEventListener('click', openGuide);
  $('guideLink').addEventListener('click', openGuide);
  await bindPairing($('token'), $('port'), $('save'), $('saved'), () => ask({ popup: 'state' }));

  await ask({ popup: 'state' });
  setInterval(() => ask({ popup: 'state' }).catch(() => {}), 2000);
}

init();
