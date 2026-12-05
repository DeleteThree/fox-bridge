# Activity lock: implementation plan

Spec: `docs/superpowers/specs/2026-12-05-activity-lock-design.md`

## Header

**Goal:** while Claude is active in a tab, show a border and a "Claude is working" bar and block the user's page clicks, typing and scrolling. **Take over** unlocks and refuses Claude until **Give back**. The lock lifts 30 s after the last command finishes. The user must never be stuck locked out; the lock must not show in screenshots or page reads, or block Claude's actions.

**Project:** `C:\Tools\fox-bridge`. Firefox MV2 extension (`extension/`, Firefox 140+) plus a Node bridge. No dependencies, no build step, no new permissions. `'use strict'`, 2-space indent, single quotes, short "why" comments.

**Working tree:** holds uncommitted 0.3.1 work (command time limits in `background.js`, version bumps, README line, `tests/command-queue.test.js`). Build on it, never revert it. Version stays 0.3.1. No git commit, branch or push.

**Files:** new `extension/lock.js`, `tests/lock.test.js`, `tests/activity-lock.test.js`; edit `extension/content.js`, `extension/background.js`, `tests/command-queue.test.js`, `README.md`, `SECURITY.md`.

**Shared contract (Task 1 builds the page side, Task 2 the background):**
- `lock.js` is injected by the background into all frames, next to `content.js` (same isolated world).
- Background to tab (all frames): `{ foxBridgeLock: true, mode: 'lock' | 'taken' | 'off', hidden: boolean }`. Each message is the full current state. Not sent with `foxBridge: true`.
- Page to background (top frame only): `{ foxBridgeLockButton: 'takeover' | 'giveback' }`.
- The in-page element is `<fox-bridge-lock>`, appended to `document.documentElement`.
- `content.js` sets `window.__foxBridgeActing = true` while it runs an action; `lock.js` blocks nothing then.

**Tests:** `node --test tests/<file>.test.js` from the project root.

## Task 1: In-page lock (`lock.js`) and `content.js` changes

### `extension/lock.js` (new)
An IIFE guarded by `window.__foxBridgeLockLoaded`. On load, remove any `fox-bridge-lock` element left by an earlier instance of the extension.

**State:** mode (`off`, `lock`, `taken`), `hidden`, an expiry time.

**Messages:** `browser.runtime.onMessage`: return `undefined` for anything without `foxBridgeLock === true` (other listeners must be able to answer). Otherwise apply `mode`/`hidden` idempotently and return `Promise.resolve(true)`. Before replying, force a style flush (read `offsetHeight`) so a screenshot sees the change. Do not wait on `requestAnimationFrame` or page timers (stalled in background tabs).

**UI, top frame only (`window === window.top`); subframes only block events:**
- Host `<fox-bridge-lock>` with an open shadow root. Style the host inline (`all: initial`, fixed, `inset: 0`, maximum z-index, `pointer-events: none`). Style elements through `element.style`.
- `lock` mode: a wrapper holding (a) a transparent full-viewport catcher with `pointer-events: auto` (covers frames, hover and inner scrollbars), (b) an orange `#d9480f` border with `pointer-events: none`, (c) a small top-center bar, `pointer-events: auto`, text "Claude is working in this tab", button "Take over".
- `taken` mode: no catcher, no border, no blocking; only the bar, "You have control. Claude cannot use this tab.", button "Give back to Claude". It does not expire.
- `off`: remove the host.
- `hidden: true`: set `visibility: hidden` on border and bar only. Catcher and blocking stay. Unhide by removing the property (never set `visible`, which would defeat the expiry below). Unhide by itself after 5 s.
- Re-append the host on any `lock`/`taken` message if the page removed it.
- Buttons act only when `event.isTrusted` (neither page scripts nor Claude may press them). Switch mode locally at once (`takeover`: to `taken`; `giveback`: to `off`), then `browser.runtime.sendMessage({ foxBridgeLockButton })`. `preventDefault` on the buttons' `mousedown` so they never take focus from the page's field.

