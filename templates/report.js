'use strict';

/**
 * Default HTML template. A custom template is any module exporting
 *   render(model, options) => string
 * and can be passed with --template <file.js>. See README for the model shape.
 */

const fs = require('fs');
const path = require('path');

const CSS = fs.readFileSync(path.join(__dirname, 'report.css'), 'utf8');
const CLIENT_JS = fs.readFileSync(path.join(__dirname, 'report-client.js'), 'utf8');

const h = (v) => String(v === undefined || v === null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function fmtDuration(sec) {
  if (!sec) return '0 s';
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 2 : 1)} s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return `${m} min ${s} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

const FRAMEWORK_FRAME = /^\s*at (java\.|javax\.|jdk\.|sun\.|org\.junit\.|org\.opentest4j\.|org\.apache\.maven\.|org\.gradle\.|worker\.org\.gradle\.|com\.sun\.|kotlin\.|org\.springframework\.test\.|org\.testng\.|org\.assertj\.|org\.hamcrest\.)/;

/** Stack trace with own-code frames emphasised and framework frames dimmed. */
function renderStack(stack) {
  return stack.split('\n').map((line) => {
    let cls = '';
    if (/^\s*at /.test(line)) cls = FRAMEWORK_FRAME.test(line) ? 'fr-lib' : 'fr-own';
    else if (/^\s*(Caused by:|Suppressed:)/.test(line)) cls = 'fr-cause';
    else if (/^\s*\.\.\. \d+ more/.test(line)) cls = 'fr-lib';
    return `<span class="${cls}">${h(line)}</span>`;
  }).join('\n');
}

const ICON = {
  passed: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  failed: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  skipped: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.25" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M4.5 11.5l7-7" stroke="currentColor" stroke-width="1.75"/></svg>',
};

const STATUS_LABEL = { passed: 'Passed', failed: 'Failed', skipped: 'Skipped' };

function renderLog(label, text, open = false) {
  if (!text) return '';
  const lines = text.split('\n').length;
  return `<details class="log"${open ? ' open' : ''}>
    <summary>${h(label)} <span class="muted">${plural(lines, 'line')}</span></summary>
    <pre>${h(text)}</pre>
  </details>`;
}

function renderScreenshots(test) {
  const shots = test.screenshots.filter((s) => s.src);
  let out = '';
  if (shots.length) {
    out += `<div class="shots">${shots.map((s, i) => `
      <button type="button" class="shot" data-caption="${h(`${test.simpleClassName} › ${test.name} — ${s.name}`)}" aria-label="Open screenshot ${h(s.name)}">
        <img src="${h(s.src)}" alt="Screenshot ${i + 1} for ${h(test.name)}" loading="lazy">
        <span class="shot-name">${h(s.name)}</span>
      </button>`).join('')}</div>`;
  } else if (test.status === 'failed') {
    out += '<p class="note">No screenshot was captured for this failure.</p>';
  }
  if (test.missingScreenshots && test.missingScreenshots.length) {
    out += `<p class="note">Referenced in the test output but not found on disk: ${test.missingScreenshots.map((m) => `<code>${h(m)}</code>`).join(', ')}. Point <code>--screenshots</code> at the folder that holds them.</p>`;
  }
  return out;
}

function renderFailure(test) {
  const f = test.failure;
  const stackLines = f.stack ? f.stack.split('\n').length : 0;
  const kind = f.kind === 'error' ? 'Error — the test threw an unexpected exception' : 'Assertion failed';
  return `<div class="detail">
    <div class="failure">
      <p class="failure-kind">${h(kind)}</p>
      ${f.message ? `<p class="failure-msg">${h(f.message)}</p>` : ''}
      ${f.type ? `<p class="failure-type"><code>${h(f.type)}</code></p>` : ''}
    </div>
    ${renderScreenshots(test)}
    ${f.stack ? `<details class="log trace" open>
      <summary>Stack trace <span class="muted">${plural(stackLines, 'line')}</span></summary>
      <pre class="${stackLines > 14 ? 'clamped' : ''}">${renderStack(f.stack)}</pre>
      ${stackLines > 14 ? '<button type="button" class="link unclamp">Show the full trace</button>' : ''}
    </details>` : ''}
    ${renderLog('Standard output', test.stdout)}
    ${renderLog('Standard error', test.stderr)}
  </div>`;
}

function renderSkip(test) {
  const body = renderScreenshots(test)
    + (test.skip.details ? renderLog('Details', test.skip.details) : '')
    + renderLog('Standard output', test.stdout) + renderLog('Standard error', test.stderr);
  return body.trim() ? `<div class="detail">${body}</div>` : '';
}

function renderPassedDetail(test) {
  const retries = test.retries.map((r, i) => `
    <div class="retry">
      <p class="failure-kind">Attempt ${i + 1} failed</p>
      ${r.message ? `<p class="failure-msg">${h(r.message)}</p>` : ''}
      ${r.stack ? renderLog('Stack trace', r.stack) : ''}
    </div>`).join('');
  const body = retries + renderScreenshots(test)
    + renderLog('Standard output', test.stdout) + renderLog('Standard error', test.stderr);
  return body.trim() ? `<div class="detail">${body}</div>` : '';
}

function renderTest(test, idx) {
  const id = `t${idx}`;
  let detail = '';
  if (test.status === 'failed') detail = renderFailure(test);
  else if (test.status === 'skipped') detail = renderSkip(test);
  else detail = renderPassedDetail(test);

  const sub = test.status === 'skipped'
    ? `<span class="skip-reason"><span class="tag tag-skip">${h(test.skip.kind)}</span> ${test.skip.reason ? h(test.skip.reason) : '<span class="muted">No reason was reported by the test run.</span>'}</span>`
    : test.status === 'failed' && test.failure.message
      ? `<span class="fail-preview">${h(test.failure.message.split('\n')[0])}</span>`
      : '';

  const badges = [
    test.flaky ? `<span class="tag tag-flaky" title="Failed ${plural(test.retries.length, 'time')} before passing">Passed on retry</span>` : '',
    test.status === 'failed' && test.retries.length ? `<span class="tag tag-flaky">${plural(test.retries.length + 1, 'attempt')}</span>` : '',
    test.screenshots.length ? `<span class="tag" title="Screenshots attached">${plural(test.screenshots.length, 'screenshot')}</span>` : '',
  ].join('');

  const expandable = Boolean(detail);
  const open = test.status === 'failed';
  const search = `${test.className} ${test.name} ${test.failure ? test.failure.message : ''} ${test.skip ? test.skip.reason : ''}`.toLowerCase();

  return `<li class="test st-${test.status}${open ? ' open' : ''}" id="${id}" data-status="${test.status}" data-search="${h(search)}">
    <${expandable ? `button type="button" class="test-row" aria-expanded="${open}" aria-controls="${id}-d"` : 'div class="test-row"'}>
      <span class="st-icon" title="${STATUS_LABEL[test.status]}">${ICON[test.status]}<span class="sr">${STATUS_LABEL[test.status]}</span></span>
      <span class="test-main">
        <span class="test-name">${h(test.name)}</span>
        ${sub}
      </span>
      <span class="test-meta">${badges}<span class="dur">${fmtDuration(test.time)}</span>${expandable ? '<span class="chev" aria-hidden="true"></span>' : ''}</span>
    </${expandable ? 'button' : 'div'}>
    ${expandable ? `<div class="test-detail" id="${id}-d"${open ? '' : ' hidden'}>${detail}</div>` : ''}
  </li>`;
}

function render(model, options = {}) {
  const { totals } = model;
  const title = options.title || 'Test report';
  const meta = options.meta || {};

  // group by class, keep execution order inside each class
  const groups = new Map();
  model.tests.forEach((t, i) => {
    if (!groups.has(t.className)) groups.set(t.className, { className: t.className, tests: [], suiteOut: [] });
    groups.get(t.className).tests.push({ t, i });
  });
  for (const s of model.suites) {
    const g = groups.get(s.name);
    if (g && (s.stdout || s.stderr)) g.suiteOut.push(s);
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const fa = a.tests.some(({ t }) => t.status === 'failed') ? 0 : 1;
    const fb = b.tests.some(({ t }) => t.status === 'failed') ? 0 : 1;
    return fa - fb || a.className.localeCompare(b.className);
  });

  const executed = totals.passed + totals.failed;
  const passRate = executed ? Math.round((totals.passed / executed) * 1000) / 10 : 0;

  let verdict;
  let verdictClass;
  if (totals.total === 0) { verdict = 'No test results were found'; verdictClass = 'v-empty'; }
  else if (totals.failed > 0) { verdict = `${plural(totals.failed, 'test')} failed`; verdictClass = 'v-failed'; }
  else { verdict = totals.skipped ? `All ${plural(executed, 'executed test')} passed` : `All ${plural(totals.total, 'test')} passed`; verdictClass = 'v-passed'; }

  const verdictSub = totals.total === 0
    ? 'Check that the input path points at the folder with the TEST-*.xml files.'
    : `${plural(totals.total, 'test')} in ${plural(groups.size, 'class', 'classes')}, run in ${fmtDuration(totals.time)}. Pass rate ${passRate}% of executed tests.`;

  const strip = model.tests.map((t, i) => `<a href="#t${i}" class="cell c-${t.status}" data-target="t${i}" title="${h(`${STATUS_LABEL[t.status]}: ${t.simpleClassName} › ${t.name}`)}"><span class="sr">${STATUS_LABEL[t.status]}: ${h(t.name)}</span></a>`).join('');

  const metaRows = [
    totals.startedAt ? ['Started', fmtDate(totals.startedAt)] : null,
    ['Duration', fmtDuration(totals.time)],
    model.suites[0] && model.suites[0].hostname ? ['Host', model.suites[0].hostname] : null,
    ...Object.entries(meta),
  ].filter(Boolean);

  const classSections = ordered.map((g) => {
    const counts = { passed: 0, failed: 0, skipped: 0 };
    let time = 0;
    g.tests.forEach(({ t }) => { counts[t.status]++; time += t.time; });
    const pkg = g.className.includes('.') ? g.className.slice(0, g.className.lastIndexOf('.')) : '';
    const simple = g.className.split('.').pop();
    const countText = ['failed', 'skipped', 'passed']
      .filter((s) => counts[s]).map((s) => `<span class="cc cc-${s}">${counts[s]} ${s}</span>`).join('');
    const suiteLogs = g.suiteOut.map((s) => renderLog('Class output', s.stdout) + renderLog('Class error output', s.stderr)).join('');
    return `<section class="cls" data-class="${h(g.className)}">
      <header class="cls-head">
        <h2><span class="cls-name">${h(simple)}</span>${pkg ? `<span class="cls-pkg">${h(pkg)}</span>` : ''}</h2>
        <p class="cls-counts">${countText}<span class="dur">${fmtDuration(time)}</span></p>
      </header>
      <ol class="tests">${g.tests.map(({ t, i }) => renderTest(t, i)).join('')}</ol>
      ${suiteLogs ? `<div class="cls-logs">${suiteLogs}</div>` : ''}
    </section>`;
  }).join('');

  const warnings = (model.warnings || []).length
    ? `<div class="warnings" role="status"><p>Some report files could not be read:</p><ul>${model.warnings.map((w) => `<li>${h(w)}</li>`).join('')}</ul></div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS}${options.extraCss || ''}</style>
