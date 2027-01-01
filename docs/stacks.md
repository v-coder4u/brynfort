[Brynfort](../README.md) / [Guides](README.md)

# Stacks, commands and caches

What Brynfort knows about each kind of development. Nothing is set up by hand: it finds what you run.

![The Stacks page: what runs now, the most memory first, and the problem to start with](stacks.png?v=2026-12-31)

## Each stack

The Stacks page is one list of what is on your computer, databases included. What runs now comes first, with the most memory on top, and what doesn't run is one line below: click it to see those. The line at the top says what matters most: the problem to start with, what holds the most when memory is tight, or that nothing needs you. When database watching is on in Settings, an open Postgres or Redis row also says if no app was connected for days. Choose which ones show in Settings.

Memory can be counted in two rows: a database in a container is also part of what Docker holds. For Postgres the row shows its cache setting, not a measurement.

- **Docker** (Docker Desktop, OrbStack, Colima, Podman): how much memory the VM holds against what your containers really use, and how to shrink it; containers that ran out of memory, keep starting again, fail their health check or are close to their own limit; build cache and unnamed images to clear with a button. Stopped containers and volumes can hold data, so Brynfort only shows the command. What it can't read is shown as unknown, never as 0. Containers of one Compose project stand together, with who waits for whom. It says when another program has the port a container wants, when a database in a container takes connections from other devices, and when a container can control Docker. It only talks to Docker on this computer: when Docker is set to another one, Brynfort says so and doesn't contact it. It never starts Docker, and it doesn't read a container's environment, where passwords often are.
- **Kubernetes** (kind, minikube, k3d, Docker Desktop, OrbStack, Rancher Desktop, Colima, MicroK8s): pods that run out of memory now or did today, that keep crashing, can't start, or wait because the cluster has too little memory left; pods near or without a limit; and what each pod uses, when the cluster has metrics-server. It only reads, and only from a cluster on this computer. A name isn't enough for that: Brynfort checks the cluster's address and which program answers there first. A forward (`ssh -L`, `kubectl port-forward`), a proxy, a sign-in program or anything unclear means that it asks nothing and says why. It doesn't read a pod's environment. Fixes are `kubectl` commands to copy, and each names its cluster, so it can't hit another one. The memory of pods is part of what Docker or the virtual machine holds, not extra.
- **Python & ML**: Jupyter kernels that hold gigabytes after you closed the tab, test workers, big training scripts with their worker processes, and pip, uv and Hugging Face caches. A kernel gets a Stop button only after 15 minutes without processor work, and Brynfort looks again when you press it. It says when a Jupyter server or a debugger takes connections from other devices, and never shows Jupyter's token. On Apple silicon the graphics chip uses the same memory, and part of that can be missing from the numbers.
- **Local AI models** (Ollama, llama.cpp, LM Studio, MLX): which of these programs run and what they hold. For Ollama also which model is loaded and until when. For that Brynfort asks the Ollama on this computer, only while it runs and the Stacks page is open. It never reads or sends prompts.
- **iOS & Android**: simulators that are on, with the app open in them, and what they use with all their system programs; Android emulators and the memory they are set to; the copies Xcode makes for parallel tests; Xcode, its code helper and its builds; Flutter's helpers. A simulator that runs tests gets no button. Closing an emulator asks that one emulator through adb, after checking its name, and never kills its process. By default an emulator saves its state when it closes; Brynfort can't see whether yours is set that way. Removing simulators whose iOS version is gone also deletes the apps and data in them, and the question before it says so. An iOS version is called unused only when Xcode says when it was last used. It also says when adb takes connections from other devices. Brynfort never starts adb's background server.
- **Go, Rust & C++**: rust-analyzer, gopls and clangd, with the project each works in; builds with the compilers and linkers they start; your own programs under `cargo run`, `go run` or air; a Delve debugger other devices can reach; Rust's `target/` folders and Go's caches.
- **Java**: which Java programs run and what they use, and the Gradle and Kotlin build helpers that stay after a build. A helper gets a Stop button only after 5 minutes without any sign of work, because ending one in the middle of a build breaks that build. It also lists the Java versions on this computer and which one each project asks for, and says when an app is compiled for a newer Java than it runs on, when its debug port takes connections from other devices, when a heap dump lies in a project and git doesn't ignore it, and whether another app of the same size would likely fit in memory.
- **JavaScript & Node** (also Bun and Deno): your dev servers, the TypeScript and ESLint helpers of your editor, test runners and build tools. It says when a test or build process was left running, when a debug port takes connections from other devices, and when a project asks for another Node version than the one it runs on, or runs on one that gets no more updates. A heap limit counts for each Node process, not for a whole server.
- **MySQL, MariaDB and MongoDB**: whether they run, what they hold, their port and who can reach it, which projects are connected, two servers running at once, and their own log with problems first. Brynfort doesn't log in, so it can't say how big a database is or which query is slow.

## Smart settings for your computer

*New in 0.16.0. Since 0.17.0 for every row.*

Every row on the Stacks page holds a short list, **Smart settings for a 16 GB computer** (or 8, 32, 64: yours). It covers memory, speed, safety and your data: how much of the computer to give each one, what to limit, which ports to keep to yourself, what to back up first.

