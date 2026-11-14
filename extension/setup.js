'use strict';

const $ = (id) => document.getElementById(id);

async function refresh() {
  const s = await browser.runtime.sendMessage({ popup: 'state' });
  const d = diagnose(s);
  $('headline').textContent = d.headline;
  renderChecklist($('checklist'), d);
  $('notice').hidden = !d.notice;
  $('notice').textContent = d.notice;
  $('ready').hidden = !d.ready;
}

async function init() {
  if (HOMEPAGE) {
    $('homepage').href = HOMEPAGE;
    $('homepage').textContent = HOMEPAGE;
    $('downloadKnown').hidden = false;
    $('downloadUnknown').hidden = true;
  }
  await bindPairing($('token'), $('port'), $('save'), $('saved'), refresh);
  await refresh();
  setInterval(() => refresh().catch(() => {}), 2000);
}

init();