</head>
<body>
<a class="skip-link" href="#results">Skip to results</a>
<header class="top">
  <div class="wrap">
    <div class="top-grid">
      <div>
        <p class="report-title">${h(title)}</p>
        <h1 class="verdict ${verdictClass}">${h(verdict)}</h1>
        <p class="verdict-sub">${h(verdictSub)}</p>
      </div>
      <dl class="run-meta">${metaRows.map(([k, v]) => `<div><dt>${h(k)}</dt><dd>${h(v)}</dd></div>`).join('')}</dl>
    </div>
    ${totals.total ? `<nav class="strip" aria-label="Every test in execution order">${strip}</nav>` : ''}
    <div class="controls">
      <div class="filters" role="group" aria-label="Show tests">
        <button type="button" class="filter" data-filter="all" aria-pressed="true">All <b>${totals.total}</b></button>
        <button type="button" class="filter f-failed" data-filter="failed" aria-pressed="false"${totals.failed ? '' : ' disabled'}><i></i>Failed <b>${totals.failed}</b></button>
        <button type="button" class="filter f-skipped" data-filter="skipped" aria-pressed="false"${totals.skipped ? '' : ' disabled'}><i></i>Skipped <b>${totals.skipped}</b></button>
        <button type="button" class="filter f-passed" data-filter="passed" aria-pressed="false"${totals.passed ? '' : ' disabled'}><i></i>Passed <b>${totals.passed}</b></button>
      </div>
      <div class="tools">
        <label class="search"><span class="sr">Search tests</span><input type="search" placeholder="Search tests and messages" id="q" autocomplete="off"></label>
        <button type="button" class="link" id="toggle-all">Expand all</button>
      </div>
    </div>
  </div>
</header>
<main id="results" class="wrap">
  ${warnings}
  ${classSections}
  <p class="empty" hidden>No tests match this filter.</p>
</main>
<footer class="wrap foot">
  <p>Generated ${h(fmtDate(new Date().toISOString()))} from ${plural(model.files.length, 'result file')}.${totals.errors ? ` ${plural(totals.errors, 'failure')} ${totals.errors === 1 ? 'was an unexpected exception' : 'were unexpected exceptions'} rather than an assertion.` : ''}${totals.flaky ? ` ${plural(totals.flaky, 'test')} passed only after a retry.` : ''}</p>
</footer>
<dialog id="lightbox" aria-label="Screenshot">
  <form method="dialog"><button class="lb-close" aria-label="Close screenshot">Close</button></form>
  <img alt="">
  <p class="lb-caption"></p>
</dialog>
<script>${CLIENT_JS}</script>
</body>
</html>`;
}

module.exports = { render, fmtDuration, escapeHtml: h };
