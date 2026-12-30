// RELEASE BLOCK. This branch must not ship until both tests pass; they describe faults F10 and F11 of the review of
// 30 December 2026. Everything here is a made-up project or plain text; the planted "program" only leaves a mark.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { tempDir } = require('./helpers.js');
const { judgeTool } = require('../lib/security/hook.js');
const home = fs.realpathSync(tempDir('block-home')), dir = path.join(home, 'code', 'shop'); fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
test('F10: git is never started on a project\'s own settings, however they are timed', () => {
  // The settings are read by one git call and used by the next, so they can change in between. Safe only when git is
  // given settings that are Brynfort's own: GIT_DIR at a private folder. Until then this fails on purpose.
  const src = fs.readFileSync(path.join(__dirname, '../lib/security/at-risk.js'), 'utf8');
  assert.match(src, /GIT_DIR/, 'git still reads the project\'s own .git/config');
});
test('F11: parts of a script that do run are not skipped', () => {
  const said = (text, command) => { fs.writeFileSync(path.join(dir, 'x.sh'), text); return judgeTool({ tool_name: 'Bash', cwd: dir, tool_input: { command } }, 'claude', { home, port: 7788, stateDir: path.join(home, '.b'), work: true }); };
  const line = 'git push --force origin main';
  for (const [t, c] of [[`#!/bin/sh\nf() {\n  if [ "$1" = go ]; then\n    ${line}\n  fi\n}\nf go\n`, 'sh x.sh now'], [`#!/bin/sh\ncmd_ship() {\n  ${line}\n}\ncmd_$1\n`, 'sh x.sh ship'], [`#!/bin/sh\nset -- ship\nif [ "$1" = ship ]; then\n  ${line}\nfi\n`, 'sh x.sh other']]) assert.ok(said(t, c), t);
});
