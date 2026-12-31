[Brynfort](../README.md) / [Guides](README.md)

# Memory and dev servers

How Brynfort warns you, what it offers to stop, and how it looks after your dev servers.

![The Overview: how much memory is available, when it runs out, and what to do now](screenshot.png?v=2026-12-31)

## Before memory runs out

A gauge shows how much memory is free and where the current trend leads. Under it, a "Do this now" list names the things that would free the most, each with a button: compact a Claude session that keeps growing, restart a leaking dev server, stop leftover test browsers or idle build daemons, close browser tabs.

You get a desktop notification before things get critical, and on a Mac it carries the fix as a button: "Stop shop-web (1.4 GB)", "Restart api" for a server that's leaking, "Stop 3 leftovers", or "Quiet for 1 hour". The same buttons are in the menu-bar icon's menu for 15 minutes.

Brynfort only offers your own dev servers and leftover test browsers there, never Claude, apps or databases, and checks again before it stops anything.

## When memory counts as low

Brynfort uses the share of memory that is free or can be freed quickly (cached files included), the same measure macOS uses for memory pressure.

| | Free memory | or runs out in | What happens |
|---|---|---|---|
| Fine | over 25% | | Nothing. The trend is shown but never alarms. |
| Tight | under 25% | under 20 min | The gauge turns amber and "Do this now" appears. |
| Critical | under 12% | under 5 min | The gauge turns red. |

You get a notification (at most one every 5 minutes), and coding agents are held back from heavy commands, once free memory is under 12% or runs out in under 10 minutes. A command is also held back when it needs more memory than is available (a 2.5 GB build with 2 GB free) and free memory is under 30%.

A trend only counts once free memory is already getting low, so a short spike while plenty is free doesn't raise an alarm. Every number here can be changed in Settings.

## Dev servers with a memory limit

Servers you start yourself are found automatically, whatever the stack. Save one, and Brynfort starts it with a memory limit (automatic for Node; for Java, write `-Xmx{cap}m` in its command), can restart it if it keeps growing well past the limit (off until you turn it on in Settings, and never for Java, which fills its heap on purpose), and switches between sets of servers with profiles. A server with a password or key in its command isn't saved: put it in an environment variable or a settings file first.

## A leak, or just a warm-up?

A server that grows while it starts and then levels off is normal; one that climbs in a steady line for half an hour isn't. Brynfort watches 30 minutes of each server's memory and says which it is ("leaking 29 MB/min for 30 min; reaches its limit in about 25 min"), so most builds and start-ups don't raise false alarms. It can still be wrong, for example about a Java app that fills its heap slowly. A coding agent's session growing with its conversation is never called a leak.

## What's normal for you

Brynfort keeps 14 days of what each dev server usually uses, when you run it, and which ones you run together (on your Mac, nothing leaves it). From that it flags a server that's unusually big for *it*, suggests memory limits and work profiles (you apply them), and before you start a server or a profile it estimates what it will use: if memory would end up tight, it offers to stop something first, start anyway, or cancel. Claude Code gets the same check before a heavy build.

## Why is it slow?

Press **Why is it slow?** next to "Your memory" on the Overview (or ask it with ⌘K). Brynfort checks a few plain rules against its own readings and tells you:

- **What it measured**, and since when: for example 9% of memory is free, and 9 MB a second is being moved to and from the disk.
- **The cause, in one of three words.** *Likely*: something started or grew just before, and it is big enough to explain it. *Possible*: only part of that fits. Otherwise it says "Nothing I can measure explains it."
- **What it isn't**, such as the processor or disk space, but only when that was measured and is clearly fine.
- **A button** for something you can do. It asks first, and gives back *up to* the amount shown.

Little free memory alone is never called the cause: a Mac can run well with 10% free. It is when memory keeps moving to and from the disk that things slow down. Short bursts of under two minutes, and the first minutes after waking from sleep, are left out.

