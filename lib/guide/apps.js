// Smart settings for Docker and Java on this computer. Pure: takes what Brynfort already read, returns tips (the shape is in
// lib/guide/index.js). Only advice: nothing is run or changed here, and no copy text deletes or stops anything.
// Every "good start" size is Brynfort's own. Defaults come from the page in `from` (read 2026-12-31).
'use strict';
const { fmt, plural, GB, MB } = require('../stacks/common.js');
const DOCS = 'https://docs.docker.com', GRADLE = 'https://docs.gradle.org/current/userguide', JDK = 'https://docs.oracle.com/en/java/javase';
const pick = (gb, a) => a[{ 8: 0, 16: 1, 32: 2, 64: 3 }[gb] ?? 0];
const count = (x) => (Number.isInteger(x) && x >= 0 ? x : null), size = (x) => (Number.isFinite(x) && x > 0 ? x : null);
const short = (s) => { const t = String(s ?? '').trim() || 'one app'; return t.length > 40 ? `${t.slice(0, 39)}…` : t; };
const names = (l) => `${l.slice(0, 3).map(short).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`;
// "2g", "512m", "2147483648" → bytes, as Java reads them
function heapBytes(s) { const m = String(s ?? '').trim().match(/^(\d+)([kmg]?)$/i); return m ? size(m[1] * { '': 1, k: 1024, m: MB, g: GB }[m[2].toLowerCase()]) : null; }

