[Brynfort](../README.md) / [Guides](README.md)

# Install, update and remove

Every way to install Brynfort, and every command.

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
./install.sh               # start at login (on a Mac it then opens the dashboard)
```

Installing changes no AI agent's settings by itself. It shows which agents it found and which files would change, and connects them only if you answer yes. Without a terminal to ask in, it connects none.

If another program is using Brynfort's port, install says so and stops. It never stops a program that hasn't proved to be your own Brynfort.

- **macOS:** the menu-bar icon is built during install and needs `swiftc` (`xcode-select --install`).
- **Linux:** install sets up a systemd user service. Running it again after an update restarts Brynfort on the new version; dev servers it started keep running. Notifications use `notify-send`. Crash explanations read the kernel log (`journalctl -k`), which may need your user in the `systemd-journal` or `adm` group. The menu-bar icon, the browser tabs panel and "purge cached memory" are macOS-only.

## Update

When a newer version is out, an Update button appears at the top of the dashboard. One click installs that version and restarts Brynfort; your dev servers, settings and history stay. If it can't do it by itself (npm's folder needs an administrator, or your git clone has changes of its own), it changes nothing and shows the command to run. By hand: `npx brynfort@latest install`.

## Fix a problem

Something not working? `npx brynfort doctor` checks everything Brynfort depends on and prints the command that fixes each problem.

## Remove

To remove it: `npx brynfort uninstall` (or `./uninstall.sh`). That removes the login items and Brynfort's hooks from every coding agent. Your settings, and anything in quarantine, stay in `~/.brynfort`.

## Every command

| Command | What it does |
|---|---|
| `brynfort` | Start Brynfort in the background if it isn't running, and open the dashboard |
| `brynfort run` | Run it in this terminal |
| `brynfort install` / `uninstall` | Start at login (and the menu-bar icon on macOS), or undo that |
| `brynfort status [--json]` | Memory, dev servers and agent sessions |
| `brynfort guard -- <cmd>` | Run a command only if it isn't risky and memory allows (see [Any other tool](coding-agents.md#any-other-tool)) |
| `brynfort hooks [claude\|codex\|gemini\|cursor\|all]` | Connect a coding agent (`--remove` disconnects it) |
| `brynfort protection [on\|off]` | Show, or turn on or off, the security check for coding agents |
| `brynfort security …` | `status`, `scan`, `incidents`, `quarantine`, `skip` and `trust-developer`: the Security page from a terminal. Run it alone for the full list |
| `brynfort doctor [--json]` | Check the setup and print the fix for each problem |

`devmon` still works as another name for `brynfort`.

## If you used DevMon

It is the same tool, renamed Brynfort in 0.9.0. The old `devmon-mac` package points here and the `devmon` command still works. New installs keep their settings in `~/.brynfort`. If you installed before 0.11, yours stay in `~/.devmon` and nothing is moved: read `~/.devmon` wherever these guides say `~/.brynfort`. A few inner names still say devmon (the login items `local.devmon.*`, the `DEVMON_*` variables, the `X-DevMon` header) so that existing setups keep working.
