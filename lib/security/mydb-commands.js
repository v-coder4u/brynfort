// What a MySQL, MariaDB or MongoDB command line would do: judged as text, never run. Used by work.js, like db-commands.js.
//   text(sql) → SQL as MySQL reads it · tool(prog, words) → a reason or '' · mongo(js) → { reason, n } or null · scripts(words)
'use strict';
const MYSQL = /^(mysql|mycli|mariadb|mysqlsh)$/;
// "# …" is a comment for MySQL, and /*!40000 … */ is one only for other databases: MySQL runs what is in it. Text in quotes
// stays as it is. Lines are kept, so a line's number is still right
// \\(?:[\s\S]|$): quoted text may end in a lone \. Without that the whole text was read again from every quote before it
const PARTS = /'(?:[^'\\]|\\(?:[\s\S]|$))*(?:'|$)|"(?:[^"\\]|\\(?:[\s\S]|$))*(?:"|$)|`[^`]*(?:`|$)|\/\*M?!\d{0,6}([\s\S]*?)(?:\*\/|$)|\/\*[\s\S]*?(?:\*\/|$)|#[^\n]*/g;
const text = (s) => String(s).replace(PARTS, (x, runs) => (runs != null ? ` ${runs} ` : x[0] === '#' ? '' : x));

// one command that deletes or replaces data: [program, its options, what it does]
const TOOLS = [
  [/^mariadb-admin$/, (w) => w.includes('drop'), 'deletes a whole database'],
  [/^mongorestore$/, (w) => w.includes('--drop') && !w.includes('--dryRun'), 'deletes database collections before it puts the backup in their place'],
  [/^mongoimport$/, (w) => w.includes('--drop'), 'deletes a database collection before it imports the file'],
  [/^(mysqlimport|mariadb-import)$/, (w) => w.includes('--delete'), 'empties a database table before it imports the file'],
];
const tool = (prog, w) => TOOLS.find(([re, hit]) => re.test(prog) && hit(w))?.[2] || '';
const TOOL_NAMES = /^(mongorestore|mongoimport|mariadb-admin|mysqlimport|mariadb-import)$/;

// JavaScript for mongosh. "//" after ":" is an address, not a comment
const NOTES = /'(?:[^'\\\n]|\\(?:[\s\S]|$))*(?:'|$|(?=\n))|"(?:[^"\\\n]|\\(?:[\s\S]|$))*(?:"|$|(?=\n))|\/\*[\s\S]*?(?:\*\/|$)|:\/\/|\/\/[^\n]*/g;
const LOSES = /\bdropDatabase\s*\(|\.drop\s*\(|\.(?:deleteMany\s*\(\s*(?:\{\s*\}\s*)?|remove\s*\(\s*\{\s*\}\s*)(?:\)|,(?!\s*(?:true|1)\b))|\b(?:runCommand|adminCommand)\s*\(\s*\{\s*["']?(?:dropDatabase|drop)["']?\s*:/;
function mongo(js) {
  const s = String(js).replace(NOTES, (x) => (/^\/[/*]/.test(x) ? x.replace(/[^\n]+/g, ' ') : x)), m = LOSES.exec(s);
  return m && { reason: 'empties or deletes a database collection', n: s.slice(0, m.index).split('\n').length };
}
// the files mongosh runs: mongosh shop a.js, mongosh -f a.js
const scripts = (w) => w.slice(1).filter((x, i, all) => (/^(-f|--file)$/.test(all[i - 1] || '') || (/\.(m?js|mongodb)$/.test(x) && !/^(-|--eval)/.test(x) && all[i - 1] !== '--eval'))).concat(w.flatMap((x) => x.match(/^--file=(.+)$/)?.[1] || []));
module.exports = { MYSQL, text, tool, TOOL_NAMES, mongo, scripts };
