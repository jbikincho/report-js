#!/usr/bin/env node
'use strict';

/**
 * Optional HTTP endpoint – the same idea as the Spring variant, using only Node's
 * standard library.
 *
 *   node src/server.js            (PORT env var, default 8080)
 *
 *   POST /report   multipart/form-data
 *     results      one or more JUnit XML files           (required)
 *     screenshots  one or more image files               (optional)
 *     title        report title                          (optional)
 *     meta         "key=value", repeatable               (optional)
 *   → 200 text/html  (self-contained report, screenshots embedded)
 *
 *   curl -F "results=@target/surefire-reports/TEST-com.acme.LoginTest.xml" \
 *        -F "screenshots=@target/screenshots/LoginTest_invalidPassword.png" \
 *        -F "title=Nightly UI tests" -F "meta=Branch=main" \
 *        http://localhost:8080/report -o report.html
 *
 *   GET /          small upload form for trying it in a browser
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateReport } = require('./index');

const MAX_BYTES = Number(process.env.MAX_UPLOAD_MB || 200) * 1024 * 1024;

function parseMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) throw new Error('Expected multipart/form-data with a boundary');
  const boundary = Buffer.from(`--${m[1] || m[2]}`);
  const parts = [];
  let pos = body.indexOf(boundary);
  while (pos !== -1) {
    const start = pos + boundary.length;
    if (body.slice(start, start + 2).toString() === '--') break;
    const headerEnd = body.indexOf('\r\n\r\n', start);
    if (headerEnd === -1) break;
    const next = body.indexOf(boundary, headerEnd);
    if (next === -1) break;
    const headers = body.slice(start + 2, headerEnd).toString('utf8');
    const data = body.slice(headerEnd + 4, next - 2); // strip trailing CRLF
    const name = /name="([^"]*)"/i.exec(headers);
    const filename = /filename="([^"]*)"/i.exec(headers);
    parts.push({ name: name ? name[1] : '', filename: filename ? filename[1] : null, data });
    pos = next;
  }
  return parts;
}

const safeName = (n) => path.basename(n).replace(/[^\w.\-]+/g, '_') || 'file';

const FORM = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Generate test report</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 16px}label{display:block;margin:14px 0 4px;font-weight:600}input[type=text]{width:100%;padding:6px}button{margin-top:20px;padding:8px 16px}</style>
<h1>Generate test report</h1>
<form method="post" action="/report" enctype="multipart/form-data">
<label for="r">JUnit XML results</label><input id="r" type="file" name="results" accept=".xml" multiple required>
<label for="s">Screenshots</label><input id="s" type="file" name="screenshots" accept="image/*" multiple>
<label for="t">Title</label><input id="t" type="text" name="title" placeholder="Test report">
<label for="m">Detail for the header (key=value)</label><input id="m" type="text" name="meta" placeholder="Branch=main">
<button>Generate report</button></form>`;

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) return send(res, 200, 'text/html', FORM);
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, 'application/json', '{"status":"UP"}');
  if (req.method !== 'POST' || !req.url.startsWith('/report')) return send(res, 404, 'text/plain', 'Not found. POST results to /report.');

  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BYTES) { send(res, 413, 'text/plain', `Upload is larger than ${MAX_BYTES / 1048576} MB.`); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'junit-report-'));
    try {
      const parts = parseMultipart(Buffer.concat(chunks), req.headers['content-type']);
      const resultsDir = path.join(work, 'results');
      const shotsDir = path.join(work, 'screenshots');
      fs.mkdirSync(resultsDir);
      fs.mkdirSync(shotsDir);
      const meta = {};
      let title;
      let xmlCount = 0;
      for (const p of parts) {
        if (p.filename) {
          const isXml = p.name === 'results' || p.filename.toLowerCase().endsWith('.xml');
          fs.writeFileSync(path.join(isXml ? resultsDir : shotsDir, safeName(p.filename)), p.data);
          if (isXml) xmlCount++;
        } else if (p.name === 'title') {
          title = p.data.toString('utf8').trim() || undefined;
        } else if (p.name === 'meta') {
          const v = p.data.toString('utf8');
          const eq = v.indexOf('=');
          if (eq > 0) meta[v.slice(0, eq).trim()] = v.slice(eq + 1).trim();
        }
      }
      if (!xmlCount) return send(res, 400, 'text/plain', 'Attach at least one JUnit XML file in the "results" field.');
      const { html, model } = generateReport({ inputs: [resultsDir], screenshotDirs: [shotsDir], title, meta, embed: true });
      res.setHeader('X-Tests-Total', model.totals.total);
      res.setHeader('X-Tests-Failed', model.totals.failed);
      send(res, 200, 'text/html', html);
    } catch (e) {
      send(res, 400, 'text/plain', `Could not generate the report: ${e.message}`);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});

const port = Number(process.env.PORT || 8080);
server.listen(port, () => console.log(`Report endpoint listening on http://localhost:${port}  (POST /report)`));
