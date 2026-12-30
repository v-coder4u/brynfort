'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { toHtml } = require('../tools/site-docs.js');

test('text in a guide is never read as HTML', () => {
  const { html } = toHtml('Run `guard -- <cmd>` & <script>x</script> **now**.\n\n| A | B |\n|---|---|\n| `x\\|y` | <b> |\n');
  assert.ok(html.includes('<code>guard -- &lt;cmd&gt;</code> &amp; &lt;script&gt;') && html.includes('<b>now</b>'));
  assert.ok(html.includes('<code>x|y</code>') && html.includes('<td>&lt;b&gt;</td>'));
});