// ---- Docker ----
// where each app keeps the size of its virtual machine
function machine(app, g) {
  if (/orbstack/i.test(app)) return { how: 'OrbStack gives back memory it no longer uses, so this is only an upper limit.', from: 'https://docs.orbstack.dev/settings', copy: `orb config set memory_mib ${g * 1024}` };
  if (/colima/i.test(app)) return { how: 'Colima starts with 2 GB. A new size counts only when Colima starts, so stop it yourself first.', from: 'https://colima.run/docs/configuration/', copy: `colima start --memory ${g}` };
  if (/podman/i.test(app)) return { how: 'Podman keeps this size with its own machine, in MB.', from: 'https://docs.podman.io/en/latest/markdown/podman-machine-set.1.html', copy: `podman machine set --memory ${g * 1024}` };
  if (/rancher/i.test(app)) return { how: 'In Rancher Desktop: Preferences, Virtual Machine, Hardware.', from: 'https://docs.rancherdesktop.io/ui/preferences/virtual-machine/hardware/' };
  return { how: `${/docker desktop/i.test(app) ? 'Docker Desktop' : 'With Docker Desktop it'} takes half of the memory by default: Settings, Resources, Memory limit.`, from: `${DOCS}/desktop/settings-and-maintenance/settings/` };
}
function vmTip(ctx) {
  const app = String(ctx.app || '').trim(), kind = ctx.kind === true && ctx.gb > 8, g = Math.max(pick(ctx.gb, [2, 4, 8, 12]), kind ? 6 : 0), vm = size(ctx.vm), m = machine(app, g), tip = { angle: 'memory', text: `Give Docker about ${g} GB`, sub: `${kind ? 'Your kind cluster runs in it, and its makers ask for at least 6 GB on a Mac.' : 'A good start here; big builds can need more.'} ${m.how}${g < 4 && !/colima|orbstack|podman|rancher/i.test(app) ? ' Its Docker VMM mode needs 4 GB.' : ''} Changing it can stop every container.`, from: m.from };
  if (m.copy) tip.copy = { label: 'Copy command', text: m.copy };
  if (vm) {
    tip.now = `${app ? short(app) : 'The machine'} may use up to ${fmt(vm)}`;
    // a bit more can be a choice; about half of the computer or more is worth a look. OrbStack gives memory back, so there a high limit is no fault
    if (vm <= g * GB * 1.05 || (kind && vm < ctx.total * 0.6)) tip.ok = true; else if (vm >= ctx.total * 0.45 && !/orbstack/i.test(app)) tip.ok = false;
  }
  return tip;
}
function docker(ctx) {
  const run = count(ctx.running), of = (x) => (run > 0 && count(x) != null && x <= run ? x : null), bare = of(ctx.bare), noCheck = of(ctx.noCheck), open = run > 0 && Array.isArray(ctx.open) ? ctx.open : null, lim = pick(ctx.gb, ['512m', '1g', '2g', '3g']);
  // on native Linux there is no virtual machine to size
  const vm = !ctx.linux || size(ctx.vm) || /desktop|colima/i.test(ctx.app || '');
  return [
    ...(vm ? [vmTip(ctx)] : []),
    { angle: 'memory', text: 'Limit each container\'s memory', sub: `Without one, a container may take as much as it can get. ${lim} is a good start for one app or database. In Compose it goes under the service, and counts once the container is made again.`, from: `${DOCS}/reference/compose-file/container-spec/`,
      ...(bare == null ? {} : { now: bare ? `${bare} of ${run} running ${bare === 1 ? 'has' : 'have'} no limit` : `All ${run} running have a limit`.replace('All 1 running have', 'The one running has') }), ...(bare === 0 ? { ok: true } : bare > 1 ? { ok: false } : {}), copy: { label: 'Copy the Compose line', text: `mem_limit: ${lim}` } },
    { angle: 'safety', text: 'Keep ports private', sub: 'A port written as 5432:5432 is open to other devices too. With 127.0.0.1 in front, only this computer can reach it. Change the numbers to your own port.', from: `${DOCS}/engine/network/port-publishing/`,
      ...(open ? { now: open.length ? `Open to other devices: ${names(open)}` : 'None is open to other devices', ok: !open.length } : {}), copy: { label: 'Copy an example', text: 'ports:\n  - "127.0.0.1:5432:5432"' } },
    { angle: 'data', text: 'Keep data in a volume', sub: 'A volume is storage that stays when its container goes. Take care with "docker compose down -v": the -v also deletes the named volumes in that Compose file. Without it they stay.', from: `${DOCS}/reference/cli/docker/compose/down/`, copy: { label: 'Copy command to list volumes', text: 'docker volume ls' } },
    { angle: 'data', text: 'Limit the size of logs', sub: 'Docker\'s usual log type, json-file, has no size limit, so a talkative app can fill the disk. This keeps 3 files of 10 MB for each container. It counts for containers made after the change.', from: `${DOCS}/engine/logging/drivers/json-file/`,
      copy: { label: 'Copy the Compose lines', text: 'logging:\n  driver: json-file\n  options:\n    max-size: "10m"\n    max-file: "3"' } },
    { angle: 'speed', text: 'Leave big folders out of builds', sub: 'A .dockerignore file next to your Dockerfile names what a build doesn\'t need. Less is sent to the builder, and files with passwords stay out of the image.', from: `${DOCS}/build/concepts/context/`, copy: { label: 'Copy a .dockerignore', text: 'node_modules\n.git\n.env' } },
    { angle: 'speed', text: 'Add health checks to databases', sub: 'It is a small test that says when the database is ready. With "condition: service_healthy" under depends_on, Compose starts your app only then. This one is for Postgres.', from: `${DOCS}/compose/how-tos/startup-order/`,
      ...(noCheck == null ? {} : { now: noCheck ? `${noCheck} of ${run} running ${noCheck === 1 ? 'has' : 'have'} no health check` : `${run === 1 ? 'The one running has' : `All ${run} running have`} a health check` }), ...(noCheck === 0 ? { ok: true } : {}), copy: { label: 'Copy the Compose lines', text: 'healthcheck:\n  test: ["CMD-SHELL", "pg_isready -U postgres"]\n  interval: 10s\n  timeout: 10s\n  retries: 5' } },
  ];
}

