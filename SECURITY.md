# Security

Fox Bridge lets an AI agent operate a browser that is signed in as you, so security reports are taken seriously.

## Reporting a problem

Please report vulnerabilities privately: on this repository's GitHub page, open the **Security** tab and choose **Report a vulnerability**. Do not open a public issue for something that could put users at risk.

Useful details: your Firefox version, operating system, the Fox Bridge version shown in `about:addons`, and steps to reproduce.

## How it is meant to be safe

- The bridge listens only on `127.0.0.1`.
- Every request to the bridge needs a random token created on your computer and stored in `~/.fox-bridge/config.json`. Web pages and other extensions do not have it.
- Requests whose `Host` header is not the local address are refused, which blocks DNS rebinding.
- The extension acts only in tabs the agent opened or tabs the user shared, only on `http` and `https` pages, and refuses everything while paused.
- Text returned from pages is labelled as untrusted for the agent.
- A tab the user has taken over refuses every command. The **Take over** and **Give back to Claude** buttons in the page respond only to real clicks. The lock on a tab the agent is working in guards against accidents; it is not a security boundary against page or `evaluate` code.
- The agent can resize the window of a tab it may act in, after moving that tab out of a window that holds other tabs. It can also change that tab's zoom; Firefox zoom is per site, so this reaches other tabs of the same site, including ones that are not shared, and is remembered until reset.

## What it does not protect against

- Other programs running as your user on the same computer. They can read the token file.
- A web page that tricks the agent with misleading text (prompt injection). The untrusted label reduces this risk; it does not remove it. Do not share tabs you would not hand to a stranger's keyboard.
