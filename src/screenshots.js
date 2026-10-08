'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Finds screenshots for each test. Sources, in order of priority:
 *
 *  1. Attachment markers in the test's system-out / system-err:
 *       [[ATTACHMENT|/abs/or/relative/path.png]]        (Jenkins JUnit attachments convention)
 *  2. Test properties whose name contains "screenshot" or "attachment"
 *       <property name="screenshot" value="screenshots/LoginTest.png"/>
 *  3. Report entries / log lines mentioning an image path, e.g.
 *       screenshot: target/screenshots/LoginTest_invalidPassword.png
 *       (JUnit 5 TestReporter.publishEntry("screenshot", path) produces this)
 *  4. Files in --screenshots <dir> whose name matches the test:
 *       <fqcn>.<method>.png, <SimpleClass>.<method>.png, <SimpleClass>_<method>.png,
 *       <SimpleClass>-<method>.png, <method>.png  (optionally followed by a suffix
 *       such as _2026-10-07T10-11-12 or -1)
 */

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
};

const ATTACHMENT_RE = /\[\[ATTACHMENT\|([^\]]+)\]\]/g;
const LOGGED_PATH_RE = /(?:screenshot|attachment|image)[^:=\n]{0,40}[:=]\s*["']?([^\s"'<>]+\.(?:png|jpe?g|gif|webp|bmp|svg))/gi;

const methodBase = (name) => name.replace(/[([].*$/, '').trim();
const normalize = (s) => s.toLowerCase();

function listImages(dir) {
  const out = [];
  const visit = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) visit(full);
      else if (IMAGE_EXT.test(e.name)) out.push(full);
    }
  };
  if (dir) visit(dir);
  return out;
}

function makeResolver(screenshotDirs) {
  const index = screenshotDirs.flatMap(listImages);
  const byBasename = new Map();
  for (const f of index) {
    const key = normalize(path.basename(f));
    if (!byBasename.has(key)) byBasename.set(key, f);
  }

  /** Resolve a path reported by the test run to a file on disk, if it exists. */
  function resolve(ref, baseDirs) {
    const cleaned = ref.trim().replace(/^file:(\/\/)?/, '');
    const candidates = path.isAbsolute(cleaned)
      ? [cleaned]
      : [...baseDirs, process.cwd(), ...screenshotDirs].map((b) => path.resolve(b, cleaned));
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    // Paths in reports are often from the CI machine – fall back to the file name.
    return byBasename.get(normalize(path.basename(cleaned))) || null;
  }

  /** Files in the screenshot folders whose name matches the test. */
  function matchByName(test) {
    const method = normalize(methodBase(test.name));
    const simple = normalize(test.simpleClassName);
    const fqcn = normalize(test.className);
    if (!method) return [];
    const qualified = [
      `${fqcn}.${method}`, `${fqcn}_${method}`, `${fqcn}-${method}`, `${fqcn}#${method}`,
      `${simple}.${method}`, `${simple}_${method}`, `${simple}-${method}`, `${simple}#${method}`,
    ];
    // "name" or "name<separator>suffix" – so `login` does not match `loginFails.png`
    const matches = (base, p) => base === p || (base.startsWith(p) && /[^a-z0-9]/.test(base[p.length]));
    const exact = [];
    const loose = [];
    for (const f of index) {
      const base = normalize(path.basename(f).replace(IMAGE_EXT, ''));
      const relDir = normalize(path.basename(path.dirname(f)));
      if (qualified.some((p) => matches(base, p))
        // screenshots/<SimpleClass>/<method>.png
        || ((relDir === simple || relDir === fqcn) && matches(base, method))) exact.push(f);
      else if (matches(base, method)) loose.push(f);
    }
    // A bare <method>.png is only used when nothing names the class explicitly.
    return exact.length ? exact : loose;
  }

  return { resolve, matchByName };
}

function refsFromText(text) {
  const refs = [];
  if (!text) return refs;
  for (const m of text.matchAll(ATTACHMENT_RE)) refs.push(m[1]);
  for (const m of text.matchAll(LOGGED_PATH_RE)) refs.push(m[1]);
  return refs;
}

/** Strip [[ATTACHMENT|...]] markers so they don't clutter the logs in the report. */
const stripMarkers = (text) => (text || '').replace(/^\s*\[\[ATTACHMENT\|[^\]]+\]\]\s*$\n?/gm, '').replace(ATTACHMENT_RE, '').trimEnd();

/**
 * Attach screenshots to tests (mutates test.screenshots).
 * @param {object} model           result of parseResults()
 * @param {object} opts
 * @param {string[]} opts.screenshotDirs  folders to search
 * @param {'all'|'failed'} opts.attachFor  which tests get screenshots
 */
function attachScreenshots(model, { screenshotDirs = [], attachFor = 'all' } = {}) {
  const resolver = makeResolver(screenshotDirs.map((d) => path.resolve(d)));
  for (const test of model.tests) {
    if (attachFor === 'failed' && test.status !== 'failed') continue;
    const baseDirs = [path.dirname(test.sourceFile)];
    const refs = [
      ...refsFromText(test.stdout),
      ...refsFromText(test.stderr),
      ...Object.entries(test.properties)
        .filter(([k, v]) => /screenshot|attachment/i.test(k) && v)
        .map(([, v]) => v),
      ...test.retries.flatMap((r) => [...refsFromText(r.stdout), ...refsFromText(r.stderr)]),
    ];
    const found = new Set();
    const missing = [];
    for (const ref of refs) {
      const file = resolver.resolve(ref, baseDirs);
      if (file) found.add(file);
      else if (IMAGE_EXT.test(ref)) missing.push(ref);
    }
    for (const f of resolver.matchByName(test)) found.add(f);
    test.screenshots = [...found].map((file) => ({ file, name: path.basename(file) }));
    test.missingScreenshots = [...new Set(missing)];
    test.stdout = stripMarkers(test.stdout);
    test.stderr = stripMarkers(test.stderr);
  }
}

/**
 * Turn screenshot files into something the HTML can reference.
 *  embed=true  → base64 data URI (single self-contained HTML file)
 *  embed=false → copy next to the report into <assetsDir> and use a relative path
 */
function materializeScreenshots(model, { embed = true, outFile, assetsDirName = 'screenshots' } = {}) {
  const outDir = outFile ? path.dirname(path.resolve(outFile)) : process.cwd();
  const assetsDir = path.join(outDir, assetsDirName);
  const used = new Map();
  for (const test of model.tests) {
    for (const shot of test.screenshots) {
      if (embed) {
        const mime = MIME[path.extname(shot.file).toLowerCase()] || 'application/octet-stream';
        shot.src = `data:${mime};base64,${fs.readFileSync(shot.file).toString('base64')}`;
      } else {
        if (!used.has(shot.file)) {
          fs.mkdirSync(assetsDir, { recursive: true });
          let target = shot.name;
          let n = 1;
          while ([...used.values()].includes(target)) target = `${n++}_${shot.name}`;
          fs.copyFileSync(shot.file, path.join(assetsDir, target));
          used.set(shot.file, target);
        }
        shot.src = `${assetsDirName}/${encodeURIComponent(used.get(shot.file))}`;
      }
    }
  }
}

module.exports = { attachScreenshots, materializeScreenshots };
