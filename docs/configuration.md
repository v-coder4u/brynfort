[Brynfort](../README.md) / [Guides](README.md)

# Settings

Most people never need this page: everything here can be changed in the dashboard.

Everything is editable in the dashboard under **Settings**: servers (with their environment variables), profiles, thresholds, guarded commands, app groups, caches, the port and the Postgres login. Invalid values are rejected with a message.

Settings live in `~/.brynfort/config.json` (move them with `DEVMON_HOME`). You can edit the file directly and restart Brynfort; see [`config.example.json`](../config.example.json).

## All settings

| Key | Meaning |
|---|---|
| `services[]` | Servers Brynfort can start: `id`, `name`, `cwd` (absolute or `~/…`), `port`, `capMb`, `kind` (`node` / `java` / `other`), `cmd` (`{cap}` is replaced by `capMb`), optional `env` |
| `profiles[]` | Named sets of service ids |
| `guardClaude` | Hold back heavy commands from coding agents when memory is low (default `true`) |
| `guardSecurity` | Check coding agents' commands and file access for risky actions (default `true`). To turn it off, use `brynfort protection off`, which asks for your password. Editing this file also works, but Brynfort reports it |
| `guardWork` | Also ask before a coding agent's command deletes work or data: `git reset --hard`, force pushes, dropped databases, deleted volumes (default `true`; needs `guardSecurity`) |
| `notify` | Desktop notifications (default `true`) |
| `watchDatabases` | Every 5 minutes, look at Postgres and Redis, learn how many connections are usual, and notify about a failed save, connections running out, or far more than usual (default `false`) |
| `backgroundChecks` | Every hour, look again at what starts by itself and at your key files, and notify about anything new (default `true`) |
| `weeklyReport` | One notification on Monday morning summing up the week (default `true`) |
| `historyDays` | Days of "What happened" to keep on the History page: when apps, servers and agents started or ended, sleep, and updates (1 to 30, default `14`). `0` keeps none and deletes what is there. It uses about 3 MB at most |
| `port` | Dashboard and API port (default `7777`). Changing it in Settings restarts Brynfort on the new port and updates the agent hooks; the menu-bar icon follows on its own |
| `checkUpdates` | Daily check for a newer release on GitHub, shown as an Update button (default `true`; nothing installs until you click) |
| `autoCleanup` | When memory is critical, stop leftover Playwright browsers and test workers (default `false`) |
| `autoRestart` | Restart a server that is well over its limit and still growing; never a Java server (default `false`) |
| `postgres` | Optional `user`, `db`, `password`, `port`, `psql` for the Postgres panel. `psql` is found automatically. `user` and `db` take a name, not a connection string. A password is never sent in clear text, and is sent only when Postgres (or Docker, or a pooler) has the port or `psql` is version 16 or newer. `~/.pgpass` works too. `false` hides the panel. The panel reads connection states, waits, database sizes and counters. It doesn't read your SQL or your tables, and it changes nothing. Use a user with the `pg_read_all_stats` role to see connections of other users too |
| `thresholds` | `warnFreePct` 25, `criticalFreePct` 12, `warnMinutes` 20, `criticalMinutes` 5, `alertMinutes` 10 (see [When memory counts as low](memory-and-servers.md#when-memory-counts-as-low)) |
| `guardCommands[]` | Extra commands to hold back, e.g. `{ "pattern": "\\bmake release\\b", "label": "a release build", "gb": 2 }`. `pattern` is a regular expression |
| `appGroups[]` | Your own "By app" groups, checked before the built-in ones: `{ "pattern": "acme-agent\|acme-sync", "name": "Acme tools" }` (regular expression, case-insensitive) |
| `extraCaches[]` | Your own caches to offer for clearing: `{ "path": "~/.cache/acme", "label": "Acme cache" }`. A `~/…` path is one shared folder; a plain path like `.acme-cache` is looked for in every project. Paths that could be a home or system folder are refused |
| `root` | Optional folder to scan for project caches. Without it, Brynfort scans the folders of your dev servers |
| `secretsRoot` | Where the "Keys and passwords in files" scan looks for git projects, and the agent settings check for projects (default: your home folder) |
| `diskRules[]` | Your disk map rules: `{ "path": "~/work/datasets", "as": "cache" }`, where `as` is `cache` (Delete), `files` (Move to Trash) or `keep` (never a button) |
| `roles`, `stacks` | What you build and which Stacks cards show. Set them in the dashboard |
| `scanSkip[]` | Folders and files the quick, Downloads, Applications and full scans leave out (`brynfort security skip add PATH`) |

Environment variables: `PORT` (overrides `port`), `DEVMON_HOME`, `DEVMON_ROOT`, `CLAUDE_SETTINGS` (another Claude settings file, for testing).

