// Which Java versions are on this computer, which one does a project ask for, and for which was it compiled? Reads a few
// small files by name; starts nothing and asks nobody. What isn't written out plainly is unknown.
'use strict';
const fs = require('fs');
const path = require('path');
const { plain } = require('../identity.js');
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => path.join(d, e.name)); } catch { return []; } };
const small = (f, max = 256 << 10) => { try { const s = fs.lstatSync(f); return s.isFile() && s.size <= max ? fs.readFileSync(f, 'utf8') : null; } catch { return null; } };

// "1.8.0_292" and "8u292" are 8; "21.0.9+10-LTS" is 21
function major(v) { const m = String(v || '').match(/^(?:1\.)?(\d{1,2})(?![\d])/); const n = m ? +m[1] : 0; return n >= 6 && n <= 60 ? n : null; }
function release(text) {
  const g = (k) => (String(text || '').match(new RegExp(`^${k}="?([^"\\r\\n]*)`, 'm')) || [])[1] || '', version = plain(g('JAVA_VERSION'), 30), m = major(version); if (!m) return null;
  return { version, major: m, vendor: plain(g('IMPLEMENTOR'), 40), date: /^\d{4}-\d\d-\d\d$/.test(g('JAVA_VERSION_DATE')) ? g('JAVA_VERSION_DATE') : '', arch: plain(g('OS_ARCH'), 12) };
}
// [where it comes from, its folder]
function places(home, linux) {
  const at = (from, d, sub = '') => dirs(d).map((x) => [from, path.join(x, sub)]), H = (...x) => path.join(home, ...x), deep = (from, d) => dirs(d).flatMap((x) => [[from, x], [from, path.join(x, 'Contents/Home')], ...dirs(x).flatMap((y) => [[from, y], [from, path.join(y, 'Contents/Home')]])]);
  return [...(linux ? ['/usr/lib/jvm', '/usr/lib64/jvm', '/usr/java', '/usr/local/java', '/opt/java'].flatMap((d) => at('system', d)) : [...at('system', '/Library/Java/JavaVirtualMachines', 'Contents/Home'), ...at('IntelliJ or you', H('Library/Java/JavaVirtualMachines'), 'Contents/Home')]),
    ...['/opt/homebrew/opt', '/usr/local/opt', '/home/linuxbrew/.linuxbrew/opt'].flatMap((d) => dirs(d).filter((x) => /\/openjdk(@\d+)?$/.test(x)).map((x) => ['Homebrew', path.join(x, linux ? 'libexec' : 'libexec/openjdk.jdk/Contents/Home')])),
    ...at('SDKMAN', H('.sdkman/candidates/java')), ...at('asdf', H('.asdf/installs/java')), ...at('mise', H('.local/share/mise/installs/java')), ...at('IntelliJ', H('.jdks')), ...deep('Gradle', H('.gradle/jdks'))];
}
// each real folder once: three names of Homebrew can lead to one Java
function installed(list) {
  const seen = new Map();
  for (const [from, dir] of list) { let real; try { real = fs.realpathSync(dir); } catch { continue; } if (seen.has(real)) continue; const r = release(small(path.join(real, 'release'))); if (r) seen.set(real, { ...r, from, dir: real, jdk: fs.existsSync(path.join(real, 'bin/javac')) }); }
  return [...seen.values()].sort((a, b) => b.major - a.major || b.version.localeCompare(a.version, 'en', { numeric: true }));
}

