'use strict';

/**
 * Minimal, dependency-free XML parser – sufficient for JUnit / Surefire / Gradle
 * report files. Handles: prolog, comments, CDATA, processing instructions,
 * DOCTYPE, attributes (single/double quoted), self-closing tags and entities.
 *
 * Returns a tree of nodes: { name, attrs, children: Node[], text }
 * where `text` is the concatenated character data directly inside the element.
 */

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntities(str) {
  if (str.indexOf('&') === -1) return str;
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X'
        ? parseInt(ent.slice(2), 16)
        : parseInt(ent.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, ent) ? ENTITIES[ent] : m;
  });
}

const ATTR_RE = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

function parseAttrs(src) {
  const attrs = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(src)) !== null) {
    attrs[m[1]] = decodeEntities(m[3] !== undefined ? m[3] : m[4]);
  }
  return attrs;
}

function parseXml(input) {
  const xml = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input; // strip BOM
  const root = { name: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const len = xml.length;

  const top = () => stack[stack.length - 1];

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      top().text += decodeEntities(xml.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(xml.slice(i, lt));

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
    } else if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      top().text += xml.slice(lt + 9, end === -1 ? len : end);
      i = end === -1 ? len : end + 3;
    } else if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
    } else if (xml.startsWith('<!', lt)) {
      // DOCTYPE or similar – skip, honouring an internal subset [ ... ]
      let depth = 0;
      let j = lt + 2;
      for (; j < len; j++) {
        const c = xml[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (xml[lt + 1] === '/') {
      const end = xml.indexOf('>', lt + 2);
      const name = xml.slice(lt + 2, end).trim();
      // pop up to the matching element (tolerates mildly malformed files)
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) { stack.length = k; break; }
      }
      i = end === -1 ? len : end + 1;
    } else {
      // start tag – find closing '>' outside of quotes
      let j = lt + 1;
      let quote = null;
      for (; j < len; j++) {
        const c = xml[j];
        if (quote) { if (c === quote) quote = null; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
      }
      let raw = xml.slice(lt + 1, j);
      const selfClosing = raw.endsWith('/');
      if (selfClosing) raw = raw.slice(0, -1);
      const nameMatch = /^[^\s/>]+/.exec(raw);
      const name = nameMatch ? nameMatch[0] : '';
      const node = { name, attrs: parseAttrs(raw.slice(name.length)), children: [], text: '' };
      top().children.push(node);
      if (!selfClosing) stack.push(node);
      i = j + 1;
    }
  }
  return root;
}

/** Helpers for walking the tree. */
const child = (node, name) => node.children.find((c) => c.name === name);
const childrenNamed = (node, name) => node.children.filter((c) => c.name === name);

function descendants(node, name, out = []) {
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}

module.exports = { parseXml, child, childrenNamed, descendants, decodeEntities };
