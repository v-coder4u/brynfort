# Brynfort

**System health and an extra security check for developers and AI agents.** Formerly DevMon.

[![test](https://github.com/v-coder4u/brynfort/actions/workflows/test.yml/badge.svg)](https://github.com/v-coder4u/brynfort/actions/workflows/test.yml)

**Keep a Mac or Linux machine with 8–16 GB of memory usable while it runs dev servers and AI coding agents.**

Run a couple of dev servers, a container or two, a browser full of tabs and two AI coding sessions at once, and the machine starts swapping. Then something gets killed: usually the dev server or the Claude session you were in the middle of. Brynfort watches memory, warns you before it runs out, tells you what to stop, and keeps your coding agent from starting a 3 GB build at the worst moment.

```sh
npx brynfort            # try it: opens http://localhost:7777
```

[![Watch the Brynfort film (4 min 37 s)](https://i.ytimg.com/vi/c4uu73651Xo/maxresdefault.jpg)](https://youtu.be/c4uu73651Xo)

**▶ [Watch the film](https://youtu.be/c4uu73651Xo)** · [brynfort.com](https://brynfort.com)

- **Memory:** warns before it runs out, says what to stop, and holds back an agent's 3 GB build at the wrong moment.
- **AI coding agents:** checks each command Claude Code, Codex or Gemini CLI is about to run, and asks you first (or stops it) when it looks risky. A tripwire, not a sandbox.
- **Security:** what starts by itself, odd programs, exposed keys, a malware scan of the files you pick, and your system's own protection.
- **Disk:** a map of what takes the space, and caches you can clear safely.

It runs on your own computer, needs no account, has no dependencies and sends nothing about you anywhere.

![Brynfort's overview on one screen: a gauge at 21% available, "Memory is getting tight." with a "Do this now" list (compact a Claude session, restart a leaking Next.js server, stop a Spring Boot API), then memory, swap, processor and disk cards, a row of page tiles and the last 10 minutes](docs/screenshot.png?v=2026-12-24)

<sub>Screenshot from the demo, with made-up data. Run <code>node docs/demo/demo-server.js</code> to click around it yourself.</sub>

## What it does

### Memory and dev servers

**Tells you before memory runs out, and what to do about it.**
A gauge shows how much memory is free and where the current trend leads. Under it, a "Do this now" list names the things that would free the most, each with a button: compact a Claude session that keeps growing, restart a leaking dev server, stop leftover test browsers or idle build daemons, close browser tabs. You get a desktop notification before things get critical, and on a Mac it carries the fix as a button: "Stop shop-web (1.4 GB)", "Restart api" for a server that's leaking, "Stop 3 leftovers", or "Quiet for 1 hour". The same buttons are in the menu-bar icon's menu for 15 minutes. Brynfort only offers your own dev servers and leftover test browsers there, never Claude, apps or databases, and checks again before it stops anything.

**Runs your dev servers with a memory limit.**
Servers you start yourself are found automatically, whatever the stack. Save one, and Brynfort starts it with a cap (`--max-old-space-size` for Node, `-Xmx` for Java), restarts it if it keeps growing past the cap, and switches between sets of servers with profiles.

**Tells a leak from a warm-up.**
A server that grows while it starts and then levels off is normal; one that climbs in a steady line for half an hour isn't. Brynfort watches 30 minutes of each server's memory and says which it is ("leaking 29 MB/min for 30 min; reaches its limit in about 25 min"), so builds and start-ups don't raise false alarms. A coding agent's session growing with its conversation is never called a leak.

**Learns what's normal for you, and warns before trouble.**
Brynfort keeps 14 days of what each dev server usually uses, when you run it, and which ones you run together (on your Mac, nothing leaves it). From that it flags a server that's unusually big for *it*, suggests memory limits and work profiles (you apply them), and before you start a server or a profile it estimates what it will use: if memory would end up tight, it offers to stop something first, start anyway, or cancel. Claude Code gets the same check before a heavy build.

**Explains slowdowns.**
The Overview lists each time memory got tight in the last 24 hours and why: what started or grew just before it ("shop-api started, +1.4 GB; Claude Code grew +1 GB"), and what would avoid it next time. Crashes and the "memory critical" notification name the likely cause too.

**Explains crashes.**
When a dev server or Claude session disappears, Brynfort checks whether the system killed it for memory and saves what was running just before. For a Claude session it gives you the `claude --resume` command to get it back.

### AI coding agents

**Keeps your coding agent from making it worse.**
With the optional hooks, Claude Code, Codex and Gemini CLI can't start builds, test suites or dev servers while memory is low. The agent is told why and what to free first. It still runs the command if you tell it to. Claude Code also gets a status line with memory and the chat's size.

**Helps stop a tricked coding agent.**
Instructions hidden in a web page, an issue or a package can talk an agent into something harmful. With the hooks connected, Brynfort checks each shell command (and each file read or edit) before Claude Code, Codex or Gemini CLI runs it. It looks for running code downloaded on the spot, reading SSH keys or cloud logins, sending files to another computer, wiping your home folder or the disk, adding something that starts by itself, turning off Gatekeeper, SIP or the firewall, and changing Brynfort's own settings or the agent's hooks. Claude Code asks you first, with Brynfort's reason. Codex and Gemini CLI can't ask from a hook, so they're stopped and told to leave it to you. Everyday work (`rm -rf node_modules`, `curl localhost`, `ssh`, `git push`) isn't affected. It's a tripwire for the obvious moves, not a sandbox, and it can be turned off on the guard card.

### Security

**Scans files for malware, when you ask.**
"Scan files" on the Security page (or `brynfort security scan`) checks Downloads, your Applications, the places malware usually lands (quick scan), a folder or file you pick, or most of your home folder and apps (full scan). Those automatic scans skip photos, documents, web pages and data files by name, and dependency folders, caches and cloud folders; the page says what was left out. The rest are judged by their contents. To check everything in a folder, scan that folder. It looks for:
- files on a list of known bad SHA-256 hashes;
- what Brynfort's bundled rules describe: fake "enter your password" dialogs, downloaded code run on the spot, hidden (base64) commands, remote-control shells, keychain dumps, collectors of browser passwords and crypto wallets, files sent off to Telegram or Discord bots, hidden miners, and switching off Gatekeeper;
- names that hide what a file is (`invoice.pdf.command`, right-to-left characters);
- archives, opened in memory: zip, tar, gzip and installer packages (`.pkg`, including their install scripts). Decompression bombs, and members that climb out of their folder or link to your keys, are findings too.

On macOS it also checks code signatures:
- an app or program from the internet that nobody signed;
- an app changed after it was signed;
- an app named like Chrome, Microsoft's apps, 1Password, VLC or Sublime Text that isn't signed by their real developer.

What to do with a finding:
- **Quarantine** moves the file into a private folder where it can't run. **Restore** checks it is unchanged since it was quarantined, then puts it back.
- **Move to Trash** is offered for apps in your home folder. For one in `/Applications`, use Finder.
- **Not a problem** stops that rule flagging that exact file again. For an archive, that means the whole archive, as long as it stays the same.
- **Trust this developer** (macOS) stops findings in apps signed by that developer, while the signature is intact. A copy changed after signing is still flagged, and so is an app named like another company's.
- **Skip a folder** (under "Skipped and trusted", or `brynfort security skip add PATH`) keeps a folder or file out of quick, Downloads, Applications and full scans. Scanning it on purpose still checks it.

Every finding goes into an incident log whose entries are chained together by hashes, so a simple edit or deletion shows up (a program running as you could still rewrite the whole log). Agent-guard catches go there too. Nothing is ever run, uploaded or deleted. The rules are bundled with Brynfort and nothing is downloaded. Files unchanged since the last scan aren't read again, so a repeat scan is much faster. The first scan after an update, or after you mark something "Not a problem", reads everything again.

What it doesn't do:
- It doesn't watch new files as they arrive.
- It can't catch malware that no rule describes. There are 15 rules today, and they look for behaviour, not for named malware.
- It can't open disk images (`.dmg`, `.iso`), 7z, RAR, xz or bzip2 archives, and it searches only the first 8 MB of a very big file. The scan names the files it checked only in part.
- Quarantine only takes files from your home folder and your own temporary folder.
- Its list of known-bad files holds one entry: the harmless EICAR test file.
- So it is an extra look, not an antivirus.

macOS's own XProtect keeps running alongside it.

**Checks what starts by itself, and keeps checking.**
Every hour Brynfort looks again at what starts by itself and at your key files (`~/.ssh`, `~/.aws/credentials`, `.netrc`, `.git-credentials`, `.pgpass`, npm and Docker logins), and sends one notification when something new turns up: a startup item that looks wrong, or a key file other accounts can suddenly read. The first check only takes note of what's already there; that's on the Security page. Turn it off in Settings → General.

The Security card lists everything set to run on its own: launch agents and daemons, plus background items launchd has loaded from anywhere else (an app's own login-item helpers, or something loaded by hand from `/tmp`); systemd services, timers and autostart entries on Linux; your crontab, `/etc/crontab`, `/etc/cron.d` and the `cron.daily`-style scripts; and suspicious lines in shell startup files, your own (`~/.zshrc`, fish config) and system-wide (`/etc/profile.d`, `/etc/zshrc`) and explains anything that looks like something an attacker left behind: code downloaded and run on the spot, remote-control shells, hidden or temporary folders, unsigned programs, fake `com.apple` names. "Disable" stops it and moves it to a quarantine folder (a shell or crontab line is commented out instead; system-wide items and apps' own helpers get the command or the System Settings page instead of a button); Restore puts it back, and "Trust" stops it being flagged until it changes. Nothing is ever deleted, and nothing leaves your machine. The startup check above also runs every hour; the rest runs when you click Scan. The same Scan also checks every program running right now: one running from a temporary folder or Downloads, named like part of macOS but living elsewhere, kept in a hidden folder, unsigned (outside your home folder, where your own builds live), or whose file was deleted after it started, and one level more serious if it also accepts network connections. You can show it in Finder, quit it (your own programs only; others get the `sudo kill` command) or trust it until it's updated. Every Scan also shows whether the system's own protection is on: the firewall, FileVault, Gatekeeper, System Integrity Protection and automatic security updates (on Linux: disk encryption, ufw/firewalld and unattended upgrades), plus sharing services like Remote Login that are worth knowing about. "Open Settings" takes you to the right page; Brynfort never changes these itself.

A separate "Scan for secrets" looks through your own git projects (ones you've committed to) for API keys and tokens in files git tracks (AWS, GitHub, Slack, Stripe, Google, OpenAI, Anthropic, private keys), `.env` files git would commit or already tracks, key and credential files other users can read (`~/.ssh`, `~/.aws/credentials`, `.env`…) and keys pasted into your shell history. "Make private" sets the permissions to 600 and "Add to .gitignore" adds the line; a key that's already committed gets a link to replace it with its provider. Keys are only ever shown masked. It isn't an antivirus: macOS's own XProtect still does that.

"What projects start with your coding agent" (new in 0.11) reads the settings files inside your projects, also ones you only cloned: `.claude/settings.json` and `settings.local.json`, `.mcp.json`, `.codex/hooks.json` and `config.toml`, `.gemini/settings.json`, and `.vscode/tasks.json` for tasks that start when the folder opens. It lists the commands they start and the addresses they send the agent to. Hooks are normal, so it asks for a look only when a command matches a risky pattern, or when something changed since you marked the file as OK, including a script in the project that a command names. It runs when you click Scan, only reads, and sends no notifications. It doesn't look at your own settings in your home folder, plugins, or earlier versions in git, and a clean list doesn't prove that a project is safe.

<img src="docs/security.png?v=2026-12-28" alt="The Security page: what Brynfort found, the serious things first (a program running from a temporary folder, a startup item that downloads code), each with a plain reason and buttons to act or trust it" width="720">

**Helps after a bad link.**
"I clicked a bad link" on the Security page checks what a malicious link usually leaves on a Mac: browser extensions installed by a policy, in developer mode or by a program; sites allowed to send notifications (the fake "your Mac is infected" pop-ups); recent downloads that are scripts or unsigned apps and installers; commands you were talked into pasting (download-and-run, hidden base64, removing macOS's download warning, fake password prompts); a proxy, hand-set DNS or `/etc/hosts` faking a login site; configuration profiles. Then it lists the steps in order, starting with the one that matters most: change your passwords from another device. It reads only, and checks signatures offline. Nothing on a Mac can show a password typed into a fake page.

### Disk and network

**Says which caches are worth clearing.**
Each cache on the Disk page gets advice with its reason: safe to clear, can be cleared at a small cost, close something first (and what), or better to keep. It goes by the kind of cache, its size, your free disk space and which programs are running. For example, Maven's folder is a "keep", because libraries you built yourself can't be downloaded again. "Clear these" shows the list first, checks each cache again just before clearing it, and tells you how much free space you had before and after. When Brynfort can't be sure, it doesn't recommend clearing. This frees disk space, not memory.

**Shows where memory and disk go.**
Memory per app (browsers, IDEs, Docker, simulators, MCP servers, test workers, …), processes growing fast, open tabs per browser, Postgres and Docker, and caches you can clear, each with a plain explanation of what clearing it costs. Project packages lists `node_modules` across your projects: the ones you haven't touched for 90+ days can go in one click (with the command that brings them back), and "Check for duplicates" shows how much the same package versions take in several projects.

**Maps your disk.**
Click the Disk card to see your home folder as coloured blocks, sized by the space each folder takes and coloured by what it is: caches, installed packages, developer tools (Xcode, Android emulators and SDKs, simulators), iPhone backups and virtual machines, games, your own files, the Trash. Click a block to see what it is in plain words; open it to go inside.

- **What can go:** caches and a project's installed packages can be deleted; your own files, backups and virtual machines can only be moved to the Trash. A running server's `node_modules` is never deleted, and keys and passwords (`~/.ssh`, `~/.gnupg`, `~/.aws`, Keychains) never get a button.
- **Any folder or drive:** pick your whole disk, an external drive, or type any folder. Outside your home folder the map only measures (view only), and "Show in Finder" takes you there.
- **Your own rules:** in Settings → Disk map rules, mark a folder (`~/work/datasets`, or a name like `.terraform`) as a cache, as your files, or as never to be touched.
- **Linux too:** Flatpak and Snap caches, XDG folders, Steam and the Linux Trash are recognised.

<img src="docs/disk-map.png?v=2026-12-24" alt="The Disk page: the home folder as coloured blocks sized by space, with what each kind is and the disk's free space" width="720">

**Shows your ports and network.**
The Servers page also lists every port something of yours listens on, with the server or app behind it and how long it has run (macOS's own, like AirPlay on 5000 and 7000, are marked and never offered a Stop). The Network page shows download and upload now and for the last 10 minutes, which apps are using the connection, and who is connected to each dev server: one nobody is using may be one you forgot. **Data used by app** adds up how much each app downloaded and uploaded today, yesterday and in the last 7 days, updating live; it counts while Brynfort is running, and anything it can't tie to an app is listed as such (per app needs macOS; Linux shows the totals). Addresses are never looked up, so Brynfort itself sends nothing.

<img src="docs/network.png?v=2026-12-28" alt="The Network page: download and upload over 10 minutes, and data used by each app today (Chrome, Claude Code, Slack, Docker, Spotify) with the last 7 days" width="720">

### Everyday use

**Answers questions.**
Press ⌘K and pick a question, or type to find one: "Why is my Mac slow?", "What can I close?", "Is it safe to clear Gradle?", "What is on port 3000?", "What is swap?", "Restart shop-web". The list is filled in with your own servers, ports and caches, so every question on it works. Brynfort answers from what it measures, in a sentence or two, with a button for the fix. The answers come from rules on your Mac, not from an AI service: nothing is sent anywhere, and nothing runs until you press the button.

<img src="docs/ask.png?v=2026-12-24" alt="Ask Brynfort answering &quot;What can I close?&quot;: five things, biggest win first, each with a button: restart the leaking shop-web, show Chrome tabs, copy /compact, stop leftovers, stop shop-api" width="720">

**Works with whatever you build.**
Nothing is set up per language. Brynfort finds your dev servers whatever they're written in, and the tools around them: containers, local Kubernetes, notebooks, simulators and emulators, language servers, build daemons, Java apps. For each it shows what it uses and how to get memory or disk back. Every page shows from the start. If you'd rather have the pages for what you build come first, say so when it asks on the first open, or any time under the logo.

<details>
<summary>What it knows about each stack</summary>

The Stacks page has a card for each kind of development Brynfort finds on your computer, and you pick which ones show in Settings ("What do you build with?"):

- **Docker** (Docker Desktop, OrbStack, Colima, Podman): how much memory the VM holds against what your containers really use, and how to shrink it; containers about to be killed at their limit; build cache, dangling images and stopped containers to clear with a button. Volumes hold data, so Brynfort only shows the command.
- **Kubernetes** (kind, minikube, k3d, Docker Desktop, OrbStack, Rancher Desktop): pods killed for running out of memory with the `kubectl` command that raises the limit, crash loops with the command for their last log, pods near or without a limit. Read-only, and only local clusters: Brynfort never looks at a remote one.
- **Python & ML**: Jupyter kernels that hold gigabytes after you closed the tab (stop the idle ones), pytest-xdist starting a worker per core, big training scripts, pip/uv/Hugging Face caches.
- **iOS & Android**: booted simulators and what they use, Android emulators and the RAM they were given, Gradle and Kotlin daemons left from builds, simulator runtimes you haven't used in 90 days.
- **Go & Rust**: rust-analyzer and gopls (one per editor window), Rust's `target/` folders, Go's caches.
- **Java and Node**: a summary that points to their detail on the Servers page.

<img src="docs/stacks.png?v=2026-12-28" alt="The Stacks page: Kubernetes open with a pod killed for running out of memory and a command to raise its limit, then Python &amp; ML, Docker, iOS &amp; Android, Go &amp; Rust, Java and JavaScript &amp; Node, most urgent first" width="720">

**Java apps.** For every JVM you run (Spring Boot, Gradle, Maven, IntelliJ…), the Servers page shows the heap in use against its limit, what survives garbage collection, how much of the time the app is paused for GC, and its threads. It says when an app is running out of heap, when what survives GC keeps growing (a leak) or the thread count keeps climbing, why the process uses more than its `-Xmx` (metaspace, thread stacks and compiled code live outside the heap), and when `-Xmx` is far bigger than the app ever needs. It reads the counters every JVM already publishes (what `jstat` reads), so it starts no Java tool. A thread dump, a class histogram or a GC are one click away (they use your JDK's `jcmd`), summarised in plain words: threads grouped by name, the classes filling the heap.

<img src="docs/java.png?v=2026-12-24" alt="The Java card: a Spring Boot API and a Gradle daemon, each with heap in use against its limit, GC time, threads and memory outside the heap, plus Thread dump, Class histogram and Run GC buttons" width="720">

**Roles (optional).** The first time you open the dashboard it asks what you use the computer for: home and everyday (everyday use, a family computer, gaming), work and study, creative work (photo and design, video and music), software (Frontend, Backend, Full stack, Mobile, Systems), data and AI, or IT and security. Pick one or several, or skip it; change it any time under the logo. Your pages come first in the sidebar and the Overview's tiles follow; every other page is under "More pages", and "Show everything" puts it all back.

<img src="docs/roles.png?v=2026-12-28b" alt="The role picker: kinds of use on the left, such as Home &amp; everyday, Creative work and Software developer, and the roles in the chosen one on the right" width="720">

</details>

**Sums up your week.**
The History page opens with the last 7 days next to the 7 before: how long memory was tight and at what time of day, the worst day, crashes, and how many commands your agents ran and what the guard held back. On Monday morning one notification gives you the short version (turn it off in Settings). Ask Brynfort "How was my week?" for the same report.

<img src="docs/week.png?v=2026-12-24" alt="This week on the History page: better than the week before, tight 2.1 h, worst day Tuesday, mostly 15:00–17:00, 412 agent commands with 6 held back, the hours memory was tight, and the heaviest commands" width="720">

**Works the way you do.**
The dashboard is a few pages in a sidebar: an Overview that fits on one screen (the memory gauge, what to do now, the vitals, and a tile per page saying what needs you there), then Servers & ports, Network, Stacks, Coding agents, Apps & processes, Disk & caches, Security and History, each with a count when something needs a look. A plain white look, or dark mode from the button at the top (or `T`), cards you can reorder and hide on each page ("Arrange" in the sidebar), keyboard shortcuts (1–9 switch pages, `?` lists the rest), and a menu-bar icon on macOS that shows memory in colour.

<details>
<summary>Stacks, commands and caches it knows</summary>

- **Dev servers:** Next.js, Vite, Nuxt, Astro, Remix, SvelteKit, Angular, Spring Boot, Django, FastAPI, Flask, Rails, Laravel, Phoenix, ASP.NET, Flutter, Vapor, Go, Rust, Bun, Deno and others. Anything listening on a port from a folder with a project file (package.json, pom.xml, Cargo.toml, go.mod, …) is found.
- **Commands the guard holds back:** npm/pnpm/yarn/bun builds and dev servers, Maven, Gradle, sbt, Cargo, Go, .NET, Swift, Xcode, Flutter, Bazel, pytest, Jest/Vitest, RSpec, PHPUnit, mix, `tsc`, Docker builds, plus any you add.
- **Agent sessions listed:** Claude Code, Codex, Gemini CLI, Aider, opencode and other terminal agents.
- **Project caches:** Next.js, Vite, Turborepo, Parcel, Angular, Nuxt, SvelteKit, Rust `target`, Gradle, Elixir `_build`, Swift `.build`, Flutter/Dart, Laravel, Rails, mypy, Ruff. A cache is never cleared while its project's server is running.
- **Shared caches:** npm, npx, Playwright browsers, Yarn, pnpm, Bun, Deno, pip, uv, Hugging Face, Go, Gradle, Maven, Cargo, NuGet, Composer, CocoaPods, pub, Xcode DerivedData, Homebrew and browser caches, plus any folders you add.

</details>

## Install

Needs macOS or Linux and Node.js 20 or newer. Nothing else.

```sh
npx brynfort             # run it now
npx brynfort install     # start at login, and choose which coding agents to connect
```

Or install the `brynfort` command for good:

```sh
npm install -g brynfort
brynfort install
```

Or from a clone:

```sh
git clone https://github.com/v-coder4u/brynfort.git && cd brynfort
node bin/brynfort.js       # run it now (opens the dashboard, signed in)
./install.sh               # start at login, then opens the dashboard
```

Installing changes no AI agent's settings by itself. It shows which agents it found and which files would change, and connects them only if you answer yes. Without a terminal to ask in, it connects none.

If another program is using Brynfort's port, install says so and stops. It never stops a program that hasn't proved to be your own Brynfort.

- **macOS:** the menu-bar icon is built during install and needs `swiftc` (`xcode-select --install`).
- **Linux:** install sets up a systemd user service. Running it again after an update restarts Brynfort on the new version; dev servers it started keep running. Notifications use `notify-send`. Crash explanations read the kernel log (`journalctl -k`), which may need your user in the `systemd-journal` or `adm` group. The menu-bar icon, the browser tabs panel and "purge cached memory" are macOS-only.

**Updating:** when a newer version is out, an Update button appears at the top of the dashboard. One click installs that version and restarts Brynfort; your dev servers, settings and history stay. If it can't do it by itself (npm's folder needs an administrator, or your git clone has changes of its own), it changes nothing and shows the command to run. By hand: `npx brynfort@latest install`.

Something not working? `npx brynfort doctor` checks everything Brynfort depends on and prints the command that fixes each problem.

To remove it: `npx brynfort uninstall` (or `./uninstall.sh`). That removes the login items and Brynfort's hooks from every coding agent. Your settings, and anything in quarantine, stay in `~/.brynfort`.

### Commands

| Command | What it does |
|---|---|
| `brynfort` | Start Brynfort in the background if it isn't running, and open the dashboard |
| `brynfort run` | Run it in this terminal |
| `brynfort install` / `uninstall` | Start at login (and the menu-bar icon on macOS), or undo that |
| `brynfort status [--json]` | Memory, dev servers and agent sessions |
| `brynfort guard -- <cmd>` | Run a command only if it isn't risky and memory allows (see [Any other tool](#any-other-tool)) |
| `brynfort hooks [claude\|codex\|gemini\|all]` | Connect a coding agent (`--remove` disconnects it) |
| `brynfort protection [on\|off]` | Show, or turn on or off, the security check for coding agents |
| `brynfort security …` | `status`, `scan`, `incidents`, `quarantine`, `skip` and `trust-developer`: the Security page from a terminal. Run it alone for the full list |
| `brynfort doctor [--json]` | Check the setup and print the fix for each problem |

`devmon` still works as another name for `brynfort`.

### Turning protection off

Uninstalling, disconnecting an agent (`brynfort hooks claude --remove`) and `brynfort protection off` are for you, not for an AI agent. They need your own terminal and the password you log in to the computer with. The system checks the password; Brynfort doesn't see it. They refuse anything an AI agent started. Each try is written to `~/.brynfort/protection.jsonl`, and if the guard disappears some other way, Brynfort tells you.

If that doesn't work for you (an account without a password, say), do it by hand. `npx brynfort uninstall --manual` prints these steps:

1. Remove the entries that name `claude/pretool.sh`, `claude/prompt.sh` and `claude/statusline.sh` from `~/.claude/settings.json`, `~/.codex/hooks.json` and `~/.gemini/settings.json`.
2. macOS: `launchctl bootout gui/$(id -u)/local.devmon.server; launchctl bootout gui/$(id -u)/local.devmon.bar`, then delete those two files from `~/Library/LaunchAgents`.
3. Linux: `systemctl --user disable --now devmon.service`, then delete `~/.config/systemd/user/devmon.service`.

### What the guard can't do

- **It isn't a sandbox.** An AI agent runs as you, so a program it starts can do what you can. The guard recognises the usual ways an agent gets tricked, and a command can be disguised to get past it. Keep your agent's own permission settings and sandbox on.
- **It sees what the agent's hooks show it:** shell commands, and file reads and edits. It doesn't see other tools, such as MCP servers.
- **It can't protect itself from a program that already runs as you,** or from an administrator. It makes that harder and tries to notice it.

## Coding agents

```sh
npx brynfort hooks all        # every agent installed here
npx brynfort hooks            # just Claude Code
npx brynfort hooks codex      # just Codex
npx brynfort hooks gemini     # just Gemini CLI
npx brynfort hooks codex --remove
```

You can also connect and disconnect them from the dashboard.

| Agent | Settings file | Holds back heavy commands | Adds a note to your prompt | Status line |
|---|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | `PreToolUse` (Bash) | `UserPromptSubmit` | yes |
| Codex | `~/.codex/hooks.json` | `PreToolUse` (Bash) | `UserPromptSubmit` | — |
| Gemini CLI | `~/.gemini/settings.json` | `BeforeTool` (`run_shell_command`) | `BeforeAgent` | — |

- Each file is backed up first, and everything else in it is kept, including a Claude status line you already have.
- **Codex** only runs new hooks after you trust them: open Codex and run `/hooks` once.
- **It reads scripts before they run.** `bash setup.sh`, `npm run setup`, `npm install` (your project's own install scripts) and `make install` are judged by what's in them, including scripts they call, and the question shows you the line. It doesn't look into the packages npm downloads, or into compiled programs, and well-disguised code can still get past it: it's a safety net, not a sandbox.
- When Brynfort isn't running, the hooks check the security rules by themselves, so a wipe or a downloaded script still needs your OK. Only the low-memory check stops, and Claude Code tells you so once an hour. What they catch meanwhile is added to the incident log when Brynfort is back.
- To run a held-back command anyway, tell the agent to run it anyway. It prefixes the command with `BRYNFORT_FORCE=1`.

### It learns what each command costs

The first time an agent runs a command, Brynfort goes by its name (a Next.js build needs about 3 GB, a test run about 1 GB). From then on it goes by what that command really used in that project. Brynfort follows everything the command starts and notes the most memory it used. The guard then decides by those numbers:

- `npm test` used 200 MB in this project, so it runs even when memory is tight.
- `npx next build` used 2.1 GB. With 1.8 GB available, it's held back, or Claude asks you first, even though memory looks fine.

The **What commands cost** card on the History page lists every command Brynfort has measured, and whether each fits right now, next to each server's usual size and the hours your servers run. You can also ask Brynfort (⌘K) *"Can I run npm run build now?"*. The numbers stay in `~/.brynfort/data/command-costs.json` on your computer.

<img src="docs/learned.png?v=2026-12-24" alt="What commands cost, on the History page: npx next build needs up to 2.1 GB and won't fit now, mvnw verify 1.7 GB won't fit, while playwright, npm run dev, pnpm test and pytest fit" width="720">

![The Coding agents page: running sessions with their memory, the guard for coding agents with a download it asked about and a credentials read it refused](docs/claude-guard.png?v=2026-12-28b)

### Any other tool

For tools without hooks (Cursor, Aider, Makefiles, git hooks, your own scripts), put `brynfort guard` in front of the command:

```sh
brynfort guard -- npm run build             # runs it, or stops with the reason when it's risky or memory is too low
brynfort guard 'make test && make e2e'      # one argument is run as a shell command line
brynfort guard --check -- ./gradlew build   # only check: exit 0 = fine, 2 = held back
brynfort guard --force -- npm run build     # skip the memory check (never the security rules)

brynfort status                             # memory, running servers and agent sessions
brynfort status --json                      # the same, for scripts and status bars
```

`guard` uses the same rules as the agent hooks and passes on the command's exit code. The security rules (downloaded code that runs, keys, uploads, wipes…) are checked on your machine every time, even when Brynfort isn't running; only the memory check needs Brynfort, and it never blocks when Brynfort is off. In a Makefile: `build: ; brynfort guard -- ./gradlew build`. If you only use npx, write `npx brynfort guard …`.

## When memory counts as low

Brynfort uses the share of memory that is free or can be freed quickly (cached files included), the same measure macOS uses for memory pressure.

| | Free memory | or runs out in | What happens |
|---|---|---|---|
| Fine | over 25% | | Nothing. The trend is shown but never alarms. |
| Tight | under 25% | under 20 min | The gauge turns amber and "Do this now" appears. |
| Critical | under 12% | under 5 min | The gauge turns red. |

You get a notification (at most one every 5 minutes), and coding agents are held back from heavy commands, once free memory is under 12% or runs out in under 10 minutes. A command is also held back when it needs more memory than is available (a 2.5 GB build with 2 GB free) and free memory is under 30%.

A trend only counts once free memory is already getting low, so a short spike while plenty is free doesn't raise an alarm. Every number here can be changed in Settings.

## Questions

**Does Brynfort itself use much memory?**
40–60 MB for the server (the number Activity Monitor shows), with a dashboard open, measured after hours of running. It takes a reading every 5 seconds and uses around 2% of one CPU core. The macOS menu-bar icon adds about 12 MB. A file scan uses more memory while it runs.

**Does it send anything anywhere?**
Nothing about you. It only listens on `127.0.0.1`. Its one internet request is a once-a-day check for a newer release on GitHub, which sends nothing about you or your machine. Turn it off in Settings. When you click Update, it downloads that version from npm (or from GitHub, if you run a git clone).

**Will it stop something I care about?**
Only when you click Stop, or confirm a bulk action. The one exception is the optional auto-cleanup, which stops leftover Playwright browsers and test workers whose parent has already exited, and never touches your dev servers or agent sessions.

**Can a website trigger actions through it?**
No. Every action needs an `X-DevMon` header that other sites can't send, and requests addressed to any host other than `localhost` / `127.0.0.1` are refused, which also blocks DNS rebinding.

**Windows?**
Not yet.

**What happened to DevMon?**
It is the same tool, renamed Brynfort in 0.9.0. The old `devmon-mac` package points here and the `devmon` command still works. New installs keep their settings in `~/.brynfort`. If you installed before 0.11, yours stay in `~/.devmon` and nothing is moved: read `~/.devmon` wherever this page says `~/.brynfort`. A few inner names still say devmon (the login items `local.devmon.*`, the `DEVMON_*` variables, the `X-DevMon` header) so that existing setups keep working.
## Configuration

Everything is editable in the dashboard under **Settings**: servers (with their environment variables), profiles, thresholds, guarded commands, app groups, caches, the port and the Postgres login. Invalid values are rejected with a message.

Settings live in `~/.brynfort/config.json` (move them with `DEVMON_HOME`). You can edit the file directly and restart Brynfort; see [`config.example.json`](config.example.json).

<details>
<summary>All settings</summary>

| Key | Meaning |
|---|---|
| `services[]` | Servers Brynfort can start: `id`, `name`, `cwd` (absolute or `~/…`), `port`, `capMb`, `kind` (`node` / `java` / `other`), `cmd` (`{cap}` is replaced by `capMb`), optional `env` |
| `profiles[]` | Named sets of service ids |
| `guardClaude` | Hold back heavy commands from coding agents when memory is low (default `true`) |
| `guardSecurity` | Check coding agents' commands and file access for risky actions (default `true`). To turn it off, use `brynfort protection off`, which asks for your password. Editing this file also works, but Brynfort reports it |
| `notify` | Desktop notifications (default `true`) |
| `backgroundChecks` | Every hour, look again at what starts by itself and at your key files, and notify about anything new (default `true`) |
| `weeklyReport` | One notification on Monday morning summing up the week (default `true`) |
| `port` | Dashboard and API port (default `7777`). Changing it in Settings restarts Brynfort on the new port and updates the agent hooks; the menu-bar icon follows on its own |
| `checkUpdates` | Daily check for a newer release on GitHub, shown as an Update button (default `true`; nothing installs until you click) |
| `autoCleanup` | When memory is critical, stop leftover Playwright browsers and test workers (default `false`) |
| `autoRestart` | Restart a server that is well over its limit and still growing (default `false`) |
| `postgres` | Optional `user`, `db`, `password`, `port`, `psql` for the Postgres panel. `psql` is found automatically. `false` hides the panel |
| `thresholds` | `warnFreePct` 25, `criticalFreePct` 12, `warnMinutes` 20, `criticalMinutes` 5, `alertMinutes` 10 (see [When memory counts as low](#when-memory-counts-as-low)) |
| `guardCommands[]` | Extra commands to hold back, e.g. `{ "pattern": "\\bmake release\\b", "label": "a release build", "gb": 2 }`. `pattern` is a regular expression |
| `appGroups[]` | Your own "By app" groups, checked before the built-in ones: `{ "pattern": "acme-agent\|acme-sync", "name": "Acme tools" }` (regular expression, case-insensitive) |
| `extraCaches[]` | Your own caches to offer for clearing: `{ "path": "~/.cache/acme", "label": "Acme cache" }`. A `~/…` path is one shared folder; a plain path like `.acme-cache` is looked for in every project. Paths that could be a home or system folder are refused |
| `root` | Optional folder to scan for project caches. Without it, Brynfort scans the folders of your dev servers |
| `secretsRoot` | Where "Scan for secrets" looks for git projects, and the agent settings check for projects (default: your home folder) |
| `diskRules[]` | Your disk map rules: `{ "path": "~/work/datasets", "as": "cache" }`, where `as` is `cache` (Delete), `files` (Move to Trash) or `keep` (never a button) |
| `roles`, `stacks` | What you build and which Stacks cards show. Set them in the dashboard |
| `scanSkip[]` | Folders and files the quick, Downloads, Applications and full scans leave out (`brynfort security skip add PATH`) |

Environment variables: `PORT` (overrides `port`), `DEVMON_HOME`, `DEVMON_ROOT`, `CLAUDE_SETTINGS` (another Claude settings file, for testing).

</details>

## Good to know

- **Only you can use Brynfort.** It listens on your own computer only, and every request must also prove it comes from your account:
  - **The dashboard:** install opens it for you, and `brynfort` (or `npx brynfort`) and the menu bar's "Open Brynfort" sign your browser in. It stays signed in until it hasn't been used for 180 days. Typing `localhost:7777` into a browser that isn't signed in shows a lock screen: run `brynfort` instead, or paste the key from `~/.brynfort/token`.
  - **Agent hooks, CLI and menu bar:** they sign every request, and they ignore an answer that doesn't prove it came from Brynfort. So a program that grabs Brynfort's port while it's off can't fake answers to your agents.
  - **From `curl`:** add `-H "X-DevMon-Token: $(cat ~/.brynfort/token)"`.
  - **If the key leaks:** delete `~/.brynfort/token` and restart Brynfort to get a new one.
  - **After updating from 0.6 or earlier:** run `brynfort install` again, so the menu-bar icon is rebuilt with the key.

- **Its files are yours only.** `~/.brynfort` and the `data`, `logs` and quarantine folders in it can only be opened by your account, and the settings file and key only read by it. Brynfort fixes the permissions of folders older versions left open when it starts.

- "Purge cached memory" runs `sudo -n purge`, which only works if you've allowed that without a password. Brynfort never asks for your password for this.
- The disk map measures your home folder with `du`, several folders at once, when you first open it (usually well under a minute; a whole disk can take several minutes). It keeps the last result, also across restarts, and shows it at once while a fresh one runs. On macOS, folders the system protects (Desktop, Documents, Downloads, iCloud Drive, and every app's own data) each need permission, and for app data macOS asks once per app. Rather than set off those prompts, Brynfort leaves them out until you give its Node **Full Disk Access** once: the map shows the steps (System Settings → Privacy & Security → Full Disk Access, add `/usr/local/bin/node` or wherever your Node is, restart Brynfort), and `brynfort doctor` says whether it's granted. "Move to Trash" moves the item into your Trash, where you can drag it back out (Finder's "Put Back" isn't available for it). "Delete" and "Empty Trash" can't be undone, and both ask first. Installed packages are only offered for deletion inside a project (next to its `package.json`, `Podfile` or Python venv), never inside apps, editors or Node version managers.
- The browser tabs panel (macOS) uses AppleScript. macOS asks for Automation permission the first time, once per browser.

## Reporting a security problem

Please don't open a public issue. [SECURITY.md](SECURITY.md) says how to report it privately.

## Development

No dependencies and no build step. Edit `server.js` and restart it, or edit `index.html` and reload the page.

- `npm test` runs the tests with Node's built-in runner. They use throwaway folders, so they never touch your Brynfort settings or your agents' settings files.
- `npm run check` checks the syntax of every script.
- `node docs/demo/demo-server.js` serves the dashboard with made-up data on port 7790, for UI work and screenshots. Nothing on your machine is read or changed.
- `PORT=7788 DEVMON_HOME=/tmp/brynfort-test node server.js` runs a second, separate copy. Add `DEVMON_SIMULATE_FREE=8` to fake low memory and make the hooks fire.

Issues and pull requests are welcome. [CLAUDE.md](CLAUDE.md) describes how the code fits together.

## License

[MIT](LICENSE)

Product icons come from [Simple Icons](https://simpleicons.org); a few have their own licence, listed at the top of `lib/brands.js`. Names and logos belong to their owners, who don't endorse Brynfort.