// what a project asks for, from the first file that says it. → { major, file } or null
const ASKS = [['.java-version', /^\s*(?:[a-z-]+[-@])?(\d[\w.+-]*)/i], ['.sdkmanrc', /^\s*java\s*=\s*(\d[\w.+-]*)/m], ['.tool-versions', /^\s*java\s+(?:[a-z-]+[-@])?(\d[\w.+-]*)/im], ['mise.toml', /^\s*java\s*=\s*"(?:[a-z-]+[-@])?(\d[\w.+-]*)"/im],
  ...['build.gradle.kts', 'build.gradle'].map((f) => [f, /JavaLanguageVersion\.of\(\s*["']?(\d+)["']?\s*\)|jvmToolchain\(\s*(\d+)\s*\)/]), ['pom.xml', /<(?:maven\.compiler\.release|java\.version|release)>\s*(\d[\d.]*)\s*</]];
function wanted(dir) { for (const [file, re] of ASKS) { const m = (small(path.join(dir, file)) || '').match(re), v = m && major(m[1] || m[2]); if (v) return { major: v, file }; } return null; }
const isJavaProject = (dir) => ['pom.xml', 'build.gradle', 'build.gradle.kts', 'mvnw', 'gradlew'].some((f) => fs.existsSync(path.join(dir, f)));

// the version one of its own classes was compiled for: the first 8 bytes of a file. Nothing is loaded
function classVersion(buf) { return buf.length >= 8 && buf.readUInt32BE(0) === 0xcafebabe && buf.readUInt16BE(6) >= 50 && buf.readUInt16BE(6) < 110 ? buf.readUInt16BE(6) - 44 : null; }
function compiled(dir) {
  for (const root of ['target/classes', 'build/classes/java/main', 'build/classes/kotlin/main'].map((d) => path.join(dir, d))) {
    const todo = [root]; let left = 300;
    while (todo.length && left > 0) {
      let l; try { l = fs.readdirSync(todo.shift(), { withFileTypes: true }).map((e) => [e, e.parentPath || e.path]); } catch { continue; }
      for (const [e, at] of l) { if (left-- <= 0) break; const f = path.join(at, e.name); if (e.isDirectory() && e.name !== 'META-INF') todo.push(f); else if (e.isFile() && e.name.endsWith('.class') && e.name !== 'module-info.class') { let fd; try { fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); const b = Buffer.alloc(8); fs.readSync(fd, b, 0, 8, 0); const v = classVersion(b); if (v) return v; } catch {} finally { if (fd != null) fs.closeSync(fd); } } }
    }
  }
  return null;
}
// heap dumps right in the project's folder: names and sizes only, never opened
function dumps(dir) { try { return fs.readdirSync(dir).filter((n) => /\.hprof$/.test(n)).slice(0, 20).map((n) => ({ name: n, st: fs.lstatSync(path.join(dir, n)) })).filter((x) => x.st.isFile()).map((x) => ({ name: x.name, size: x.st.size })); } catch { return []; } }

// projects: [{ name, wants: { major, file }, compiled, runs: major or null, dumps: [{ name, size, open }] }] → items for the Java card
function judge(jdks, projects, fmt) {
  const items = [], have = [...new Set(jdks.map((j) => j.major))].sort((a, b) => a - b), and = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
  for (const p of projects) {
    if (p.runs && p.compiled && p.compiled > p.runs) items.push({ lv: 'warn', text: `${p.name} is compiled for Java ${p.compiled}, but runs on Java ${p.runs}.`, sub: `Java ${p.runs} can't load such classes (UnsupportedClassVersionError). Start it with Java ${p.compiled} or newer, or compile it for ${p.runs}.` });
    else if (p.wants && jdks.length && !have.includes(p.wants.major)) items.push({ lv: '', text: `${p.name} asks for Java ${p.wants.major}, which wasn't found here.`, sub: `Its ${p.wants.file} says so. Found: Java ${and(have)}. A build tool may download it by itself.` });
    for (const d of p.dumps || []) if (d.open) items.push({ lv: 'warn', text: `A heap dump of ${fmt(d.size)} lies in ${p.name}, and git doesn't ignore it.`, sub: `${plain(d.name, 80)} holds everything that was in the app's memory, passwords too. Don't commit it: add *.hprof to .gitignore, and delete the file when you are done with it.` });
  }
  if (jdks.length) items.push({ lv: '', text: `Java here: ${and(have)}.`, sub: [...jdks.slice(0, 8).map((j) => `${j.version}${j.vendor ? ` ${j.vendor}` : ''} (${j.from}${process.arch === 'arm64' && /x86|amd64/.test(j.arch) ? ', made for Intel, so slower here' : ''})`), ...(jdks.length > 8 ? [`${jdks.length - 8} more`] : [])].join(' · ') + (projects.some((p) => p.wants) ? `. ${projects.filter((p) => p.wants).slice(0, 5).map((p) => `${p.name} asks for ${p.wants.major}`).join(', ')}.` : '') });
  return items;
}
module.exports = { major, release, places, installed, wanted, isJavaProject, classVersion, compiled, dumps, judge };
