// Which Java program is this? From its main class or jar, as a whole word: a folder called gradle-daemon-ui says nothing. Pure.
'use strict';
const { plain } = require('../identity.js');
// helper: works for builds, ends by itself. data: keeps data, so never ended by force. ide: a program you work in
const KINDS = [
  [/^org\.gradle\.launcher\.daemon\.bootstrap\.GradleDaemon$/, 'gradle', 'Gradle build helper', { helper: true }],
  [/^org\.jetbrains\.kotlin\.daemon\.KotlinCompileDaemon$/, 'kotlin', 'Kotlin build helper', { helper: true }],
  [/^worker\.org\.gradle\.process\.internal\.worker\.GradleWorkerMain$/, 'gradle-worker', 'Gradle worker', { build: true }],
  [/^org\.gradle\.(wrapper\.GradleWrapperMain|launcher\.GradleMain)$|(^|\/)gradle-(wrapper|(gradle-cli-main|launcher)-\d[\w.+-]*)\.jar$/, 'gradle-run', 'Gradle', { build: true }],
  [/^org\.mvndaemon\.mvnd\./, 'mvnd', 'Maven build helper', { build: true }],
  [/^org\.codehaus\.plexus\.classworlds\.launcher\.Launcher$/, 'maven', 'Maven', { build: true, needs: /(^|\s)-Dmaven\.home=/ }],
  [/(^|\/)surefirebooter[\w-]*\.jar$|^org\.apache\.maven\.surefire\.booter\.ForkedBooter$/, 'maven-tests', 'Maven tests', { build: true }],
  [/^com\.intellij\.idea\.Main$/, 'ide', 'JetBrains IDE', { ide: true }],
  [/(^|\/)org\.eclipse\.equinox\.launcher_[\w.-]*\.jar$/, 'java-ls', 'Java language server', { ide: true, needs: /org\.eclipse\.jdt\.ls/ }],
  [/^kafka\.Kafka$/, 'kafka', 'Kafka', { data: true }],
  [/^(org\.elasticsearch\.server\/)?org\.elasticsearch\.bootstrap\.Elasticsearch$/, 'elasticsearch', 'Elasticsearch', { data: true }],
  [/(^|\/)jenkins\.war$/, 'jenkins', 'Jenkins', { data: true }],
  [/^org\.apache\.catalina\.startup\.Bootstrap$/, 'tomcat', 'Tomcat', {}],
  [/^org\.springframework\.boot\.loader\.(launch\.)?(Jar|War|Properties)Launcher$/, 'spring', 'Spring Boot app', {}],
];
const APPS = [[/\/IntelliJ IDEA[^/]*\.app\/Contents\/MacOS\/idea(\s|$)/, 'IntelliJ IDEA'], [/\/Android Studio[^/]*\.app\/Contents\/MacOS\/studio(\s|$)/, 'Android Studio'], [/\/(PyCharm|WebStorm|GoLand|CLion|Rider|PhpStorm|RubyMine|DataGrip|RustRover)[^/]*\.app\/Contents\/MacOS\/\w+(\s|$)/, null]];
const make = ([, kind, name, o]) => ({ kind, name, helper: !!o.helper, build: !!(o.build || o.helper), data: !!o.data, ide: !!o.ide });
const NONE = { kind: '', name: '', helper: false, build: false, data: false, ide: false };

// word: the main class or jar; line: its options, looked at for the few that share a class with other tools
function kindOf(word, line = '') { const k = KINDS.find(([re, , , o]) => re.test(word || '') && (!o.needs || o.needs.test(line))); return k ? make(k) : NONE; }
// from a line of ps. An option's own value (-cp a.jar) isn't the program
function kindOfLine(command) {
  const c = String(command || ''), app = APPS.find(([re]) => re.test(c)); if (app) return { ...NONE, kind: 'ide', name: app[1] || c.match(app[0])[1], ide: true };
  if (!isJavaLine(c)) return NONE;
  const w = c.split(/\s+/); for (let i = 1; i < w.length; i++) { if (/^(-cp|-classpath|--class-path|-p|--module-path|--add-modules|--add-opens|--add-exports|--add-reads)$/.test(w[i])) { i++; continue; } if (/^-(jar|m|-module)$/.test(w[i])) return kindOf(w[i + 1], c); const k = !w[i].startsWith('-') && kindOf(w[i], c); if (k && k.kind) return k; }
  return NONE;
}
// is the program itself java? Not one that only has a JDK's folder or file in its words
function isJavaLine(command) { const c = String(command || ''), exe = c.split(/\s-/)[0].trim(); return /^(\S*\/)?java(\s|$)/.test(c) || (/^\/.*\/bin\/java$/.test(exe) && !/ \//.test(exe)); }

// a readable name: the main class or jar, without its package or folder
function appName(command) {
  const text = String(command || '').trim(); if (!text) return 'Java';
  const jar = text.match(/^(.*?\.(?:jar|war))(\s|$)/i); if (jar) return plain(jar[1].split('/').pop()) || 'Java';
  const words = text.split(/\s+/), first = words[0];
  if (/launcher\.Main$/.test(first) && words[1]) return plain(words[1].split('/').pop()); // java File.java
  if (/\.java$/i.test(first)) return plain(first.split('/').pop());
  const cls = first.split('/').pop().split('.').pop(); return plain(/^(JarLauncher|WarLauncher|PropertiesLauncher|Launcher|Main)$/.test(cls) ? first.split('.').slice(-2).join('.') : cls) || 'Java';
}
module.exports = { kindOf, kindOfLine, isJavaLine, appName };
