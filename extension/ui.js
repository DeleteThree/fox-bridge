'use strict';
/*
 * Shared by the popup and the setup guide: turns the background script's
 * state into a headline and a checklist that says what to fix.
 */

const HOMEPAGE = browser.runtime.getManifest().homepage_url || '';

function minor(v) { return String(v || '').split('.').slice(0, 2).join('.'); }

// Each step: { state: 'ok' | 'bad' | 'wait', label, help }
function diagnose(s) {
  const steps = [];

  if (s.bridge === 'found') {
    steps.push({ state: 'ok', label: 'Bridge is running on this computer' });
  } else if (s.bridge === 'other') {
    steps.push({
      state: 'bad', label: `Another program is using port ${s.port}`,
      help: `Something that is not Fox Bridge answers on port ${s.port}. Pick another port: change "port" in the bridge's config.json (in the .fox-bridge folder of your user folder) and under Pairing here, then restart Claude Code.`,
    });
  } else if (s.hasToken) {
    steps.push({
      state: 'bad', label: 'Bridge is not running',
      help: 'The bridge only runs while Claude Code is open. Start Claude Code. If this stays red, run "claude mcp list" in a terminal and check that "firefox" is listed; if it is not, run the "claude mcp add" command from the setup guide.',
    });
  } else {
    steps.push({
      state: 'bad', label: 'Bridge not found on this computer',
      help: 'The extension needs a small helper program, started by Claude Code, on the same computer. The setup guide walks through installing it.',
    });
  }

  if (s.connected) {
    steps.push({ state: 'ok', label: 'Paired' });
  } else if (!s.hasToken) {
    steps.push({
      state: 'bad', label: 'Not paired yet',
      help: 'Run "node server.js --setup" in the bridge folder and paste the token it prints under Pairing.',
    });
  } else if (s.tokenRejected) {
    steps.push({
      state: 'bad', label: 'The bridge rejected the token',
      help: 'The saved token does not match this computer\'s bridge. Run "node server.js --setup" again and paste the token it prints.',
    });
  } else {
    steps.push({ state: 'wait', label: 'Token saved', help: 'It will be checked as soon as the bridge is running.' });
  }

  if (s.shared.length) {
    steps.push({ state: 'ok', label: s.shared.length === 1 ? '1 tab shared with Claude' : `${s.shared.length} tabs shared with Claude` });
  } else {
    steps.push({
      state: 'wait', label: 'No tab shared',
      help: 'Optional. Claude can open its own tabs. To let it work in a tab you already have open, use "Share this tab with Claude" in the toolbar popup.',
    });
  }

  let headline;
  if (s.paused) headline = 'Paused. Claude\'s requests are refused.';
  else if (s.connected) headline = 'Connected to Claude Code.';
  else {
    const bad = steps.find((x) => x.state === 'bad');
    headline = bad ? bad.label + '.' : 'Connecting…';
  }

  let notice = '';
  if (s.connected && s.bridgeVersion && minor(s.bridgeVersion) !== minor(s.extensionVersion)) {
    notice = `The bridge is version ${s.bridgeVersion} and this extension is ${s.extensionVersion}. Update the older one so they match.`;
  }

  return { steps, headline, notice, ready: s.connected && !s.paused };
}

function renderChecklist(list, d) {
  list.textContent = '';
  for (const step of d.steps) {
    const li = document.createElement('li');
    li.className = `step ${step.state}`;
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.textContent = step.state === 'ok' ? '✓' : step.state === 'bad' ? '!' : '·';
    const body = document.createElement('div');
    const label = document.createElement('strong');
    label.textContent = step.label;
    body.append(label);
    if (step.help) {
      const help = document.createElement('p');
      help.className = 'hint';
      help.textContent = step.help;
      body.append(help);
    }
    li.append(mark, body);
    list.append(li);
  }
}

// Wires up a token field, port field and save button that write to storage.
async function bindPairing(tokenInput, portInput, saveButton, savedLabel, afterSave) {
  const saved = await browser.storage.local.get({ token: '', port: 38917 });
  tokenInput.value = saved.token;
  portInput.value = saved.port;
  saveButton.addEventListener('click', async () => {
    const token = tokenInput.value.trim();
    if (token && !/^[0-9a-f]{32,}$/i.test(token)) {
      savedLabel.textContent = ' That does not look like a token. Copy the long line of letters and digits that --setup prints.';
      return;
    }
    await browser.storage.local.set({ token, port: Number(portInput.value) || 38917 });
    savedLabel.textContent = ' Saved. Checking…';
    setTimeout(() => { savedLabel.textContent = ' Saved.'; if (afterSave) afterSave(); }, 3500);
  });
}