**Blocking:** register once, on `window`, capture phase, `{ capture: true, passive: false }`. Types: `pointerdown pointerup pointermove mousedown mouseup mousemove pointerover mouseover click dblclick auxclick contextmenu wheel touchstart touchmove touchend keydown keypress keyup paste cut dragstart dragenter dragover drop`.
- Block (`preventDefault` and `stopImmediatePropagation`) only when mode is `lock`, the expiry has not passed, `e.isTrusted` is true and `window.__foxBridgeActing` is not set.
- Never listen for or block `beforeinput`, `input`, `change`, `submit`, `focus`/`blur`, `scroll`, selection events: `execCommand`, `requestSubmit`, `focus` and `scrollIntoView` used by `content.js` fire trusted versions of these.
- Exception: pointer, mouse, click and touch events whose `composedPath()` includes the bar pass through. `wheel` and keys never pass.

**Self-removal after 100 s without a `lock` message**, in two independent ways:
1. JS: a timer removes the lock and sets mode `off`; the blocker also compares `Date.now()` with the expiry.
2. CSS, because after an extension reload or removal the script may be dead while the DOM stays: a `<style>` in the shadow root with a keyframe that sets `visibility: hidden`, applied to the lock-mode wrapper as `animation: <name> 0s linear 100s forwards`. Each `lock` message restarts it (set inline `animation: none`, force reflow, clear).

Also on `pageshow` with `persisted` (back/forward cache), drop to `off`; the background re-applies if needed.

### `extension/content.js`
- Add `'fox-bridge-lock'` to `SKIP` (line 37) so `read()` never walks the lock or its shadow root (`openOrClosedShadowRoot`, line 193), including when there is no `body`.
- Add a helper `pointAt(x, y)`: the first element of `document.elementsFromPoint(x, y)` whose `localName` is not `fox-bridge-lock`, or `null`. Use it instead of `document.elementFromPoint` in `click` (line 277) and in the scroll pane lookup in `scroll` (line 502). Keep the "Nothing at x,y" error.
- In the dispatch listener (lines 521-527) set `window.__foxBridgeActing = true` around the synchronous action and reset it in `finally`.

### Tests: `tests/lock.test.js` (new)
Load `extension/lock.js` with `vm` and a small hand-written stub (window with `top` and `addEventListener`, document with `createElement`/`documentElement`, elements with `style`, `append`, `remove`, `attachShadow`, listeners; fake `Date`/`setTimeout`; stub `browser.runtime`). Check:
- locked: a trusted click, keydown and wheel are prevented and stopped; untrusted ones are not; nothing is blocked while `__foxBridgeActing` is set or in `off`/`taken`;
- no listener is registered for `beforeinput`, `input`, `change`, `submit`, `focus`;
- `hidden: true` hides border and bar, leaves the catcher, still blocks;
- 100 s without renewal removes the lock; a renewal at 90 s restarts the count;
- an untrusted click on Take over does nothing; a trusted one sends `takeover` and stops blocking;
- a subframe (`window !== window.top`) adds no element but blocks;
- non-lock messages get `undefined`.

### Commands
`node --check extension/lock.js`, `node --check extension/content.js`, `node --test tests/lock.test.js`, then the existing suite: `node --test tests/command-queue.test.js tests/lock.test.js`.

Run only the tests named in this task, and the existing suite once at the end of the task. No mutation testing, and no screenshots or headless-browser runs, unless this task says so. Keep command output short (for example `| tail -30` or a grep); never print whole logs or large files. In PHP projects, run `php -l` on every PHP file the task changed.

## Task 2: Lock lifecycle in `background.js`, tests, docs

`extension/lock.js` already exists (see the shared contract in the header).

