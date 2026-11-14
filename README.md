# Fox Bridge for Claude Code

Lets Claude Code read and operate Firefox tabs on your own computer.

Unofficial. Not made by, endorsed by or affiliated with Anthropic or Mozilla. MIT licensed.

## How it works

There are two parts, and you need both:

- **The extension** (`extension/`) does the work inside Firefox.
- **The bridge** (`bridge/server.js`) is a small program that Claude Code starts. It passes requests to the extension over a token-protected connection on `127.0.0.1`.

Claude Code talks to the bridge over MCP. Nothing is sent anywhere by Fox Bridge itself; page content goes to Claude Code on the same machine, which sends it to the model like any other tool result.

Works on Windows, Linux and macOS. Needs Firefox 140 or newer, Node 18 or newer, and Claude Code.

## Install

1. **Install the extension.** Download the signed `.xpi` from the [Releases page](https://github.com/DeleteThree/fox-bridge/releases) and open it in Firefox. A setup guide opens and shows a live checklist of what is still missing.
2. **Download the bridge.** Download the source (the same Release) and unzip it somewhere permanent, for example `C:\Tools\fox-bridge` or `~/fox-bridge`.
3. **Get your pairing token.**

   ```
   node C:\Tools\fox-bridge\bridge\server.js --setup
   ```

   This prints a token and the exact command for the next step.
4. **Register the bridge with Claude Code.** Run the command step 3 printed. It looks like this:

   ```
   claude mcp add --scope user firefox -- node "C:\Tools\fox-bridge\bridge\server.js"
   ```
5. **Pair.** Paste the token into the setup guide (or the toolbar popup under **Pairing**) and save.
6. **Use it.** Start Claude Code and ask for something like "open example.com in Firefox and tell me what's on the page".

If something is not set up, the toolbar popup says which part: bridge not found, bridge not running, token rejected, or another program on the port.

## What Claude can touch

- Only tabs Claude opened itself, and tabs you share with the **Share this tab with Claude** button. Shared tabs show an **ON** badge. Other tabs are never listed or read.
- Only `http` and `https` pages.
- The **Pause** switch in the popup refuses every request until you turn it off.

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

`tabs_list`, `tab_open`, `tab_close`, `navigate`, `read_page`, `get_page_text`, `screenshot`, `click`, `type`, `press_key`, `select_option`, `scroll`, `hover`, `evaluate`.

## Limits

- Clicks and key presses are sent as script events, because Firefox gives extensions no way to produce real input. Most sites accept them. Sites that insist on real input may ignore them, and they cannot open file pickers or trigger browser shortcuts.
- Menus that open only through CSS `:hover` will not open.
- Content inside embedded frames (iframes) is not read.
- Firefox blocks extensions on its own pages and on addons.mozilla.org.
- No console or network log reading.

## Building your own signed copy

Mozilla ties an add-on ID to the account that first signed it, so you cannot sign a copy under this project's ID. To sign your own build:

1. Change `browser_specific_settings.gecko.id` in `extension/manifest.json` to an ID of your own.
2. Get API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
3. In `extension/` run `npx web-ext sign --channel=unlisted --api-key=YOUR_KEY --api-secret=YOUR_SECRET`.

For a quick try without signing, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `extension/manifest.json`. A temporary add-on is removed when Firefox closes.

## Troubleshooting

- **"Bridge is not running".** The bridge only runs while Claude Code is running. Check that `claude mcp list` shows `firefox`.
- **"The bridge rejected the token".** Run `--setup` again and paste the token it prints.
- **"Another program is using port 38917".** Change `port` in `~/.fox-bridge/config.json` (on Windows `C:\Users\you\.fox-bridge\config.json`) and in the popup, then restart Claude Code.
- **Several Claude Code sessions at once** work: later sessions pass their requests through the first.
