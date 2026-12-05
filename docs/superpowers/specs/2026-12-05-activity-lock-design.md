# Lock a tab while Claude is working in it

## Intent
The user cannot tell when Claude is controlling a tab, clicks in it by accident, and throws off what Claude reads.

**Goals:** make it obvious which tab Claude is working in; keep stray clicks, typing and scrolling out of the page; let the user take the tab back at any moment.
**Non-goals:** locking Firefox's toolbar, tab strip or window; fixing the separate-window connection problem.
**Anti-goals:** the user gets stuck locked out; the lock shows up in screenshots or page reads, or blocks Claude's own actions.

## Approaches
1. **Lock while Claude is active (chosen by the user).** Blocks accidents without tying up the tab for long. Gap: after a long pause the tab unlocks.
2. Lock while shared. No gap, but in the way whenever Claude is idle.
3. Warn only. Never in the way, but stray clicks still change the page.

## Behavior (user's choice)
- While Claude is active in a tab: colored border, a "Claude is working" bar, page clicks and typing blocked.
- **Take over** unlocks the tab and Claude is told.
- The lock lifts after about 30 seconds without a command.

## Details (Claude's proposals)
- The lock starts with any command aimed at the tab (not `tabs_list` or `tab_close`). The 30 seconds count from when the last command finishes.
- Mouse wheel scrolling is blocked too.
- After **Take over**, Claude's commands for that tab, reading included, are refused with a message saying why, until the user presses **Give back to Claude** in the bar or shares the tab again from the popup. Otherwise the next command would lock the user out again.
- **Pause** and **Stop sharing** in the popup remove the lock at once.
- Border and bar are hidden while a screenshot is captured, and left out of `read_page`. Clicking by x,y looks through the lock.
- The lock is put back after a navigation. Clicks while the new page is still loading can get through.
- If the extension stops or reloads, the page must not stay locked: the in-page lock removes itself when the extension has not renewed it for 100 seconds.
- Pages Firefox will not let extensions script, and the browser's own `alert`/`confirm` dialogs, cannot be locked.
- `evaluate` can see the lock's element in the page.

## Constraints
- No dependencies or build step. Firefox 140+. No new extension permissions.
- Ships in 0.3.1 with the command time limits.

## Left to the builder
Colors, wording, and how the code is split between `content.js` and `background.js`. Tests go in `tests/`, run with `node --test`. Blocking real mouse and keyboard input has to be checked by hand in Firefox.
