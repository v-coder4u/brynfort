[Brynfort](../README.md) / [Guides](README.md)

# Security

What Brynfort looks for on your computer, what it can do about it, and what it can't see. Nothing is deleted unless you choose it, and nothing is uploaded.

![The Security page: serious findings first, each with a plain reason and a button](security.png?v=2027-01-01)

## What starts by itself

Click **Scan** on the Security page to list everything set to run on its own, and see what looks wrong: code downloaded and run on the spot, remote-control shells, hidden or temporary folders, unsigned programs, fake `com.apple` names.

It looks at:
- **macOS:** launch agents and daemons, and background items loaded from anywhere else, such as an app's login helpers.
- **Linux:** systemd services, timers and autostart entries.
- **Timers:** your crontab, `/etc/crontab`, `/etc/cron.d` and the `cron.daily`-style scripts.
- **Shell files:** your own (`~/.zshrc`, fish config) and system-wide ones (`/etc/profile.d`, `/etc/zshrc`).

What you can do:
- **Disable** stops an item and moves it to a quarantine folder. A shell or crontab line is commented out instead. For system-wide items and apps' own helpers you get the command, or the right Settings page.
- **Restore** puts it back.
- **Trust** stops it being flagged until it changes, or until the program or script it starts is replaced. An update by the same developer (macOS) keeps the trust; other updates ask you again. Brynfort can't follow everything: a script that starts another script, or a program found only through the PATH, isn't watched further. It says so when you trust such an item.
- An item that was removed and comes back is reported again.

**Every hour** Brynfort looks again at what starts by itself and at your key files (`~/.ssh`, `~/.aws/credentials`, `.netrc`, `.git-credentials`, `.pgpass`, npm and Docker logins). It sends one notification when something new turns up: a startup item that looks wrong, or a key file other accounts can suddenly read. The first check only takes note of what's already there. Turn it off in Settings → General.

## Programs running now

The same Scan checks every running program. It points out one that:
- runs from a temporary folder or Downloads, or is kept in a hidden folder
- is named like part of macOS but lives elsewhere
- is unsigned (outside your home folder, where your own builds live)
- had its file deleted after it started

It counts as more serious if it also accepts network connections. You can show it in Finder, quit it (your own programs only; for others you get the `sudo kill` command), or trust it until it's updated.

## Your system's own protection

Scan also shows whether the firewall, FileVault, Gatekeeper, System Integrity Protection and automatic security updates are on. On Linux: disk encryption, ufw or firewalld, and unattended upgrades. It lists sharing services such as Remote Login too. "Open Settings" takes you to the right page. Brynfort never changes these itself.

## Scan files

"Scan files" on the Security page (or `brynfort security scan`) checks Downloads, your Applications, the places malware usually lands (quick scan), a folder or file you pick, or most of your home folder and apps (full scan). Those automatic scans skip photos, documents, web pages and data files by name, and dependency folders, caches and cloud folders; the page says what was left out. The rest are judged by their contents. To check everything in a folder, scan that folder. It looks for:
- files on a list of known bad SHA-256 hashes;
- what Brynfort's bundled rules describe: fake "enter your password" dialogs, downloaded code run on the spot, hidden (base64) commands, remote-control shells, keychain dumps, collectors of browser passwords and crypto wallets, files sent off to Telegram or Discord bots, hidden miners, and switching off Gatekeeper;
- names that hide what a file is (`invoice.pdf.command`, right-to-left characters);
- archives, opened in memory: zip, tar, gzip and installer packages (`.pkg`, including their install scripts). Decompression bombs, and members that climb out of their folder or link to your keys, are findings too.

On macOS it also checks code signatures:
- an app or program from the internet that nobody signed;
- an app changed after it was signed;
- an app named like Chrome, Microsoft's apps, 1Password, VLC or Sublime Text that isn't signed by their real developer.

### What to do with a finding

- **Quarantine** moves the file into a private folder where it can't run. **Restore** checks it is unchanged since it was quarantined, then puts it back.
- **Move to Trash** is offered for apps in your home folder. For one in `/Applications`, use Finder.
- **Not a problem** stops that rule flagging that exact file again. For an archive, that means the whole archive, as long as it stays the same.
- **Trust this developer** (macOS) stops findings in apps signed by that developer, while the signature is intact. A copy changed after signing is still flagged, and so is an app named like another company's.
- **Skip a folder** (under "Skipped and trusted", or `brynfort security skip add PATH`) keeps a folder or file out of quick, Downloads, Applications and full scans. Scanning it on purpose still checks it.

### The incident log

Every finding goes into an incident log whose entries are chained together by hashes, so a simple edit or deletion shows up (a program running as you could still rewrite the whole log). Agent-guard catches go there too. Nothing is ever run, uploaded or deleted. The rules are bundled with Brynfort and nothing is downloaded. Files unchanged since the last scan aren't read again, so a repeat scan is much faster. The first scan after an update, or after you mark something "Not a problem", reads everything again.

### What the file scan can't do

- It doesn't watch new files as they arrive.
- It can't catch malware that no rule describes. There are 15 rules today, and they look for behaviour, not for named malware.
- It can't open disk images (`.dmg`, `.iso`), 7z, RAR, xz or bzip2 archives, and it searches only the first 8 MB of a very big file. The scan names the files it checked only in part.
- Quarantine only takes files from your home folder and your own temporary folder.
- Its list of known-bad files holds one entry: the harmless EICAR test file.

So it is an extra look, not an antivirus. macOS's own XProtect keeps running alongside it.

## Keys and passwords in files

Click **Scan** on this card. It looks through your own git projects (ones you've committed to) for:
- API keys and tokens in files git tracks: AWS, GitHub, Slack, Stripe, Google, OpenAI, Anthropic and private keys
- `.env` files that git would commit, or already tracks
- key files other users can read, such as those in `~/.ssh`
- keys pasted into your shell history

"Make private" sets the permissions to 600. "Add to .gitignore" adds the line. A key that's already committed gets a link to replace it with its provider. Keys are only ever shown masked.

## What projects start with your coding agent

*New in 0.11.* A project can bring settings that make your agent run commands, also one you only cloned. Brynfort reads these files and lists the commands they start and the addresses they send the agent to:
- `.claude/settings.json`, `.claude/settings.local.json` and `.mcp.json`
- `.codex/hooks.json` and `.codex/config.toml`
- `.gemini/settings.json`
- `.cursor/hooks.json` and `.cursor/mcp.json` (Cursor, now called Grok Build), and for its terminal version `.grok/config.toml` and `.grok/hooks/`. New in 0.15.0
- `.vscode/tasks.json`, for tasks that start when the folder opens

Hooks are normal, so it asks for a look only when a command matches a risky pattern, or when something changed since you marked the file as OK. That includes a script in the project that a command names. It runs when you click Scan, only reads, and sends no notifications.

It doesn't look at your own settings in your home folder, plugins, or earlier versions in git. A clean list doesn't prove that a project is safe.

## After a bad link

"I clicked a bad link" on the Security page checks what a malicious link usually leaves on a Mac:
- browser extensions installed by a policy, in developer mode or by a program
- sites allowed to send notifications (the fake "your Mac is infected" pop-ups)
- recent downloads that are scripts, or unsigned apps and installers
- commands you were talked into pasting, such as download-and-run or fake password prompts
- a proxy, hand-set DNS or `/etc/hosts` faking a login site
- configuration profiles

Then it lists the steps in order, starting with the one that matters most: change your passwords from another device. It reads only, and checks signatures offline. Nothing on a Mac can show a password typed into a fake page.
