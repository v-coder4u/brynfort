[Brynfort](../README.md) / [Guides](README.md)

# AI coding agents

How to connect Claude Code, Codex, Gemini CLI and Cursor, what the guard checks, and where it stops.

![How the guard works: your agent is about to run a command, Brynfort checks it, and it runs, is stopped, or waits](how-the-guard-works.png)

## Connect an agent

```sh
npx brynfort hooks all        # every agent installed here
npx brynfort hooks            # just Claude Code
npx brynfort hooks codex      # just Codex
npx brynfort hooks gemini     # just Gemini CLI
npx brynfort hooks cursor     # just Cursor (new in 0.18.0)
npx brynfort hooks codex --remove
```

You can also connect and disconnect them from the dashboard.

| Agent | Settings file | Holds back heavy commands | Adds a note to your prompt | Status line |
|---|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | `PreToolUse`, and `PreSkillShellCommand` from Claude Code 2.1.332 | `UserPromptSubmit` | yes |
| Codex | `~/.codex/hooks.json` | `PreToolUse` (Bash) | `UserPromptSubmit` | — |
| Gemini CLI | `~/.gemini/settings.json` | `BeforeTool` (`run_shell_command`) | `BeforeAgent` | — |
| Cursor | `~/.cursor/hooks.json` | `beforeShellExecution` | — | — |

