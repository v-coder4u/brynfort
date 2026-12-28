// Roles (lib/roles.js): what a developer picks decides which pages lead, the Overview's tiles and the stacks shown.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../lib/roles.js');
const { loadServer } = require('./helpers.js');

const ORDER = ['overview', 'servers', 'network', 'stacks', 'agents', 'processes', 'disk', 'security', 'history'];

test('no role: everything, in the usual order', () => {
  for (const none of [[], null, undefined, 'backend']) {
    const v = R.view(none, ORDER);
    assert.strictEqual(v.all, true); assert.deepStrictEqual(v.main, ORDER); assert.deepStrictEqual(v.more, []);
    assert.deepStrictEqual(v.tiles, ['servers', 'agents', 'disk', 'processes', 'security', 'history']);
  }
});

test('one role: its pages first in the usual order, the rest under More', () => {
  const v = R.view(['mobile'], ORDER);
  assert.deepStrictEqual(v.main, ['overview', 'servers', 'stacks', 'agents', 'processes', 'disk']);
  assert.deepStrictEqual(v.more, ['network', 'security', 'history']);
  assert.deepStrictEqual(v.tiles, ['stacks', 'processes', 'disk', 'agents', 'servers', 'history']);
  assert.deepStrictEqual(v.stacks, ['mobile', 'java']);
  assert.deepStrictEqual(v.names, ['Mobile']);
});

test('several roles add up; tiles take turns, six at most', () => {
  const v = R.view(['backend', 'devops'], ORDER);
  assert.ok(['servers', 'network', 'stacks', 'security', 'history'].every((p) => v.main.includes(p)));
  assert.strictEqual(v.tiles.length, 6);
  assert.deepStrictEqual(v.tiles.slice(0, 4), ['servers', 'stacks', 'agents', 'network']);
  assert.deepStrictEqual(v.stacks, ['java', 'node', 'python', 'docker', 'kube']);
  assert.deepStrictEqual(R.clean(['devops', 'evil', 'devops', 'data']), ['devops', 'data']);
  assert.strictEqual(R.clean('devops'), null);
});

test('every role names real pages and stacks, and fills its tiles; roles for everyone lead with no developer page', () => {
  const STACKS = require('../lib/stacks/index.js').IDS;
  for (const r of R.ROLES) {
    assert.ok(r.pages.every((p) => ORDER.includes(p)), r.id);
    assert.ok(r.tiles.every((p) => ORDER.includes(p)), r.id);
    assert.ok(r.stacks.every((s) => STACKS.includes(s)), r.id);
    const forAll = ['home', 'work', 'creative'].includes(r.group);
    assert.strictEqual(R.view([r.id], ORDER).tiles.length, forAll ? 5 : 6, r.id);
    if (forAll) assert.ok(![...r.pages, ...r.tiles, ...r.stacks].some((p) => ['servers', 'stacks', 'agents'].includes(p)), r.id);
  }
});

test('every role is in a group that is offered, and every group has a role', () => {
  const groups = R.GROUPS.map((g) => g.id);
  assert.ok(R.ROLES.every((r) => groups.includes(r.group)));
  assert.ok(groups.every((g) => R.ROLES.some((r) => r.group === g)));
  assert.strictEqual(new Set(R.IDS).size, R.IDS.length);
  // ids saved by earlier versions still work
  assert.deepStrictEqual(R.clean(['frontend', 'backend', 'mobile', 'devops', 'data', 'systems', 'agents']).length, 7);
});

test('a role shows its stacks unless hidden by hand', () => {
  assert.deepStrictEqual(R.stackPrefs(['devops'], { kube: 'hide', python: 'show' }), { docker: 'show', kube: 'hide', python: 'show' });
  assert.deepStrictEqual(R.stackPrefs(null, {}), {});
});

test('server: roles are saved cleaned, sent with the stats, and the page loads /roles.js', () => {
  const S = loadServer('roles');
  assert.strictEqual(S.getConfig().roles, undefined);
  assert.ok(S.saveSettings({ roles: ['data', 'nope', 'data'] }).ok);
  assert.deepStrictEqual(S.getConfig().roles, ['data']);
  assert.strictEqual(S.saveSettings({ roles: 'data' }).ok, false);
  assert.ok(S.saveSettings({ roles: [] }).ok);
  assert.deepStrictEqual(S.settingsView().roles, []);
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /<script src="\/roles.js"><\/script>/);
});
