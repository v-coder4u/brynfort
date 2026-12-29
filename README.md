<p align="center">
  <a href="https://brynfort.com"><img src="docs/banner.png" alt="Brynfort: keep your computer usable while dev servers and AI agents run on it" width="900"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/brynfort"><img src="https://img.shields.io/npm/v/brynfort?style=flat-square&color=1F3C6B&label=npm" alt="Version on npm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-1F3C6B?style=flat-square" alt="Licence: MIT"></a>
  <img src="https://img.shields.io/badge/macOS_%7C_Linux-1F3C6B?style=flat-square" alt="Runs on macOS and Linux">
  <img src="https://img.shields.io/badge/dependencies-0-1F3C6B?style=flat-square" alt="No dependencies">
</p>

<p align="center">
  <a href="https://brynfort.com">Website</a> ·
  <a href="docs/README.md">Guides</a> ·
  <a href="https://youtu.be/c4uu73651Xo">Film (4 min 37 s)</a> ·
  <a href="https://brynfort.com/blog/">Blog</a> ·
  <a href="#questions">Questions</a>
</p>

**Brynfort is a free dashboard for Mac and Linux that warns you before memory runs out, and checks what AI coding agents are about to run.** It works on your own computer, needs no account and sends nothing about you anywhere.

```sh
npx brynfort      # try it: opens http://localhost:7777
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/v-coder4u/brynfort/main/docs/screenshot-dark.png">
  <img src="docs/screenshot.png?v=2026-12-29" alt="The Overview: 21% of memory available, running out in about 14 minutes, and three things to do now, each with a button">
</picture>

<sub>Every picture here is from the demo, with made-up data.</sub>

## Why Brynfort?

You run two dev servers, a few containers, a browser full of tabs and two AI sessions. The computer slows down. Then the system closes something, often the session you were working in.

- **You find out too late.** Brynfort shows when memory will run out, and what to stop first.
- **Your agent can't feel the computer slowing down.** It starts a 3 GB build at the worst moment. Brynfort holds the build back and tells the agent why.
- **Your agent can be tricked.** A web page or a README can hide instructions for it. Brynfort looks at each command before it runs.

## What you get

| Area | What it does |
|---|---|
| **[Memory and servers](docs/memory-and-servers.md)** | A warning before memory runs out, with buttons for what to stop. It tells a leak from a normal warm-up, limits your dev servers, and explains crashes. |
| **[AI coding agents](docs/coding-agents.md)** | Checks commands and file access of Claude Code, Codex and Gemini CLI. Holds back builds that won't fit. Gives you the command to reopen a lost Claude session. |
| **[Security](docs/security.md)** | What starts by itself, odd programs, exposed keys, risky project settings, and a file scan you start yourself. |
| **[Disk and network](docs/disk-and-network.md)** | A map of what fills your disk, advice on which caches to clear, and data used by each app. |
| **[Your stack](docs/stacks.md)** | Docker, local Kubernetes, Python, Java, Node, Go, Rust, iOS and Android, found by themselves. |

## How the agent guard works

<img src="docs/how-the-guard-works.png" alt="Your agent is about to run a command. Brynfort checks it on your computer. A fine command runs. For a risky one, Claude Code asks you first, and Codex and Gemini CLI are stopped. One that is too big for memory now is held back.">

The guard is off until you connect an agent. It looks for things like these:

- running code that was just downloaded
- reading SSH keys or cloud logins, or sending files to another computer
- wiping your home folder or a disk
- adding something that starts by itself
- turning off your computer's protection, or Brynfort's

Everyday work such as `rm -rf node_modules`, `git push` or `curl localhost` isn't affected.

> **It's a safety net, not a sandbox.** It recognises the usual tricks, and a well-disguised command can get past it. Keep your agent's own permissions and sandbox on. [What it can't do](docs/coding-agents.md#what-the-guard-cant-do)

![The Coding agents page: three sessions with their memory, and the guard, connected to Claude Code and Codex](docs/claude-guard.png?v=2026-12-29)

## Install

You need macOS or Linux, and Node.js 20 or newer.

```sh
npx brynfort install      # start at login, and choose which agents to connect
```

It shows which agent settings it would change, and changes them only if you say yes.

| To do this | Run |
|---|---|
| Open the dashboard | `npx brynfort` |
| Connect your agents | `npx brynfort hooks all` |
| Check a command without running it | `npx brynfort guard --check -- npm run build` |
| Find out what isn't working | `npx brynfort doctor` |
| Update | the **Update** button, or `npx brynfort@latest install` |
| Remove it | `npx brynfort uninstall` |

More in [Install, update and remove](docs/installation.md), with every command.

## See more

<table>
  <tr>
    <td width="50%"><a href="docs/disk-and-network.md"><img src="docs/disk-map.png?v=2026-12-29" alt="The disk map: folders as blocks sized by space, with green marks on what can go"></a><br><b>What fills your disk,</b> and what can go</td>
    <td width="50%"><a href="docs/security.md"><img src="docs/security.png?v=2026-12-29" alt="The Security page: serious findings first, each with its reason and a button"></a><br><b>What looks wrong,</b> serious things first</td>
  </tr>
  <tr>
    <td><a href="docs/stacks.md"><img src="docs/stacks.png?v=2026-12-29" alt="The Stacks page: a Kubernetes pod killed for running out of memory, then Python, Docker and more"></a><br><b>What each stack uses,</b> most urgent first</td>
    <td><a href="docs/memory-and-servers.md#ask-a-question"><img src="docs/ask.png?v=2026-12-29" alt="Ask Brynfort answering What can I close, with a button for each answer"></a><br><b>Answers without an AI service:</b> “What can I close?”</td>
  </tr>
</table>

## Questions

**Is it free?** Yes. It's open source under the MIT licence.

**Does it send anything anywhere?** Nothing about you. Once a day it asks GitHub if there is a newer version, and you can turn that off. [Privacy and access](docs/privacy.md)

**Does it use much memory itself?** 40–60 MB for the server, and around 2% of one processor core. The Mac menu-bar icon adds about 12 MB. A file scan uses more while it runs.

**Will it stop something I need?** Only when you click Stop, or confirm a list. Two options can act by themselves, and both are off until you turn them on: [cleaning up leftovers and restarting a runaway server](docs/configuration.md).

**Is it an antivirus?** No. The file scan is an extra look, with [limits we list](docs/security.md#what-the-file-scan-cant-do).

**Can I use it with Cursor or Aider?** Yes, by putting [`brynfort guard`](docs/coding-agents.md#any-other-tool) in front of a command. Cursor and Aider aren't checked by themselves.

**Windows?** Not yet.

**What happened to DevMon?** It's the same tool, renamed in 0.9.0. Older settings [stay where they are](docs/installation.md#if-you-used-devmon).

## Help and contributing

- **Something is broken, or you have an idea:** [open an issue](https://github.com/v-coder4u/brynfort/issues). `npx brynfort doctor` often finds the cause first.
- **You found a security problem:** please [report it privately](SECURITY.md).
- **You want to change the code:** pull requests are welcome. There are no dependencies and no build step. Start with [Development](docs/development.md).

If Brynfort saved your session, a star helps other people find it.

## Licence

[MIT](LICENSE). Product icons come from [Simple Icons](https://simpleicons.org); a few have their own licence, listed at the top of `lib/brands.js`. Names and logos belong to their owners, who don't endorse Brynfort.
