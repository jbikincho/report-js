'use strict';

// Run with: npm test   (uses the built-in node:test runner, Node 18+)
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { parseXml } = require('../src/xml');
const { generateReport } = require('../src');

const EXAMPLE = path.join(__dirname, '..', 'example');

test('xml parser handles CDATA, entities and self-closing tags', () => {
  const doc = parseXml('<?xml version="1.0"?><a x="1 &lt; 2"><b/><c><![CDATA[<raw> & text]]></c></a>');
  const a = doc.children[0];
  assert.strictEqual(a.attrs.x, '1 < 2');
  assert.strictEqual(a.children.length, 2);
  assert.strictEqual(a.children[1].text, '<raw> & text');
});

test('aggregates passed, failed and skipped tests', () => {
  const { model } = generateReport({ inputs: [path.join(EXAMPLE, 'surefire-reports')], screenshotDirs: [path.join(EXAMPLE, 'screenshots')] });
  assert.deepStrictEqual(
    { total: model.totals.total, passed: model.totals.passed, failed: model.totals.failed, skipped: model.totals.skipped },
    { total: 20, passed: 12, failed: 4, skipped: 4 },
  );
  assert.strictEqual(model.totals.errors, 1);
  assert.strictEqual(model.totals.flaky, 1);
});

test('every failed test in the example gets its screenshot', () => {
  const { model } = generateReport({ inputs: [path.join(EXAMPLE, 'surefire-reports')], screenshotDirs: [path.join(EXAMPLE, 'screenshots')] });
  for (const t of model.tests.filter((x) => x.status === 'failed')) {
    assert.strictEqual(t.screenshots.length, 1, `${t.name} should have one screenshot`);
  }
  const passedWithoutShots = model.tests.filter((t) => t.status === 'passed' && !t.flaky);
  assert.ok(passedWithoutShots.every((t) => t.screenshots.length === 0));
});

test('skip reasons are classified', () => {
  const { model } = generateReport({ inputs: [path.join(EXAMPLE, 'surefire-reports')] });
  const byName = Object.fromEntries(model.tests.map((t) => [t.name, t]));
  assert.strictEqual(byName.payWithPayPal.skip.reason, 'PayPal sandbox is unavailable until NW-2214 is fixed');
  assert.strictEqual(byName.loginWithSingleSignOn.skip.kind, 'Assumption not met');
  assert.strictEqual(byName['sortByPopularity()'].skip.kind, 'Disabled');
  assert.strictEqual(byName['mergeGuestCartOnLogin()'].skip.reason, '');
});

test('html contains failure details and escapes markup', () => {
  const { html } = generateReport({ inputs: [path.join(EXAMPLE, 'surefire-reports')], title: '<Nightly>' });
  assert.match(html, /&lt;Nightly&gt;/);
  assert.match(html, /Expected order status &lt;CONFIRMED&gt;/);
  assert.match(html, /4 tests failed/);
});
