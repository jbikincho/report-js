'use strict';

const fs = require('fs');
const path = require('path');
const { parseResults } = require('./parser');
const { attachScreenshots, materializeScreenshots } = require('./screenshots');

/**
 * Generate an HTML report from JUnit XML results.
 *
 * @param {object}   opts
 * @param {string[]} opts.inputs           XML files and/or folders (searched recursively)
 * @param {string}   [opts.output]         where to write the HTML; omit to only return it
 * @param {string[]} [opts.screenshotDirs] folders to search for screenshots
 * @param {'all'|'failed'} [opts.screenshotsFor='all']
 * @param {boolean}  [opts.embed=true]     inline screenshots as base64 (single-file report)
 * @param {string}   [opts.title]
 * @param {object}   [opts.meta]           extra key/value pairs shown in the header
 * @param {string}   [opts.template]       path to a custom template module
 * @param {string}   [opts.extraCss]       CSS appended to the default styles
 * @returns {{ html: string, model: object }}
 */
function generateReport(opts) {
  const {
    inputs, output, screenshotDirs = [], screenshotsFor = 'all', embed = true,
    title, meta = {}, template, extraCss = '',
  } = opts;

  if (!inputs || inputs.length === 0) throw new Error('No input given. Pass the folder with the TEST-*.xml files.');
  const missing = inputs.filter((p) => !fs.existsSync(p));
  if (missing.length) throw new Error(`Input not found: ${missing.join(', ')}`);

  const model = parseResults(inputs);
  attachScreenshots(model, { screenshotDirs, attachFor: screenshotsFor });
  materializeScreenshots(model, { embed, outFile: output });

  const tpl = template ? require(path.resolve(template)) : require('../templates/report');
  if (typeof tpl.render !== 'function') throw new Error(`Template ${template} must export a render(model, options) function.`);
  const html = tpl.render(model, { title, meta, extraCss });

  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(output, html);
  }
  return { html, model };
}

module.exports = { generateReport, parseResults };