### State and helpers (`extension/background.js`)
- `state.locks`: `Map` tabId to timer id (tab is locked). `state.taken`: `Set` of tab ids the user took over. `state.shooting`: tab id being captured, or `null`. Constant `IDLE_UNLOCK_MS = 30000`.
- `bounded(promise, ms = 1000)`: waits at most `ms`, swallows errors, always clears its timer. A lock problem (restricted page, `about:blank`, hung or still-loading page) must never fail or stall a command.
- `syncLock(tabId)`: if the tab is in `locks` or `taken`, first inject `/lock.js` (`allFrames`, `matchAboutBlank`, `runAt: 'document_end'`; fall back to the top frame as `inject()` does). Then compute the message **after** the injection, from current state (`taken`, else `locks`, else `off`; `hidden: state.shooting === tabId`), and `tabs.sendMessage` it with no `frameId`. (So a release during injection is not undone.) All errors swallowed.
- `lockTab(tabId)`: (re)arm a backstop timer of `RUN_LIMIT_MS + IDLE_UNLOCK_MS` that calls `releaseLock`, store it in `locks`, return `bounded(syncLock(tabId))`. The backstop guarantees that no path, including a command abandoned by the 60 s limit that keeps running, leaves a lock on forever.
- `lockIdle(tabId)`: only if still in `locks`: replace the timer with `IDLE_UNLOCK_MS`, and `syncLock` without awaiting (renews the page's 100 s). No heartbeat needed.
- `releaseLock(tabId)`: clear timer, delete from `locks`, `syncLock`.

### Wiring
- `accept` (lines 498-512): after the paused and unknown-command checks, `tabId = Number(cmd.args && cmd.args.tabId)`. Lock when the name is not `tabs_list` or `tab_close`, the tab is in `controlled` and not in `taken`. The job given to `withLimit` is "await `lockTab`, then run the command"; compute `ms` as now. Call `lockIdle` in a `finally` around `withLimit`, before `report`, so the 30 s count from when the command finishes and cannot expire during it.
- `tab_open` (line 262): after `share`, when a URL was given, `await lockTab(tab.id)`, and call `lockIdle(tab.id)` when the command ends (`try/finally` around the load wait). A blank tab is not locked.
- If the tab is in `taken` after a successful command that targeted it (the user pressed Take over while it ran), append to the result `text`: the user took over this tab during the command; further commands on it are refused until they give it back.
- `requireTab` (lines 72-80): after the `controlled` check, fail for a `taken` tab with a message such as "The user has taken over tab N. Claude cannot read or operate it until they press Give back to Claude in the page, or stop sharing and share it again from the popup. Ask them, and do not work around this." This covers every command with a tabId, `tab_close` included, and a running command's next `inPage` call.
- `tabs_list`: mark taken tabs "(the user has taken over)".
- `screenshot` (lines 299-321): around `captureTab` only, set `state.shooting = tab.id` and `await bounded(syncLock(tab.id))`; in `finally` clear it and sync again. Skip both syncs if the tab is not in `locks`.
- Navigation: add `browser.webNavigation.onDOMContentLoaded` (call `syncLock(details.tabId)` if the tab is in `locks` or `taken`; covers new frames too) and do the same in the existing `tabs.onUpdated` listener when `change.status === 'complete'`. Neither re-arms the background timer.
- `tabs.onRemoved`: clear the timer; delete from `locks` and `taken`.
- Pause: in `storage.onChanged`, when `paused` becomes true, `releaseLock` every locked tab at once. `taken` is kept.
- `unshare(id)`: also delete from `taken`, then `releaseLock(id)` (this sends `off`, removing a "You have control" bar too). Do **not** clear `taken` in `share()`: `resize_window` calls it mid-command. Clear it in the popup `share` message branch, then `syncLock`.
- `runtime.onMessage` (lines 581-601): extend this one listener (it is `async`, so a second listener would compete for replies) to take `(msg, sender)`.
  - `msg.foxBridgeLockButton` from `sender.tab` with `sender.frameId === 0`, for a controlled tab: `takeover` adds to `taken`, then `releaseLock`; `giveback` deletes from `taken`, then `syncLock`. It acts only on `sender.tab.id`.
  - `msg.popup` messages: accept only if `sender.url` starts with `browser.runtime.getURL('')`. Otherwise `evaluate`, which runs in the content-script world, could re-share a taken tab. `popup.js` and `setup.js` are extension pages and need no change.

### Tests
`tests/command-queue.test.js`:
- add stubs as needed (`browser.webNavigation.onDOMContentLoaded`, `tabs.sendMessage`, `runtime.getURL`); `executeScript` calls with `file` and no `code` must not disturb the `scripts` assertions;
- "a command that finishes in time leaves no timer behind" now has the idle timer: advance 30000 ms, then assert `timers.size === 0` (still catches a leaked 60 s limit timer).

`tests/activity-lock.test.js` (new, same `vm` + fake clock approach; stubs keep the listeners so tests can fire them, and record messages sent to tabs). Check:
- a command on a shared tab sends `lock`; `off` follows 30 s after it finishes, not before;
- a command running over 30 s stays locked; one abandoned at 60 s is unlocked 30 s later;
- `tabs_list` and `tab_close` send no `lock`; a lock injection or message that never resolves does not stop the command;
- Take over: `off` or `taken` sent, later `read_page`, `evaluate` and `tab_close` fail with the take-over message; Give back restores; popup unshare then share restores; `resize_window`'s internal `share` does not (assert on `share()` keeping `taken`);
- Take over during a running command adds the note to its result;
- a popup message from a web page URL is ignored; a button message from a subframe is ignored;
- Pause and unshare send `off` at once, and no later `lock` follows from the finishing command;
- navigation events re-send `lock` only for locked tabs;
- screenshot: `hidden: true` is sent before `captureTab`, `hidden: false` after, also when capture throws.

### Docs
- `README.md`: in "What Claude can touch", a short paragraph: border, bar, blocked clicks/typing/scrolling while Claude is active; unlocks about 30 s after the last command; Take over / Give back (or stop sharing and share again); Pause and Stop sharing unlock at once. In "Limits": covers the page only, not Firefox's toolbar or tabs; clicks during page loading can get through; pages extensions cannot script and `alert`/`confirm` boxes are not locked; behind a page's own modal dialog or fullscreen element the bar may not be clickable (use Pause); input methods (IME) and some page-level shortcut handlers may still receive keys; `evaluate` can see the lock element.
- `SECURITY.md`, "How it is meant to be safe": a taken-over tab refuses every command; the buttons respond only to real clicks. The lock guards against accidents and is not a security boundary against page or `evaluate` code.

### Commands
`node --check extension/background.js`, `node --test tests/activity-lock.test.js tests/command-queue.test.js`, then the existing suite: `node --test tests/command-queue.test.js tests/lock.test.js tests/activity-lock.test.js`.

Run only the tests named in this task, and the existing suite once at the end of the task. No mutation testing, and no screenshots or headless-browser runs, unless this task says so. Keep command output short (for example `| tail -30` or a grep); never print whole logs or large files. In PHP projects, run `php -l` on every PHP file the task changed.

## Manual check in Firefox (by the user, after both tasks)

Load `extension/manifest.json` as a temporary add-on in `about:debugging`, pair, and let Claude work in a tab.

1. Border and bar appear; real clicks, typing in an already focused field, wheel scrolling, paste and right-click do nothing, also inside an embedded frame.
2. Claude's click (by ref and by x,y, including under the bar), type (input and rich-text editor), Enter to submit, checkbox via Space, and scroll all work while locked.
3. `screenshot` shows no border or bar; `read_page` does not mention the lock.
4. The lock lifts about 30 s after the last command, and is back after Claude navigates.
5. Take over: page usable, Claude is refused with the reason, the bar survives a reload; Give back restores. Stop sharing and share again also restores.
6. Pause and Stop sharing unlock at once.
7. Reload the add-on while locked: the page is usable at once, or within 100 s at the latest.
8. Repeat 1 on a site with a strict Content-Security-Policy (for example github.com).
