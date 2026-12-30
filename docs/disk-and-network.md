[Brynfort](../README.md) / [Guides](README.md)

# Disk and network

What takes the space, what is safe to clear, and which app uses your connection.

## Which caches to clear

Each cache on the Disk page gets advice with its reason: safe to clear, can be cleared at a small cost, close something first (and what), or better to keep. It goes by the kind of cache, its size, your free disk space and which programs are running. For example, Maven's folder is a "keep", because libraries you built yourself can't be downloaded again. The Clear button shows the list first, checks each cache again just before clearing it, and tells you how much free space you had before and after. When Brynfort can't be sure, it doesn't recommend clearing. This frees disk space, not memory.

![The caches: safe to clear, costs a little, close something first, better to keep](caches.png?v=2026-12-29)

## Map of your disk

The Disk page shows your home folder as coloured blocks, sized by the space each folder takes and coloured by what it is: caches, installed packages, developer tools (Xcode, Android emulators and SDKs, simulators), iPhone backups and virtual machines, games, your own files, the Trash. Click a block to see what it is in plain words; open it to go inside.

- **What can go:** caches and a project's installed packages can be deleted; your own files, backups and virtual machines can only be moved to the Trash. A running server's `node_modules` is never deleted, and keys and passwords (`~/.ssh`, `~/.gnupg`, `~/.aws`, Keychains) never get a button.
- **Any folder or drive:** pick your whole disk, an external drive, or type any folder. Outside your home folder the map only measures (view only), and "Show in Finder" takes you there.
- **Your own rules:** in Settings → Disk map rules, mark a folder (`~/work/datasets`, or a name like `.terraform`) as a cache, as your files, or as never to be touched.
- **Linux too:** Flatpak and Snap caches, XDG folders, Steam and the Linux Trash are recognised.

![The disk map: folders as blocks sized by space, with green marks on what can go](disk-map.png?v=2026-12-29)

## Memory and disk by app

Memory per app (browsers, IDEs, Docker, simulators, MCP servers, test workers, …), processes growing fast, open tabs per browser, Postgres, Redis and Docker, and caches you can clear, each with a plain explanation of what clearing it costs. Project packages lists `node_modules` across your projects: the ones you haven't touched for 90+ days can go in one click (with the command that brings them back), and "Check for duplicates" shows how much the same package versions take in several projects.

## Ports and network

The Servers page also lists every port something of yours listens on, with the server or app behind it and how long it has run (macOS's own, like AirPlay on 5000 and 7000, are marked and never offered a Stop).

The Network page shows download and upload now and for the last 10 minutes, which apps are using the connection, and who is connected to each dev server: one nobody is using may be one you forgot.

**Apps**, on the same page, adds up how much each app downloaded and uploaded today, yesterday and in the last 7 days, updating live; it counts while Brynfort is running, and anything it can't tie to an app is listed as such (per app needs macOS; Linux shows the totals). Addresses are never looked up, so Brynfort itself sends nothing.

![The Network page: download and upload, and data used by each app](network.png?v=2026-12-29)