- Each file is backed up first, and everything else in it is kept, including a Claude status line you already have.
- **Codex** only runs new hooks after you trust them: open Codex and run `/hooks` once.
- **Cursor** (now called Grok Build, new in 0.18.0): this is for its app, not its terminal version, its cloud agents or Tab completions. It asks you about a risky command. A risky file read, search, write or delete is stopped, because Cursor doesn't ask there yet. Cursor also runs Claude Code's hooks unless you switched that off; Brynfort notices, so you aren't asked twice.
- **It reads scripts before they run.** `bash setup.sh`, `npm run setup`, `npm install` (your project's own install scripts) and `make install` are judged by what's in them, including scripts they call, and the question names the file and the line number (never the line itself, which could hold a password). It doesn't look into the packages npm downloads, or into compiled programs, and well-disguised code can still get past it: it's a safety net, not a sandbox.
- When Brynfort isn't running, the hooks check the security rules by themselves, so a wipe or a downloaded script still needs your OK. Only the low-memory check stops, and Claude Code tells you so once an hour. What they catch meanwhile is added to the incident log when Brynfort is back.
- On a very busy computer the check can be slow. From 0.18.0 the agents wait up to 30 seconds, and after 20 the guard answers by itself: Claude Code asks you, the other agents are told to try again. Before 0.18.0 the limit was 5 seconds, and then the command went ahead without an answer. If the guard's script is missing or can't start, the agent still carries on without it: `brynfort doctor` shows that.
- From 0.18.0, commands written into a Claude Code skill (they run while the skill loads) are checked too. That needs Claude Code 2.1.332 or later. Nobody can be asked at that moment, so a risky one is refused.
- To run a held-back command anyway, tell the agent to run it anyway. It prefixes the command with `BRYNFORT_FORCE=1`.

## Heavy commands wait

With the optional hooks, Claude Code, Codex, Gemini CLI and Cursor can't start builds, test suites or dev servers while memory is low. The agent is told why and what to free first. It still runs the command if you tell it to. Claude Code also gets a status line with memory and the chat's size.

## Risky commands

Instructions hidden in a web page, an issue or a package can talk an agent into something harmful. With the hooks connected, Brynfort checks each shell command (and each file read or edit) before Claude Code, Codex, Gemini CLI or Cursor runs it.

It looks for:
- running code downloaded on the spot
- reading SSH keys or cloud logins
- sending files to another computer
- wiping your home folder or the disk
- adding something that starts by itself
- turning off Gatekeeper, SIP or the firewall
- changing Brynfort's own settings or the agent's hooks

Claude Code asks you first, with Brynfort's reason, and so does Cursor for commands. Codex and Gemini CLI can't ask from a hook, so they're stopped and told to leave it to you.

Everyday work (`rm -rf node_modules`, `curl localhost`, `ssh`, `git push`) isn't affected. It's a tripwire for the obvious moves, not a sandbox. You can [turn it off](#turning-protection-off) with your computer password.

![The Coding agents page: sessions with their memory, and the guard with what it checks](claude-guard.png?v=2027-01-01)

## Work you could lose

*New in 0.15.0.* An agent can also do damage by an honest mistake. Before a command deletes work or data that is hard or impossible to get back, Claude Code and Cursor ask you first. It says what you would lose, and often gives a safer way. Codex and Gemini CLI can't ask, so the command is blocked and the agent is told to ask you.

| Kind | Examples |
|---|---|
| Changes you haven't committed | `git reset --hard`, `git checkout .`, `git restore`, `git clean -f`, `git stash drop` |
| Git history | `git push --force`, deleting a branch on the server, `git branch -D` |
| Folders | the whole project, its `.git`, or a folder outside the project |
| Databases | `DROP TABLE`, `TRUNCATE`, `DELETE` without `WHERE`, `redis-cli flushall`, `prisma migrate reset`, `rails db:drop` |
| Docker and Kubernetes | `docker compose down -v`, `docker volume rm`, `docker rm -v`, `colima delete`, `podman system reset`, `kubectl delete namespace` |
| Servers and cloud accounts | `terraform destroy`, `aws s3 rm --recursive`, `gh repo delete` |

Before Claude Code deletes Docker volumes, the question also says whose data it is when Brynfort can see it: "The containers of shop use 2 volumes, with the data of shop-db (postgres:16)."

Everyday commands don't ask: `git push --force-with-lease`, `rm -rf node_modules`, `docker compose down`, or a commit message that only mentions one of these. (`--force-with-lease` is safer than `--force`, but it can still overwrite commits.)

**It looks before it asks.** *New in 0.15.0.* For the git commands in the first row, and for `git branch -D`, Brynfort first looks at the project with git:

- Nothing would be lost: it doesn't ask. `git reset --hard` in a project without changes just runs.
- Something would be lost: it says what. For example: *this command throws away your changes in 2 files (src/cart.js, src/pay.js)*.
- `rm -rf` on a folder inside the project: it asks only if the folder holds changes you haven't committed, or files that git has no copy of and that are more than two hours old. Newer files are probably the agent's own.

This only reads, and nothing leaves your computer. Git never gets to see the project's own settings here, because those can start programs: it works from a small private folder that Brynfort makes and then removes.

If Brynfort can't be sure, it goes by the words of the command, as before, and asks. That happens when the line runs something else first (also `git fetch`), when git takes too long, or when the project is set up in a special way: git filters, submodules that follow along, a partial or sparse copy. For `rm -rf` on a folder inside the project, which didn't ask before, it then doesn't ask.

**It looks inside scripts.** *New in 0.15.0.* These rules now also apply to what a command starts: shell scripts, npm scripts, Makefiles, and the `.sql` files given to `psql`, `mysql` or `sqlite3`. The question names the file and the line, for example: *this command runs reset.sh, which deletes a database table and its data (line 12)*.

It follows the part that runs. `./dev.sh start` doesn't ask because the same file also has a `reset` part, but `./dev.sh reset` does. When it isn't certain which part runs, for example because the script uses `eval`, reads in another file or starts itself again, all of it counts. So it sometimes asks about a part that wouldn't have run. It also asks when a script is too long to check in time.

The question never repeats the line itself, because a line can hold a password.

Inside a script, some things don't ask because they're usually routine: databases and Docker volumes in a script named for tests or CI, a force push to `gh-pages` only, deleting a folder outside the project, and throwing away changes in a temporary folder the script made itself.

It doesn't look for these rules in programs written in Python, JavaScript or other languages, in tools that connect to a database themselves, or in scripts on another computer or in a container. It can't know a command or file name that a script gets from somewhere else, such as `git $OPTIONS`. It reads the first 128 KB of a script, none over 512 KB, and scripts that start each other up to five deep. It doesn't ask when `rm` deletes a single file. Files that git ignores, such as a local database, aren't named when a folder is deleted, except `.env` files. Commit often, and keep a backup.

You can turn it off on the Coding agents page or in Settings.

## What the guard can't do

- **It isn't a sandbox.** An AI agent runs as you, so a program it starts can do what you can. The guard recognises the usual ways an agent gets tricked, and a command can be disguised to get past it. Keep your agent's own permission settings and sandbox on.
- **It sees what the agent's hooks show it:** shell commands, and file reads and edits. It doesn't see other tools, such as MCP servers.
- **It can't protect itself from a program that already runs as you,** or from an administrator. It makes that harder and tries to notice it.

## It learns what each command costs

The first time an agent runs a command, Brynfort goes by its name (a Next.js build needs about 3 GB, a test run about 1 GB). From then on it goes by what that command really used in that project. Brynfort follows everything the command starts and notes the most memory it used. The guard then decides by those numbers:

- `npm test` used 200 MB in this project, so it runs even when memory is tight.
- `npx next build` used 2.1 GB. With 1.8 GB available, it's held back, or Claude asks you first, even though memory looks fine.

The **What commands cost** card on the History page lists every command Brynfort has measured, and whether each fits right now, next to each server's usual size and the hours your servers run. You can also ask Brynfort (⌘K) *"Can I run npm run build now?"*. The numbers stay in `~/.brynfort/data/command-costs.json` on your computer.

![What commands cost: npx next build needs up to 2.1 GB and won't fit now, while npm run dev fits](learned.png?v=2026-12-31)

## Any other tool

For tools without hooks (Aider, Makefiles, git hooks, your own scripts), put `brynfort guard` in front of the command:

```sh
brynfort guard -- npm run build             # runs it, or stops with the reason when it's risky or memory is too low
brynfort guard 'make test && make e2e'      # one argument is run as a shell command line
brynfort guard --check -- ./gradlew build   # only check: exit 0 = fine, 2 = held back
brynfort guard --force -- npm run build     # skip the memory check (never the security rules)

brynfort status                             # memory, running servers and agent sessions
brynfort status --json                      # the same, for scripts and status bars
```

`guard` uses the same rules as the agent hooks and passes on the command's exit code. The security rules (downloaded code that runs, keys, uploads, wipes…) are checked on your machine every time, even when Brynfort isn't running; only the memory check needs Brynfort, and it never blocks when Brynfort is off. In a Makefile: `build: ; brynfort guard -- ./gradlew build`. If you only use npx, write `npx brynfort guard …`.

## Turning protection off

Uninstalling, disconnecting an agent (`brynfort hooks claude --remove`) and `brynfort protection off` are for you, not for an AI agent. They need your own terminal and the password you log in to the computer with. The system checks the password; Brynfort doesn't see it. They refuse anything an AI agent started. Each try is written to `~/.brynfort/protection.jsonl`, and if the guard disappears some other way, Brynfort tells you.

If that doesn't work for you (an account without a password, say), do it by hand. `npx brynfort uninstall --manual` prints these steps:

1. Remove the entries that name `claude/pretool.sh`, `claude/prompt.sh` and `claude/statusline.sh` from `~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.gemini/settings.json` and `~/.cursor/hooks.json`.
2. macOS: `launchctl bootout gui/$(id -u)/local.devmon.server; launchctl bootout gui/$(id -u)/local.devmon.bar`, then delete those two files from `~/Library/LaunchAgents`.
3. Linux: `systemctl --user disable --now devmon.service`, then delete `~/.config/systemd/user/devmon.service`.