Brynfort never offers to stop a coding agent's session, a database or Docker here. It can't see heat, the network at the other end, or an app that waits for something else.

**Did it help?** After you use a button that stops or restarts something, Brynfort waits a minute and compares: "That helped: 9% to 27% free", "It didn't help", or "Can't tell: something else changed". Nothing more is stopped by itself.

## Why it got slow

The Overview lists each time memory got tight in the last 24 hours and why: what started or grew just before it ("shop-api started, +1.4 GB; Claude Code grew +1 GB"), and what would avoid it next time. Crashes and the "memory critical" notification name the likely cause too.

## What happened

The History page lists what changed under the chart: apps opened and closed, servers and coding agents started and ended, ports opened, Brynfort updates, and when the computer slept or restarted. Pick **Apps**, **Servers**, **Updates** or **Sleep and restarts** to see one kind. Next to the 24-hour view there is one for all the days it keeps (14, unless you change it in Settings).

- A browser tab or another helper counts for its app. It is never listed as an app that started.
- Anything that ran for less than about 30 seconds is left out, and so are the system's own background programs.
- On Linux only well-known apps are listed, because Linux doesn't mark which programs are apps.
- When nothing was measured for a while, Brynfort says why only if it knows: the computer slept, it was restarted, or Brynfort wasn't running. Otherwise it says that the reason isn't known.
- It can say that something ended, not why. For crashes, see the next part.

**Clear history** deletes these notes. What is kept, and what never is: [Privacy and access](privacy.md).

## Why something crashed

When a dev server or Claude session disappears, Brynfort checks whether the system killed it for memory and saves what was running just before. For a Claude session it gives you the `claude --resume` command to get it back.

## What Brynfort did for you

A card on the Overview and History pages counts the disk space cleared, the memory given back, runaway servers restarted, and commands the guard caught. Nothing is estimated: a restart, or a program that is still running, adds nothing. The record stays on your computer.

## Your week

“This week” on the History page compares the last 7 days with the 7 before: how long memory was tight and at what time of day, the worst day, crashes, and how many commands your agents ran and what the guard held back. On Monday morning one notification gives you the short version (turn it off in Settings). Ask Brynfort "How was my week?" for the same report.

![This week: less time with memory tight than the week before, the hours it was tight, and what was held back](week.png?v=2026-12-31)

## Ask a question

Press ⌘K and pick a question, or type to find one: "Why is my Mac slow?", "What can I close?", "Is it safe to clear Gradle?", "What is on port 3000?", "What is swap?", "Restart shop-web". The list is filled in with your own servers, ports and caches, so every question on it works. Brynfort answers from what it measures, in a sentence or two, with a button for the fix. The answers come from rules on your Mac, not from an AI service: nothing is sent anywhere, and nothing runs until you press the button.

![Ask Brynfort answering What can I close: five things, biggest win first, with buttons](ask.png?v=2026-12-31)

## Pages, themes and keys

The dashboard is a few pages in a sidebar: an Overview that fits on one screen (the memory gauge, what to do now, the vitals, and a tile per page saying what needs you there), then Servers & ports, Network, Stacks, Coding agents, Apps & processes, Disk & caches, Security and History, each with a count when something needs a look. A plain white look, or dark mode from the button at the top (or `T`), cards you can reorder and hide on each page ("Arrange" in the sidebar), keyboard shortcuts (1–9 switch pages, `?` lists the rest), and a menu-bar icon on macOS that shows memory in colour.

## Which process is which

A saved server is recognised by its port **and** its folder. If another project uses the port, the server shows as not running, with the name of what holds the port, and Stop leaves that alone. When Brynfort can't tell (a container, for example), it says so and stops nothing.

Before every Stop, Brynfort reads the process list again and checks that the number still belongs to the process you picked. A very small gap remains between that check and the stop itself: neither macOS nor Linux offers Brynfort a way to do both in one step.
