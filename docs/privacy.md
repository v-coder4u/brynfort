[Brynfort](../README.md) / [Guides](README.md)

# Privacy and access

What leaves your computer, who can open Brynfort, and which macOS permissions it may ask for.

## What it sends

Nothing about you. It only listens on `127.0.0.1`. Its one internet request is a once-a-day check for a newer release on GitHub, which sends nothing about you or your machine. Turn it off in Settings. When you click Update, it downloads that version from npm (or from GitHub, if you run a git clone).

## Can a website reach it?

No. Every action needs an `X-DevMon` header that other sites can't send, and requests addressed to any host other than `localhost` / `127.0.0.1` are refused, which also blocks DNS rebinding.

## Who can open it, and what it asks for

- **Only you can use Brynfort.** It listens on your own computer only, and every request must also prove it comes from your account:
  - **The dashboard:** on a Mac, install opens it for you; `brynfort` (or `npx brynfort`) and the menu bar's "Open Brynfort" sign your browser in. It stays signed in until it hasn't been used for 180 days. Typing `localhost:7777` into a browser that isn't signed in shows a lock screen: run `brynfort` instead, or paste the key from `~/.brynfort/token`.
  - **Agent hooks, CLI and menu bar:** they sign every request, and they ignore an answer that doesn't prove it came from Brynfort. So a program that grabs Brynfort's port while it's off can't fake answers to your agents.
  - **From `curl`:** add `-H "X-DevMon-Token: $(cat ~/.brynfort/token)"`.
  - **If the key leaks:** delete `~/.brynfort/token` and restart Brynfort to get a new one.
  - **After updating from 0.6 or earlier:** run `brynfort install` again, so the menu-bar icon is rebuilt with the key.

- **Its files are yours only.** `~/.brynfort` and the `data`, `logs` and quarantine folders in it can only be opened by your account, and the settings file and key only read by it. Brynfort fixes the permissions of folders older versions left open when it starts.

- **What the History page keeps.** Brynfort notes when an app, dev server or coding agent starts or ends, when memory gets tight, when a port opens, when the computer sleeps or restarts, and when Brynfort was off or updated. Every 10 minutes it adds a summary: memory, processor, swap, free disk space, and the biggest apps.
  - **Kept:** names of apps, servers and projects, port numbers, sizes and times.
  - **Not kept in this history:** the commands that ran, window titles, web addresses, folder paths, what is in your files, or what you ask an agent.
  - **Where:** one file per day in `~/.brynfort/data/observe`, readable only by your account, and never sent anywhere. The names can still say something about your work, so treat a copy of that folder as private.
  - **How long:** 14 days, and about 3 MB at most. Change the days in Settings; `0` keeps none and deletes what is there. **Clear history** on the History page deletes it at once. The last 24 hours of memory and processor, and the crash list, are kept separately.

- "Purge cached memory" runs `sudo -n purge`, which only works if you've allowed that without a password. Brynfort never asks for your password for this.
- The disk map measures your home folder with `du`, several folders at once, when you first open it (usually well under a minute; a whole disk can take several minutes). It keeps the last result, also across restarts, and shows it at once while a fresh one runs. On macOS, folders the system protects (Desktop, Documents, Downloads, iCloud Drive, and every app's own data) each need permission, and for app data macOS asks once per app. Rather than set off those prompts, Brynfort leaves them out until you give its Node **Full Disk Access** once: the map shows the steps (System Settings → Privacy & Security → Full Disk Access, add `/usr/local/bin/node` or wherever your Node is, restart Brynfort), and `brynfort doctor` says whether it's granted. "Move to Trash" moves the item into your Trash, where you can drag it back out (Finder's "Put Back" isn't available for it). "Delete" and "Empty Trash" can't be undone, and both ask first. Installed packages are only offered for deletion inside a project (next to its `package.json`, `Podfile` or Python venv), never inside apps, editors or Node version managers.
- The browser tabs panel (macOS) uses AppleScript. macOS asks for Automation permission the first time, once per browser.
