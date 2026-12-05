# Fox Bridge for Claude Code

Lets Claude Code read and operate Firefox tabs on your own computer.

Unofficial. Not made by, endorsed by or affiliated with Anthropic or Mozilla. MIT licensed.

## How it works

There are two parts, and you need both:

- **The extension** (`extension/`) does the work inside Firefox.
- **The bridge** (`bridge/server.js`) is a small program that Claude Code starts. It passes requests to the extension over a token-protected connection on `127.0.0.1`.

Claude Code talks to the bridge over MCP. Nothing is sent anywhere by Fox Bridge itself; page content goes to Claude Code on the same machine, which sends it to the model like any other tool result.

Runs on Windows, macOS and Linux. Needs Firefox 140 or newer, Node.js 18 or newer, and Claude Code.

## Install

The steps are the same on every system; only the paths and a few commands differ. Pick your system in each step.

Tested on Windows and Linux. macOS uses the same code paths as Linux but has not been tested yet; reports are welcome.

### 1. Install Node.js and Claude Code

You need Node.js 18 or newer and Claude Code. Check both in a terminal:

```
node --version
claude --version
```

If `node` is missing:

| System | Install Node.js |
| --- | --- |
| Windows | `winget install OpenJS.NodeJS.LTS` in PowerShell, or the installer from <https://nodejs.org/> |
| macOS | `brew install node` if you use Homebrew, or the installer from <https://nodejs.org/> |
| Linux | Your package manager, for example `sudo apt install nodejs` or `sudo dnf install nodejs`. If that gives a version below 18, use the instructions at <https://nodejs.org/en/download> |

Open a new terminal afterwards so `node` is found.

### 2. Install the extension