// ---- Java ----
function heapNow(ctx, want) {
  const l = Array.isArray(ctx.heaps) ? ctx.heaps : []; if (!l.length || !l.every((h) => size(h?.max))) return {}; // one unknown limit makes the sum unknown
  const sum = l.reduce((a, h) => a + h.max, 0), now = l.length === 1 ? `${short(l[0].name)} may use up to ${fmt(sum)}` : `${l.length} apps may use up to ${fmt(sum)} together`;
  return { now, ...(l.every((h) => h.max <= want * 1.05) && sum <= ctx.total / 2 ? { ok: true } : l.length > 1 && sum >= ctx.total * 0.75 ? { ok: false } : {}) };
}
function helperNow(ctx, want) {
  const l = (Array.isArray(ctx.helpers) ? ctx.helpers : []).filter(Boolean).map((h) => ({ name: short(h.name || 'build helper'), max: heapBytes(h.xmx) })), known = l.filter((h) => h.max); if (!known.length) return {};
  const now = `${known.slice(0, 2).map((h) => `${h.name}: up to ${fmt(h.max)}`).join(', ')}${l.length > Math.min(2, known.length) ? `, and ${l.length - Math.min(2, known.length)} more` : ''}`, sum = known.reduce((a, h) => a + h.max, 0);
  return { now, ...(sum >= ctx.total / 2 ? { ok: false } : known.length === l.length && l.every((h) => h.max <= want * 1.05) ? { ok: true } : {}) };
}
function java(ctx) {
  const heap = pick(ctx.gb, ['512m', '1g', '2g', '4g']), build = pick(ctx.gb, ['1g', '2g', '3g', '4g']), cpus = count(ctx.cpus) || 4, workers = Math.min(cpus, Math.max(2, ctx.gb <= 8 ? 2 : ctx.gb <= 16 ? Math.floor(cpus / 2) : cpus - 2)), idle = pick(ctx.gb, [30, 60, 120, 120]);
  const debug = Array.isArray(ctx.debugOpen) ? ctx.debugOpen : null, runs = Array.isArray(ctx.heaps) && ctx.heaps.length > 0;
  return [
    { angle: 'memory', text: `Limit each app's heap to ${fmt(heapBytes(heap))}`, sub: `The heap is where Java keeps its objects. Without a limit each app may use a quarter of the memory, ${fmt(ctx.total / 4)} here, so four can promise all of it. Java needs some more outside the heap. Counts from the app's next start.`, from: `${JDK}/25/gctuning/ergonomics.html`, ...heapNow(ctx, heapBytes(heap)), copy: { label: 'Copy the option', text: `-Xmx${heap}` } },
    { angle: 'memory', text: `Limit Gradle's helper to ${fmt(heapBytes(build))}`, sub: 'It gets 512 MB by default, enough for most builds, and stays after a build. Kotlin\'s helper takes the same limit unless kotlin.daemon.jvmargs is set, so count it twice. Goes in gradle.properties.', from: `${GRADLE}/build_environment.html`, ...helperNow(ctx, heapBytes(build)), copy: { label: 'Copy the setting', text: `org.gradle.jvmargs=-Xmx${build} -XX:MaxMetaspaceSize=512m` } },
    { angle: 'memory', text: `End Gradle's helper after ${idle < 60 ? `${idle} quiet minutes` : idle === 60 ? 'a quiet hour' : `${idle / 60} quiet hours`}`, sub: 'By default it waits 3 hours for the next build and keeps its memory. The first build after that starts a little slower. The number is in milliseconds and goes in gradle.properties.', from: `${GRADLE}/build_environment.html`, copy: { label: 'Copy the setting', text: `org.gradle.daemon.idletimeout=${idle * 60e3}` } },
    { angle: 'memory', text: 'In a container, set the heap as a share', sub: 'There Java counts from the container\'s own memory limit, and its heap gets only 25% of it by default. 60% is a good start: it leaves room for what Java needs outside the heap.', from: `${JDK}/21/docs/specs/man/java.html`, copy: { label: 'Copy the option', text: '-XX:MaxRAMPercentage=60' } },
    { angle: 'speed', text: `Run ${plural(workers, 'Gradle job')} at once`, sub: `By default it takes one for each processor${count(ctx.cpus) ? `, ${cpus} here` : ''}. Fewer keeps your editor and browser quick during a build, but the build itself can take longer. Goes in gradle.properties.`, from: `${GRADLE}/build_environment.html`, copy: { label: 'Copy the setting', text: `org.gradle.workers.max=${workers}` } },
    { angle: 'safety', text: 'Keep the debug port private', sub: 'Someone who reaches a debug port can control the app. With "*:5005" every device in your network can try; with 127.0.0.1 only this computer can. Counts from the app\'s next start.', from: `${JDK}/21/docs/specs/jpda/conninv.html`,
      ...(debug?.length ? { now: `Open to other devices: ${names(debug)}`, ok: false } : debug && runs ? { now: 'None is open to other devices', ok: true } : {}), copy: { label: 'Copy the option', text: '-agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=127.0.0.1:5005' } },
    { angle: 'data', text: 'Save a heap dump when memory runs out', sub: 'With this option Java writes its heap to a .hprof file when memory runs out, so you can see what filled it. The file can hold passwords and customer data: add *.hprof to .gitignore.', from: `${JDK}/21/docs/specs/man/java.html`, copy: { label: 'Copy the option', text: '-XX:+HeapDumpOnOutOfMemoryError' } },
  ];
}
module.exports = { docker, java };
