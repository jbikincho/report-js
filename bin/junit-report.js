#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { generateReport } = require('../src');

const USAGE = `
Generate an HTML report from JUnit 5 XML results (Surefire, Failsafe, Gradle, Console Launcher).

Usage:
  junit-report <results...> [options]

  <results>                  XML files or folders, searched recursively
                             e.g. target/surefire-reports  build/test-results/test

Options:
  -o, --output <file>        Report file to write              (default: test-report.html)
  -s, --screenshots <dir>    Folder with screenshots; repeatable
      --screenshots-for <x>  all | failed                      (default: all)
      --no-embed             Copy screenshots next to the report instead of
                             embedding them in the HTML file
  -t, --title <text>         Report title                      (default: Test report)
  -m, --meta <key=value>     Extra detail for the header, repeatable
                             e.g. -m "Branch=main" -m "Browser=Chrome 129"
      --template <file.js>   Custom template exporting render(model, options)
      --css <file.css>       Extra CSS appended to the default styles
      --json <file>          Also write the parsed results as JSON
      --fail-on-failure      Exit with code 1 when any test failed
  -h, --help                 Show this help
`;

function parseArgs(argv) {
  const o = { inputs: [], screenshotDirs: [], meta: {}, embed: true, screenshotsFor: 'all', output: 'test-report.html' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${a}`);
      return v;
    };
    switch (a) {
      case '-h': case '--help': o.help = true; break;
      case '-o': case '--output': o.output = next(); break;
      case '-s': case '--screenshots': o.screenshotDirs.push(next()); break;
      case '--screenshots-for': o.screenshotsFor = next(); break;
      case '--no-embed': o.embed = false; break;
      case '-t': case '--title': o.title = next(); break;
      case '-m': case '--meta': {
        const v = next();
        const eq = v.indexOf('=');
        if (eq < 1) throw new Error(`--meta expects key=value, got "${v}"`);
        o.meta[v.slice(0, eq).trim()] = v.slice(eq + 1).trim();
        break;
      }
      case '--template': o.template = next(); break;
      case '--css': o.css = next(); break;
      case '--json': o.json = next(); break;
      case '--fail-on-failure': o.failOnFailure = true; break;
      default:
        if (a.startsWith('-')) throw new Error(`Unknown option ${a}`);
        o.inputs.push(a);
    }
  }
  if (!['all', 'failed'].includes(o.screenshotsFor)) throw new Error('--screenshots-for must be "all" or "failed"');
  return o;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    process.exit(2);
  }
  if (opts.help || opts.inputs.length === 0) {
    console.log(USAGE);
    process.exit(opts.help ? 0 : 2);
  }

  try {
    const { model } = generateReport({
      ...opts,
      extraCss: opts.css ? fs.readFileSync(opts.css, 'utf8') : '',
    });
    if (opts.json) {
      const slim = { ...model, tests: model.tests.map((t) => ({ ...t, screenshots: t.screenshots.map(({ file, name }) => ({ file, name })) })) };
      delete slim.suites;
      fs.writeFileSync(opts.json, JSON.stringify(slim, null, 2));
    }
    const t = model.totals;
    model.warnings.forEach((w) => console.warn(`warning: ${w}`));
    const shots = model.tests.reduce((n, x) => n + x.screenshots.length, 0);
    console.log(`${t.total} tests: ${t.passed} passed, ${t.failed} failed, ${t.skipped} skipped. ${shots} screenshot(s) attached.`);
    console.log(`Report written to ${path.resolve(opts.output)}`);
    if (opts.failOnFailure && t.failed > 0) process.exit(1);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
}

main();