Download `fox-bridge-<version>.xpi` from the [Releases page](https://github.com/DeleteThree/fox-bridge/releases) and open it in Firefox 140 or newer (drag it onto a Firefox window, or use File > Open File). Click **Add**. A setup guide opens and shows a live checklist of what is still missing.

This is the same on every system, including Firefox installed from Snap or Flatpak on Linux: the extension reaches the bridge over a local network connection, which those sandboxes allow. Snap and Flatpak have not been tested yet.

### 3. Download the bridge

Put it somewhere permanent, because Claude Code will start it from that path.

**Windows (PowerShell)**

```powershell
git clone https://github.com/DeleteThree/fox-bridge.git C:\Tools\fox-bridge
```

**macOS and Linux**

```bash
git clone https://github.com/DeleteThree/fox-bridge.git ~/fox-bridge
```

No git? Download "Source code (zip)" from the [Releases page](https://github.com/DeleteThree/fox-bridge/releases) and unzip it to the same place. The folder must contain `bridge/server.js`.

### 4. Get your pairing token

**Windows (PowerShell)**

```powershell
node C:\Tools\fox-bridge\bridge\server.js --setup
```

**macOS and Linux**

```bash
node ~/fox-bridge/bridge/server.js --setup
```

This prints a token and the exact command for step 5, with the full path already filled in. The token is created on your computer and saved in your user folder:

| System | Settings file |
| --- | --- |
| Windows | `C:\Users\<you>\.fox-bridge\config.json` |
| macOS | `/Users/<you>/.fox-bridge/config.json` |
| Linux | `/home/<you>/.fox-bridge/config.json` |

### 5. Register the bridge with Claude Code

Run the command that step 4 printed. It looks like this:

**Windows (PowerShell)**

```powershell
claude mcp add --scope user firefox -- node "C:\Tools\fox-bridge\bridge\server.js"
```

**macOS**

```bash
claude mcp add --scope user firefox -- node "/Users/<you>/fox-bridge/bridge/server.js"
```

**Linux**

```bash
claude mcp add --scope user firefox -- node "/home/<you>/fox-bridge/bridge/server.js"
```

Use the full path, as printed, and not `~`. Check it worked with `claude mcp list`, which should show `firefox`.

### 6. Pair

Paste the token into the setup guide in Firefox (or the toolbar popup under **Pairing**) and click Save.

### 7. Use it

Start Claude Code and ask for something like "open example.com in Firefox and tell me what's on the page". The bridge runs only while Claude Code is open.

If something is not set up, the toolbar popup says which part: bridge not found, bridge not running, token rejected, or another program on the port.

### Updating

- Bridge: `git pull` in the bridge folder (or unzip the new source over it), then restart Claude Code.
- Extension: install the new `.xpi` from the Releases page. Your pairing is kept.

The popup tells you when the two versions do not match.

## What Claude can touch

- Only tabs Claude opened itself, and tabs you share with the **Share this tab with Claude** button. Shared tabs show an **ON** badge. Other tabs are never listed or read.
- Only `http` and `https` pages.
- Claude can resize the window of a shared tab (moving the tab to its own window if there are other tabs) and change its zoom, which Firefox applies to every tab of that site.
- The **Pause** switch in the popup refuses every request until you turn it off.

While Claude is active in a tab, the page gets a border and a "Claude is working in this tab" bar, and your clicks, typing and scrolling in it are blocked. It unlocks about 30 seconds after the last command. **Take over** in the bar unlocks it at once and refuses Claude in that tab until you press **Give back to Claude**, or stop sharing the tab and share it again. A tab opened from a taken-over tab starts out taken over too. **Pause** and **Stop sharing** also unlock at once.

Shared tabs use your real logins. Treat sharing a tab like handing someone your keyboard, and remember that a web page can contain text written to mislead an AI. See [SECURITY.md](SECURITY.md).

## Inspecting the code

There is no build step, no minified code and no dependencies. The files in this repository are what runs.

- The bridge is one file: `bridge/server.js`.
- A signed `.xpi` is a zip file. Unzip it and compare it with `extension/` at the release tag with the same version number. The only additions are Mozilla's signature files in `META-INF/`.

### Why the extension asks for these permissions

| Permission | Why |
| --- | --- |
| Access your data for all websites | To read and operate whichever tab you share. It is only used in shared tabs. |
| Access browser tabs | To open, list and close the tabs Claude controls. |
| Storage | To remember the pairing token, port and pause switch. |

## Tools Claude gets

`tabs_list`, `tab_open`, `tab_close`, `navigate`, `read_page`, `get_page_text`, `screenshot`, `click`, `type`, `press_key`, `select_option`, `scroll`, `hover`, `resize_window`, `set_zoom`, `evaluate`.

To check how a page looks on other screens, ask for something like "show me this page at 1366x768 and at 150% zoom".

- `resize_window` sets the size of the page area, measured at 100% zoom. If the shared tab's window holds other tabs, the tab is moved into its own window first. Firefox will not make a window narrower than about 450-500 px. A page area larger than your screen may work, depending on the operating system. `reset` puts the window back to its earlier size, position and state.
- `set_zoom` sets the zoom from 30% to 500%. Firefox zoom belongs to the site, so other tabs of that site change too and the setting is remembered until it is reset. Extensions cannot control text-only zoom.

## Limits

- Clicks and key presses are sent as script events, because Firefox gives extensions no way to produce real input. Most sites accept them. Sites that insist on real input may ignore them, and they cannot open file pickers or trigger browser shortcuts.
- Menus that open only through CSS `:hover` will not open.
- Embedded frames (iframes) are read and operated: their content is listed after the page, and their refs look like `f3:12`. Clicking by x,y coordinates only works in the top page, and `evaluate` runs in the top page only.
- Firefox blocks extensions on its own pages and on addons.mozilla.org.
- No console or network log reading.
- The lock on a tab Claude is working in covers the page only, not Firefox's toolbar or tabs. Clicks made while a page is loading can get through, and pages that extensions cannot script and `alert`/`confirm` boxes are not locked. Behind a page's own modal dialog or fullscreen element the bar may not be clickable (use **Pause**). Input methods (IME) and some page-level shortcut handlers may still receive keys. `evaluate` can see the lock element.
- Commands run one at a time, and each is given up on after 60 seconds, or less if it had to wait in line. This includes an `evaluate` whose promise never settles; the script itself may go on running in the page.

## Building your own signed copy

Mozilla ties an add-on ID to the account that first signed it, so you cannot sign a copy under this project's ID. To sign your own build:

1. Change `browser_specific_settings.gecko.id` in `extension/manifest.json` to an ID of your own.
2. Get API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
3. In `extension/` run `npx web-ext sign --channel=unlisted --api-key=YOUR_KEY --api-secret=YOUR_SECRET`.

For a quick try without signing, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `extension/manifest.json`. A temporary add-on is removed when Firefox closes.

## Troubleshooting

- **"Bridge is not running".** The bridge only runs while Claude Code is running. Check that `claude mcp list` shows `firefox`.
- **"The bridge rejected the token".** Run `--setup` again and paste the token it prints.
- **"Another program is using port 38917".** Change `port` in the settings file (see the table in step 4) and in the popup under **Pairing**, then restart Claude Code.
- **`node` or `claude` is "not recognized" or "command not found".** Open a new terminal after installing. On Windows, sign out and in again if it still fails.
- **Several Claude Code sessions at once** work: later sessions pass their requests through the first.
