'use strict';

const fs = require('fs');
const path = require('path');
const { parseXml, child, childrenNamed, descendants } = require('./xml');

/**
 * Parses JUnit XML report files produced by JUnit 5 runs:
 *  - Maven Surefire / Failsafe  (target/surefire-reports/TEST-*.xml)
 *  - Gradle                     (build/test-results/test/TEST-*.xml)
 *  - JUnit Platform Console Launcher legacy reporter (TEST-junit-jupiter.xml)
 *
 * into a normalized model the report template consumes.
 */

const toSeconds = (v) => {
  if (v === undefined || v === null || v === '') return 0;
  const n = parseFloat(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const trimBlock = (s) => (s || '').replace(/^\s*\n/, '').replace(/\s+$/, '');

/** Collect every *.xml file below the given files/directories that looks like a JUnit report. */
function collectReportFiles(inputs) {
  const files = [];
  const visit = (p) => {
    let stat;
    try { stat = fs.statSync(p); } catch { return; }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(p).sort()) visit(path.join(p, entry));
    } else if (stat.isFile() && p.toLowerCase().endsWith('.xml')) {
      files.push(path.resolve(p));
    }
  };
  inputs.forEach(visit);
  return [...new Set(files)];
}

function classifySkip(message, type, body) {
  const all = `${type || ''} ${message || ''} ${body || ''}`;
  if (/TestAbortedException|AssumptionViolated|Assumption failed|assumption/i.test(all)) return 'Assumption not met';
  if (/@Disabled|is disabled|Disabled(If|On|For)?\b|@Ignore|ignored/i.test(all)) return 'Disabled';
  if (/condition|EnabledIf|EnabledOn/i.test(all)) return 'Condition not met';
  return 'Skipped';
}

function readFailure(node) {
  if (!node) return null;
  return {
    type: node.attrs.type || '',
    message: node.attrs.message || '',
    // Surefire puts rerun/flaky stack traces in a nested <stackTrace> element
    stack: trimBlock(node.text) || trimBlock(child(node, 'stackTrace')?.text),
  };
}

function parseTestcase(tc, suite, file) {
  const failureNode = child(tc, 'failure');
  const errorNode = child(tc, 'error');
  const skippedNode = child(tc, 'skipped');
  const flakyNodes = [...childrenNamed(tc, 'flakyFailure'), ...childrenNamed(tc, 'flakyError')];
  const rerunNodes = [...childrenNamed(tc, 'rerunFailure'), ...childrenNamed(tc, 'rerunError')];

  let status = 'passed';
  if (failureNode || errorNode) status = 'failed';
  else if (skippedNode) status = 'skipped';

  const props = {};
  const propsNode = child(tc, 'properties');
  if (propsNode) {
    for (const p of childrenNamed(propsNode, 'property')) {
      props[p.attrs.name] = p.attrs.value !== undefined ? p.attrs.value : p.text.trim();
    }
  }

  const className = tc.attrs.classname || suite.attrs.name || 'Unknown';
  const name = tc.attrs.name || '(unnamed test)';

  let skip = null;
  if (skippedNode) {
    const message = skippedNode.attrs.message || '';
    const body = trimBlock(skippedNode.text);
    const kind = classifySkip(message, skippedNode.attrs.type, body);
    let reason = message || body.split('\n')[0] || '';
    // JUnit's default text when @Disabled has no value: "void com.x.FooTest.bar() is @Disabled"
    if (/\bis @Disabled$/.test(reason)) reason = 'No reason given in the @Disabled annotation.';
    // the tag already says "Assumption not met"
    reason = reason.replace(/^Assumption failed:\s*/i, '');
    skip = { kind, reason, details: message && body ? body : '' };
  }

  const failure = readFailure(failureNode || errorNode);
  if (failure) failure.kind = errorNode && !failureNode ? 'error' : 'failure';

  const retries = [...flakyNodes, ...rerunNodes].map((n) => ({
    ...readFailure(n),
    stdout: trimBlock(child(n, 'system-out')?.text),
    stderr: trimBlock(child(n, 'system-err')?.text),
  }));

  return {
    className,
    simpleClassName: className.split('.').pop(),
    name,
    time: toSeconds(tc.attrs.time),
    status,
    failure,
    skip,
    flaky: status === 'passed' && flakyNodes.length > 0,
    retries,
    stdout: trimBlock(child(tc, 'system-out')?.text),
    stderr: trimBlock(child(tc, 'system-err')?.text),
    properties: props,
    screenshots: [],
    sourceFile: file,
  };
}

function parseReportFile(file) {
  const xml = fs.readFileSync(file, 'utf8');
  const doc = parseXml(xml);
  const suites = descendants(doc, 'testsuite');
  if (suites.length === 0) return null;

  return suites.map((s) => ({
    name: s.attrs.name || path.basename(file, '.xml'),
    timestamp: s.attrs.timestamp || '',
    hostname: s.attrs.hostname || '',
    time: toSeconds(s.attrs.time),
    stdout: trimBlock(child(s, 'system-out')?.text),
    stderr: trimBlock(child(s, 'system-err')?.text),
    file,
    tests: childrenNamed(s, 'testcase').map((tc) => parseTestcase(tc, s, file)),
  }));
}

/**
 * Parse all inputs and build the aggregated model.
 * @returns {{ suites, tests, totals, files, warnings }}
 */
function parseResults(inputs) {
  const files = collectReportFiles(inputs);
  const warnings = [];
  const suites = [];

  for (const file of files) {
    try {
      const parsed = parseReportFile(file);
      if (parsed) suites.push(...parsed);
    } catch (e) {
      warnings.push(`Could not read ${file}: ${e.message}`);
    }
  }

  const tests = suites.flatMap((s) => s.tests);
  const totals = {
    total: tests.length,
    passed: tests.filter((t) => t.status === 'passed').length,
    failed: tests.filter((t) => t.status === 'failed').length,
    skipped: tests.filter((t) => t.status === 'skipped').length,
    errors: tests.filter((t) => t.failure && t.failure.kind === 'error').length,
    flaky: tests.filter((t) => t.flaky).length,
    time: suites.reduce((sum, s) => sum + s.time, 0) || tests.reduce((sum, t) => sum + t.time, 0),
  };

  const stamps = suites.map((s) => Date.parse(s.timestamp)).filter(Number.isFinite);
  totals.startedAt = stamps.length ? new Date(Math.min(...stamps)).toISOString() : '';

  return { suites, tests, totals, files, warnings };
}

module.exports = { parseResults, collectReportFiles, classifySkip };
