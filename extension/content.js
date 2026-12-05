'use strict';
/*
 * Fox Bridge content script. Injected on demand into shared tabs only.
 * Reads the page as an outline with numbered refs and performs clicks,
 * typing, key presses and scrolling on request from the background script.
 */
(() => {
  if (window.__foxBridgeLoaded) return;
  window.__foxBridgeLoaded = true;

  // --- element refs --------------------------------------------------------

  const refToEl = new Map(); // number -> WeakRef<Element>
  const elToRef = new WeakMap();
  let nextRef = 1;

  function refFor(el) {
    let n = elToRef.get(el);
    if (!n) {
      n = nextRef++;
      elToRef.set(el, n);
      refToEl.set(n, new WeakRef(el));
    }
    return n;
  }

  function elFor(ref) {
    const n = Number(String(ref).replace(/[^\d]/g, ''));
    const weak = refToEl.get(n);
    const el = weak && weak.deref();
    if (!el || !el.isConnected) throw new Error(`Element [${ref}] is no longer on the page. Call read_page again for current refs.`);
    return el;
  }

  // --- describing elements -------------------------------------------------

  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'title', 'fox-bridge-lock']);
  const ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'option', 'switch', 'textbox', 'combobox', 'searchbox', 'slider', 'spinbutton', 'treeitem']);
  const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);

  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  function isRendered(el) {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility();
    return getComputedStyle(el).display !== 'none';
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    return getComputedStyle(el).visibility !== 'hidden';
  }

  function isInteractive(el) {
    const tag = el.localName;
    if (tag === 'a') return el.hasAttribute('href');
    if (tag === 'button' || tag === 'select' || tag === 'textarea' || tag === 'summary') return true;
    if (tag === 'input') return el.type !== 'hidden';
    if (el.isContentEditable) return !(el.parentElement && el.parentElement.isContentEditable);
    const role = el.getAttribute('role');
    if (role && ROLES.has(role)) return true;
    if (el.hasAttribute('onclick')) return true;
    const ti = el.getAttribute('tabindex');
    if (ti !== null && ti !== '-1') return true;
    // Elements made clickable by scripts usually show a pointer cursor.
    if (getComputedStyle(el).cursor === 'pointer') {
      const p = el.parentElement;
      return !p || getComputedStyle(p).cursor !== 'pointer';
    }
    return false;
  }

  function roleOf(el) {
    const role = el.getAttribute('role');
    if (role) return role;
    const tag = el.localName;
    if (tag === 'a') return 'link';
    if (tag === 'input') {
      const t = el.type;
      if (t === 'checkbox' || t === 'radio') return t;
      if (t === 'submit' || t === 'button' || t === 'reset' || t === 'image') return 'button';
      return `input:${t}`;
    }
    if (tag === 'button' || tag === 'select' || tag === 'textarea' || tag === 'summary') return tag;
    if (el.isContentEditable) return 'editable';
    return 'clickable';
  }

  function nameOf(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = clean(by.split(/\s+/).map((id) => { const e = document.getElementById(id); return e ? e.textContent : ''; }).join(' '));
      if (t) return t;
    }
    const tag = el.localName;
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (el.labels && el.labels.length) { const t = clean(el.labels[0].textContent); if (t) return t; }
      if (tag === 'input' && ['submit', 'button', 'reset'].includes(el.type) && el.value) return clean(el.value);
      return clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || el.getAttribute('alt') || '');
    }
    if (el.isContentEditable) return clean(el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || el.getAttribute('title') || '');
    let t = clean(el.innerText || el.textContent);
    if (!t) {
      const img = el.querySelector('img[alt], svg[aria-label]');
      if (img) t = clean(img.getAttribute('alt') || img.getAttribute('aria-label'));
    }
    return t || clean(el.getAttribute('title') || '');
  }

  function describe(el) {
    const name = nameOf(el);
    return roleOf(el) + (name ? ` "${cut(name, 60)}"` : '');
  }

  function lineFor(el) {
    const tag = el.localName;
    let s = `[${refFor(el)}] ${roleOf(el)}`;
    const name = nameOf(el);
    if (name) s += ` "${cut(name, 100)}"`;
    if (tag === 'input' || tag === 'textarea') {
      if (el.type === 'checkbox' || el.type === 'radio') s += el.checked ? ' (checked)' : ' (not checked)';
      else if (el.type === 'password') s += el.value ? ' value=(hidden)' : ' value=""';
      else if (el.type !== 'file' && roleOf(el) !== 'button') s += ` value="${cut(clean(el.value), 80)}"`;
    } else if (tag === 'select') {
      const sel = Array.from(el.selectedOptions).map((o) => clean(o.label)).join(', ');
      const opts = Array.from(el.options).slice(0, 12).map((o) => clean(o.label));
      s += ` selected="${cut(sel, 60)}" options: ${opts.join(' | ')}${el.options.length > 12 ? ' | …' : ''}`;
    } else if (el.isContentEditable) {
      s += ` text="${cut(clean(el.innerText), 80)}"`;
    } else if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:')) s += ` -> ${cut(href, 90)}`;
    }
    const exp = el.getAttribute('aria-expanded');
    if (exp) s += exp === 'true' ? ' (expanded)' : ' (collapsed)';
    if (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true') s += ' (selected)';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s += ' (disabled)';
    return s;
  }

  // --- reading -------------------------------------------------------------

  function read(msg) {
    const full = msg.mode === 'full';
    const max = Math.max(1000, Math.min(Number(msg.maxChars) || 20000, 200000));
    const out = [];
    let size = 0;
    let truncated = false;

    function emit(line) {
      if (truncated) return;
      if (size + line.length > max) { truncated = true; return; }
      out.push(line);
      size += line.length + 1;
    }

    function walk(node, inside) {
      if (truncated) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if (full && !inside) {
          const t = clean(node.nodeValue);
          if (t) emit(cut(t, 400));
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      const tag = el.localName;
      if (SKIP.has(tag) || !isRendered(el)) return;
      if (el.getAttribute('aria-hidden') === 'true' && !full) return;

      let within = inside;
      if (isInteractive(el) && isVisible(el)) {
        emit(lineFor(el));
        within = true;
      } else if (full && !inside) {
        if (/^h[1-6]$/.test(tag)) {
          const t = clean(el.innerText);
          if (t) emit(`${'#'.repeat(Number(tag[1]))} ${cut(t, 200)}`);
          within = true;
        } else if (tag === 'img') {
          const alt = clean(el.getAttribute('alt'));
          if (alt) emit(`(image: ${cut(alt, 100)})`);
        }
      }
      if (tag === 'svg' || tag === 'select' || tag === 'textarea') return;
      if (tag === 'iframe') { emit(`(embedded frame: ${cut(el.getAttribute('src') || '', 100)}; its contents are listed after the page when readable)`); return; }

      const shadow = el.openOrClosedShadowRoot || el.shadowRoot;
      if (shadow) for (const c of shadow.childNodes) walk(c, within);
      for (const c of el.childNodes) walk(c, within);
    }

    // An embedded frame that is tiny (tracking pixels, hidden frames) is left out.
    if (msg.sub && (window.innerWidth < 20 || window.innerHeight < 20)) return '';

    walk(document.body || document.documentElement, false);

    if (msg.sub && out.length === 0) return '';

    const se = document.scrollingElement || document.documentElement;
    const head = [
      `Page: ${document.title}`,
      `URL: ${location.href}`,
      `Viewport ${window.innerWidth}x${window.innerHeight}, scrolled ${Math.round(se.scrollTop)} of ${Math.max(0, se.scrollHeight - window.innerHeight)} px`,
      '',
    ];
    if (out.length === 0) out.push(full ? '(no visible content)' : '(no interactive elements found; try mode "full" or get_page_text)');
    if (truncated) out.push(`... (cut at ${max} characters; scroll or raise max_chars for more)`);
    return head.concat(out).join('\n');
  }

  function text(msg) {
    if (msg.sub && (window.innerWidth < 20 || window.innerHeight < 20)) return '';
    const max = Math.max(1000, Math.min(Number(msg.maxChars) || 30000, 500000));
    let root = document.body;
    for (const sel of ['article', 'main', '[role="main"]']) {
      const c = document.querySelector(sel);
      if (c && (c.innerText || '').trim().length > 500) { root = c; break; }
    }
    let t = ((root && root.innerText) || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const total = t.length;
    if (t.length > max) t = t.slice(0, max) + `\n... (cut at ${max} of ${total} characters)`;
    if (msg.sub && !t) return '';
    return `Page: ${document.title}\nURL: ${location.href}\n\n${t || '(no text)'}`;
  }

  // --- pointer -------------------------------------------------------------

  function centerOf(el) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function mouse(el, type, x, y, extra) {
    const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
    const init = Object.assign({
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 0,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    }, extra);
    return el.dispatchEvent(new Ctor(type, init));
  }

  function fireClick(el, x, y, double) {
    mouse(el, 'pointerover', x, y);
    mouse(el, 'mouseover', x, y);
    mouse(el, 'pointermove', x, y);
    mouse(el, 'mousemove', x, y);
    const times = double ? 2 : 1;
    for (let i = 1; i <= times; i++) {
      mouse(el, 'pointerdown', x, y, { buttons: 1, detail: i });
      const go = mouse(el, 'mousedown', x, y, { buttons: 1, detail: i });
      if (go) {
        const f = el.closest('a[href], button, input, select, textarea, [tabindex], [contenteditable=""], [contenteditable="true"]');
        if (f && typeof f.focus === 'function') f.focus({ preventScroll: true });
      }
      mouse(el, 'pointerup', x, y, { detail: i });
      mouse(el, 'mouseup', x, y, { detail: i });
      mouse(el, 'click', x, y, { detail: i });
    }
    if (double) mouse(el, 'dblclick', x, y, { detail: 2 });
  }

  // What the page has at a point. The tab lock lies over everything and must not be what is hit.
  function pointAt(x, y) {
    return document.elementsFromPoint(x, y).find((el) => el.localName !== 'fox-bridge-lock') || null;
  }

  function click(msg) {
    let el, x, y;
    if (msg.ref != null) {
      el = elFor(msg.ref);
      ({ x, y } = centerOf(el));
    } else {
      x = Number(msg.x); y = Number(msg.y);
      el = pointAt(x, y);
      if (!el) throw new Error(`Nothing at ${x},${y}. The viewport is ${window.innerWidth}x${window.innerHeight}.`);
    }
    if (el.disabled) throw new Error(`${describe(el)} is disabled.`);
    if (el.localName === 'select') throw new Error('This is a dropdown. Use select_option with this ref instead of click.');
    if (el.localName === 'input' && el.type === 'file') throw new Error('File pickers cannot be operated from an extension. Ask the user to choose the file.');
    // Described before clicking (the click may change the element) and fired directly, not from a
    // timer: Firefox delays page timers in background tabs by a second or more.
    const done = `${msg.double ? 'Double-clicked' : 'Clicked'} ${describe(el)}.`;
    fireClick(el, x, y, msg.double);
    return done;
  }

  function hover(msg) {
    const el = elFor(msg.ref);
    const { x, y } = centerOf(el);
    mouse(el, 'pointerover', x, y);
    mouse(el, 'pointerenter', x, y, { bubbles: false });
    mouse(el, 'mouseover', x, y);
    mouse(el, 'mouseenter', x, y, { bubbles: false });
    mouse(el, 'pointermove', x, y);
    mouse(el, 'mousemove', x, y);
    return `Hovering over ${describe(el)}. Menus styled only with CSS :hover will not open.`;
  }

  // --- typing --------------------------------------------------------------

  const isTextField = (el) => el.localName === 'textarea' || (el.localName === 'input' && TEXT_TYPES.has(el.type));
  const isEditable = (el) => isTextField(el) || el.isContentEditable || (el.localName === 'input' && !['checkbox', 'radio', 'file', 'submit', 'button', 'reset', 'image', 'hidden'].includes(el.type));

  function notify(el, inputType, data) {
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType, data }));
  }

  function editableTarget(ref) {
    let el = ref != null ? elFor(ref) : document.activeElement;
    if (!el || el === document.body || el === document.documentElement) throw new Error('No field is focused. Pass the ref of the field to type into.');
    if (!isEditable(el)) {
      const inner = el.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=""], [contenteditable="true"]');
      if (!inner) throw new Error(`${describe(el)} is not a text field.`);
      el = inner;
    }
    if (el.disabled || el.readOnly) throw new Error(`${describe(el)} is read-only or disabled.`);
    return el;
  }

  function insert(el, str, clear) {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    el.focus({ preventScroll: true });

    if (el.isContentEditable) {
      const sel = window.getSelection();
      sel.selectAllChildren(el);
      if (!clear) sel.collapseToEnd();
      let ok = false;
      try { ok = str === '' ? document.execCommand('delete') : document.execCommand('insertText', false, str); } catch (_) { /* fall through */ }
      if (!ok) {
        if (clear) el.textContent = str; else el.append(str);
        notify(el, 'insertText', str);
      }
      return;
    }

    const before = el.value;
    const want = clear ? str : before + str;
    let done = false;
    if (isTextField(el)) {
      try {
        if (clear) el.select();
        else { try { el.setSelectionRange(before.length, before.length); } catch (_) { /* not supported for this type */ } }
        if (clear && str === '') { if (before !== '') document.execCommand('delete'); done = el.value === ''; }
        else done = document.execCommand('insertText', false, str) && el.value !== before;
        if (want === before) done = true;
      } catch (_) { done = false; }
    }
    if (!done) {
      el.value = want; // from a content script this uses the native setter, which frameworks pick up via the input event
      notify(el, 'insertText', str);
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function type(msg) {
    const el = editableTarget(msg.ref);
    insert(el, String(msg.text), msg.clear !== false);
    const shown = el.localName === 'input' && el.type === 'password' ? '(hidden)' : `"${cut(clean(el.isContentEditable ? el.innerText : el.value), 80)}"`;
    let s = `Typed into ${describe(el)}. It now contains ${shown}.`;
    if (msg.submit) { pressKey(el, parseKey('Enter')); s += ' Pressed Enter.'; }
    return s;
  }

  // --- keys ----------------------------------------------------------------

  const KEYS = {
    enter: ['Enter', 'Enter', 13], tab: ['Tab', 'Tab', 9], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
    backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], space: [' ', 'Space', 32],
    arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40],
    arrowleft: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39],
    up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
    home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34],
  };

  function parseKey(spec) {
    const raw = String(spec);
    const parts = raw === '+' ? ['+'] : raw.split('+').map((p) => p.trim()).filter(Boolean);
    if (raw.length > 1 && raw.endsWith('+')) parts.push('+');
    if (!parts.length) throw new Error('key is required.');
    const main = parts.pop();
    const mods = new Set(parts.map((m) => m.toLowerCase()));
    const k = KEYS[main.toLowerCase()];
    let key, code, keyCode;
    if (k) [key, code, keyCode] = k;
    else if ([...main].length === 1) {
      key = main;
      const up = main.toUpperCase();
      code = /[A-Z]/.test(up) ? `Key${up}` : /\d/.test(main) ? `Digit${main}` : '';
      keyCode = up.charCodeAt(0);
    } else if (/^f\d{1,2}$/i.test(main)) {
      key = code = main.toUpperCase();
      keyCode = 111 + Number(main.slice(1));
    } else throw new Error(`Unknown key "${main}".`);
    return {
      key, code, keyCode,
      ctrlKey: mods.has('ctrl') || mods.has('control'),
      shiftKey: mods.has('shift'),
      altKey: mods.has('alt') || mods.has('option'),
      metaKey: mods.has('meta') || mods.has('cmd') || mods.has('command'),
    };
  }

  function tabbables() {
    const all = document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [tabindex], [contenteditable=""], [contenteditable="true"]');
    return Array.from(all).filter((e) => !e.disabled && e.tabIndex >= 0 && isRendered(e) && isVisible(e));
  }

  // Sends the key events, then imitates what the browser itself would do for the
  // common keys, because script-made key events do not trigger built-in behaviour.
  function pressKey(el, k) {
    const init = Object.assign({ bubbles: true, cancelable: true, composed: true, view: window, which: k.keyCode }, k);
    const go = el.dispatchEvent(new KeyboardEvent('keydown', init));
    const printable = [...k.key].length === 1 && !k.ctrlKey && !k.metaKey && !k.altKey;
    let goPress = true;
    if (go && (printable || k.key === 'Enter')) {
      goPress = el.dispatchEvent(new KeyboardEvent('keypress', Object.assign({}, init, { charCode: k.key === 'Enter' ? 13 : k.key.charCodeAt(0) })));
    }
    if (go && goPress) {
      const field = isTextField(el) || el.isContentEditable;
      const tag = el.localName;
      if (k.key === 'Enter') {
        if (tag === 'textarea') document.execCommand('insertText', false, '\n');
        else if (el.isContentEditable) document.execCommand('insertParagraph');
        else if (tag === 'input' && isEditable(el)) {
          if (el.form) { if (typeof el.form.requestSubmit === 'function') el.form.requestSubmit(); else el.form.submit(); }
        } else if (tag === 'a' || tag === 'button' || tag === 'summary' || el.getAttribute('role') === 'button' || (tag === 'input' && roleOf(el) === 'button')) el.click();
      } else if (k.key === ' ' && !field) {
        if (tag === 'button' || tag === 'summary' || (tag === 'input' && ['checkbox', 'radio', 'submit', 'button'].includes(el.type)) || ['button', 'checkbox', 'switch'].includes(el.getAttribute('role'))) el.click();
      } else if (k.key === 'Tab') {
        const list = tabbables();
        const i = list.indexOf(el);
        const next = list[(i + (k.shiftKey ? -1 : 1) + list.length) % list.length];
        if (next) next.focus();
      } else if (field && k.key === 'Backspace') document.execCommand('delete');
      else if (field && k.key === 'Delete') document.execCommand('forwardDelete');
      else if (field && (k.ctrlKey || k.metaKey) && k.key.toLowerCase() === 'a') {
        if (el.isContentEditable) window.getSelection().selectAllChildren(el); else el.select();
      } else if (field && printable) document.execCommand('insertText', false, k.key);
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  }

  function key(msg) {
    const k = parseKey(msg.key);
    let el = msg.ref != null ? elFor(msg.ref) : document.activeElement;
    if (!el || el === document.documentElement) el = document.body;
    if (msg.ref != null && typeof el.focus === 'function') el.focus({ preventScroll: true });
    const done = `Pressed ${msg.key} in ${el === document.body ? 'the page' : describe(el)}.`;
    pressKey(el, k);
    return done;
  }

  // --- select, scroll ------------------------------------------------------

  function select(msg) {
    let el = elFor(msg.ref);
    if (el.localName !== 'select') el = el.querySelector('select') || el;
    if (el.localName !== 'select') throw new Error(`${describe(el)} is not a <select>. Custom dropdowns are operated with click.`);
    if (el.disabled) throw new Error(`${describe(el)} is disabled.`);
    const want = String(msg.value);
    const opts = Array.from(el.options);
    const lower = want.trim().toLowerCase();
    const opt = opts.find((o) => o.value === want)
      || opts.find((o) => clean(o.label) === want.trim())
      || opts.find((o) => clean(o.label).toLowerCase() === lower)
      || opts.find((o) => clean(o.label).toLowerCase().includes(lower));
    if (!opt) throw new Error(`No option "${want}". Options: ${opts.slice(0, 30).map((o) => clean(o.label)).join(' | ')}`);
    if (opt.disabled) throw new Error(`Option "${clean(opt.label)}" is disabled.`);
    if (el.multiple) opt.selected = true; else el.value = opt.value;
    notify(el, 'insertReplacementText', null);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return `Selected "${clean(opt.label)}" in ${describe(el)}.`;
  }

  function scrollable(el, axis) {
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      const o = axis === 'x' ? s.overflowX : s.overflowY;
      const room = axis === 'x' ? e.scrollWidth - e.clientWidth : e.scrollHeight - e.clientHeight;
      if ((o === 'auto' || o === 'scroll') && room > 4) return e;
    }
    return null;
  }

  function scroll(msg) {
    if (msg.ref != null && !msg.direction) {
      const el = elFor(msg.ref);
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      return `Scrolled ${describe(el)} into view.`;
    }
    const dir = msg.direction || 'down';
    const axis = dir === 'left' || dir === 'right' ? 'x' : 'y';
    const page = document.scrollingElement || document.documentElement;
    let box = null;
    if (msg.ref != null) box = scrollable(elFor(msg.ref), axis);
    else if (axis === 'y' && page.scrollHeight - window.innerHeight <= 4) {
      // The document itself does not scroll (app-style layout): use the pane in the middle of the screen.
      box = scrollable(pointAt(window.innerWidth / 2, window.innerHeight / 2), axis);
    }
    const target = box || page;
    const view = axis === 'x' ? (box ? box.clientWidth : window.innerWidth) : (box ? box.clientHeight : window.innerHeight);
    const amount = Number(msg.amount) > 0 ? Number(msg.amount) : Math.round(view * 0.8);
    const opt = { behavior: 'instant' };
    if (dir === 'top') target.scrollTo(Object.assign({ top: 0 }, opt));
    else if (dir === 'bottom') target.scrollTo(Object.assign({ top: target.scrollHeight }, opt));
    else if (dir === 'up') target.scrollBy(Object.assign({ top: -amount }, opt));
    else if (dir === 'down') target.scrollBy(Object.assign({ top: amount }, opt));
    else if (dir === 'left') target.scrollBy(Object.assign({ left: -amount }, opt));
    else target.scrollBy(Object.assign({ left: amount }, opt));
    const pos = axis === 'x' ? target.scrollLeft : target.scrollTop;
    const maxPos = axis === 'x' ? target.scrollWidth - target.clientWidth : target.scrollHeight - (box ? box.clientHeight : window.innerHeight);
    return `Scrolled ${dir}${box ? ' inside a scrolling pane' : ''}. Position ${Math.round(pos)} of ${Math.max(0, Math.round(maxPos))} px.`;
  }

  // --- dispatch ------------------------------------------------------------

  const actions = { read, text, click, hover, type, key, select, scroll };

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.foxBridge !== true || !actions[msg.action]) return undefined;
    window.__foxBridgeActing = true; // the tab lock lets Claude's own events through
    try { return Promise.resolve({ value: actions[msg.action](msg) }); }
    catch (e) { return Promise.resolve({ error: String((e && e.message) || e) }); }
    finally { window.__foxBridgeActing = false; }
  });
})();