- **It fits your memory.** On 8 GB the numbers are smaller than on 32 GB. The sizes are Brynfort's starting points for a computer you also work on, not measured benchmarks. What a tool does by itself comes from its maker's documentation, and each tip links to that page.
- **It picks one.** When nothing is wrong and a setting is worth a look, the Overview tab names that one as your next step. **See how** opens it, with the reason and what to watch out for.
- **It is short.** What is worth a look comes first. Click a tip for the reason, the line to copy and the maker's page.
- **It compares.** When Brynfort has read a setting anyway, the tip says what is set here now. When it hasn't, it says nothing about it.
- **It only advises.** Brynfort never changes these settings. A button copies the line, and you put it where it belongs.

You can also ask: "How much memory should Docker get?" or "What are smart settings for Postgres?".

## Java apps

For every JVM you run (Spring Boot, Gradle, Maven, IntelliJ…), the Servers page shows the heap in use against its limit, what survives garbage collection, how much of the time the app is paused for GC, and its threads.

It says when an app is running out of heap, when more stays after each clean-up for 45 minutes or longer (a filling cache or a possible leak: Brynfort can't tell which), when the thread count keeps climbing, why the process uses more than its `-Xmx` (metaspace, thread stacks and compiled code live outside the heap), and when `-Xmx` is far bigger than the app ever needs.

It reads the counters most JVMs publish (what `jstat` reads), so it starts no Java tool. The numbers were checked against real files of Java 8 and 26 with every garbage collector they have. When a program doesn't share them, or runs on another kind of JVM such as OpenJ9, Brynfort says that its heap is unknown. For ZGC and Shenandoah it doesn't judge growth, because their counters don't show it reliably. A thread dump, a class histogram or a GC are one click away (they use the `jcmd` of the program's own JDK, never one inside a project), summarised in plain words: threads grouped by name, the classes filling the heap. The app stands still during a histogram or a GC. A coding agent can't press these buttons.

![A Java program: heap in use against its limit, garbage collection, threads and memory outside the heap](java.png?v=2026-12-31)

## Roles

The first time you open the dashboard it asks what you use the computer for: home and everyday (everyday use, a family computer, gaming), work and study, creative work (photo and design, video and music), software (Frontend, Backend, Full stack, Mobile, Systems), data and AI, or IT and security. Pick one or several, or skip it; change it any time under the logo. Your pages come first in the sidebar and the Overview's tiles follow; every other page is under "More pages", and "Show everything" puts it all back.

![The role picker: Home and everyday, Work and study, Creative work, Software developer, Data and AI, IT and security](roles.png?v=2026-12-31)

## Names it recognises

- **Dev servers:** Next.js, Vite, Nuxt, Astro, Remix, SvelteKit, Angular, Spring Boot, Django, FastAPI, Flask, Rails, Laravel, Phoenix, ASP.NET, Flutter, Vapor, Go, Rust, Bun, Deno and others. Anything listening on a port from a folder with a project file (package.json, pom.xml, Cargo.toml, go.mod, …) is found.
- **Commands the guard holds back:** npm/pnpm/yarn/bun builds and dev servers, Maven, Gradle, sbt, Cargo, Go, .NET, Swift, Xcode, Flutter, Bazel, pytest, Jest/Vitest, RSpec, PHPUnit, mix, `tsc`, Docker builds, plus any you add.
- **Agent sessions listed:** Claude Code, Codex, Gemini CLI, Aider, opencode and other terminal agents.
- **Project caches:** Next.js, Vite, Turborepo, Parcel, Angular, Nuxt, SvelteKit, Rust `target`, Gradle, Elixir `_build`, Swift `.build`, Flutter/Dart, Laravel, Rails, mypy, Ruff. A cache is never cleared while its project's server is running.
- **Shared caches:** npm, npx, Playwright browsers, Yarn, pnpm, Bun, Deno, pip, uv, Hugging Face, Go, Gradle, Maven, Cargo, NuGet, Composer, CocoaPods, pub, Xcode DerivedData, Homebrew and browser caches, plus any folders you add.

## Redis and Valkey

The Redis row on the Stacks page shows the Redis or Valkey on port 6379: connections, memory, its memory limit, the last snapshot on disk, and whether that failed. When a failed save makes Redis refuse new data, the card says so.

It uses your own `redis-cli` or `valkey-cli` to ask one question (`INFO`), which holds counters, no keys and no values. It never sends a password. If your Redis wants one, the card says that it can't read the numbers. A port that leads to another computer isn't asked.

Brynfort doesn't force-stop Redis, because what it hasn't saved would be lost.

## Which projects use a database

The Postgres and Redis rows show which of your projects and programs are connected right now. Brynfort takes this from the open connections on your computer, so it needs no database password. Connections through a socket file, between containers, or from another account can't be tied to a program: they are counted and said.

## Database logs

The **Log** tab in the Postgres or Redis row reads the end of that database's own log, newest line first. Problems come first: one that repeats is shown once with how often it happened, and common ones say what they mean. Routine lines, like regular saves, are folded into one. It works for a server on this computer, for one in a Docker container, and for one that stopped, where the log often says why.

Brynfort reads it only when you click, and stores nothing. It leaves out SQL and the values from your tables, and hides what looks like a key or password. An app's own error text can still hold data, so look before you share it.

Where it can, the log also names the cause: from the line itself ("the disk was full"), or as a likely one, from the free disk space and memory Brynfort noted around that time.

## Watching your databases

In **Settings → Databases** you can let Brynfort look at Postgres and Redis every 5 minutes. It then learns how many connections are usual for you, and notifies you once when a save fails, connections run out, or there are far more than usual. It needs about three days before it calls anything unusual. This is off until you switch it on, and it keeps only the number of connections.
