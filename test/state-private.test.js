// An older install whose data folder others could open: the server makes it private when it starts (R14).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const H = require('./helpers.js');

let STATE;
const S = H.loadServer('private', null, (dir) => {
  STATE = dir;
  fs.mkdirSync(path.join(dir, 'data'), { mode: 0o755 }); fs.chmodSync(path.join(dir, 'data'), 0o755);
  fs.writeFileSync(path.join(dir, 'data', 'command-costs.json'), '{}', { mode: 0o644 });
  fs.mkdirSync(path.join(dir, 'logs'), { mode: 0o755 }); fs.chmodSync(path.join(dir, 'logs'), 0o755);
});

test('an open data folder from an older install is made private when Brynfort starts', () => {
  assert.strictEqual(S.STATE_DIR, STATE);
  assert.strictEqual(fs.statSync(path.join(STATE, 'data')).mode & 0o777, 0o700);
  assert.strictEqual(fs.statSync(path.join(STATE, 'logs')).mode & 0o777, 0o700);
  assert.strictEqual(fs.readFileSync(path.join(STATE, 'data', 'command-costs.json'), 'utf8'), '{}', 'what was in it stays');
});
