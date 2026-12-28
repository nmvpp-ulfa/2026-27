#!/usr/bin/env node
// Checks the site content before it is published. Reads only, never changes a file.
// Runs on every pull request and before every publication (.github/workflows).
//
// Errors (exit code 1, the site is not published):
//   - content/*.json is not valid JSON
//   - a file named in content/*.json, in src/ or in a JSON file they refer to is missing in public/
//   - a Slovenian text has no English counterpart, or the other way round (content/*.json and src/lib/i18n.ts)
// Warnings only: the draft markers [vnesi] and [preveri].
//
// Usage: node scripts/check_site.mjs   (Node 22.18 or newer, no dependencies)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const I18N = 'src/lib/i18n.ts';
const MARKER = /\[(?:vnesi|preveri)(?::[^\]]*)?\]/g;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && !v.trim());
const join = (where, key) => (typeof key === 'number' ? `${where}[${key}]` : where ? `${where}.${key}` : key);

// Paths on the site start with data/ or brand/. Anything else that looks like folder/file.ext counts too,
// so that a mistyped folder name does not go unnoticed.
const isSitePath = (s) => !/^[a-z][a-z0-9+.-]*:/i.test(s)
  && (/^\/?(data|brand)\//.test(s) || /^\S+\/\S+\.[a-z][a-z0-9]{1,4}$/i.test(s));

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'));
}

// Calls visit(value, where) for every value and visitKey(key, where) for every object key.
function walk(value, visit, visitKey, where = '') {
  visit(value, where);
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, visit, visitKey, join(where, i)));
  else if (isObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      visitKey(k, where);
      walk(v, visit, visitKey, join(where, k));
    }
  }
}

// Compares the two language versions of one text, list or block.
function comparePair(sl, en, where, report) {
  if (isBlank(sl) && isBlank(en)) return;
  if (isBlank(sl)) report(where, 'manjka slovensko besedilo');
  else if (isBlank(en)) report(where, 'manjka angleško besedilo');
  else if (Array.isArray(sl) && Array.isArray(en)) {
    if (sl.length !== en.length) report(where, `različno število vnosov: ${sl.length} v slovenščini, ${en.length} v angleščini`);
    else sl.forEach((v, i) => comparePair(v, en[i], join(where, i), report));
  } else if (isObject(sl) && isObject(en)) {
    for (const k of new Set([...Object.keys(sl), ...Object.keys(en)])) comparePair(sl[k], en[k], join(where, k), report);
  } else if (Array.isArray(sl) !== Array.isArray(en) || typeof sl !== typeof en) report(where, 'slovenski in angleški vnos nista iste vrste');
}

function checkPairs(obj, where, report) {
  if ('sl' in obj || 'en' in obj) comparePair(obj.sl, obj.en, where, report);
  const names = Object.keys(obj).filter((k) => /_(sl|en)$/.test(k)).map((k) => k.slice(0, -3));
  // places: the Slovenian name is in "name", the English one in "name_en"
  const isPlace = 'name' in obj && 'lat' in obj && 'lon' in obj;
  if (isPlace) names.push('name');
  for (const n of new Set(names)) {
    const plain = !(`${n}_sl` in obj) && n in obj;
    comparePair(plain ? obj[n] : obj[`${n}_sl`], obj[`${n}_en`], join(where, n), report);
  }
}

export async function checkSite(root) {
  const errors = [], warnings = [];
  const error = (file, where, text) => errors.push({ file, where, text });

  const published = new Set(listFiles(path.join(root, 'public'))); // exact letter case, as on the web server
  const seen = new Set();

  function readJson(file) {
    try { return { data: JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) }; } catch (e) {
      error(file, '', `ni veljaven JSON: ${e.message}`);
      return null;
    }
  }
  function checkPath(ref, file, where) {
    const rel = ref.replace(/^\//, '');
    if (!published.has(rel)) error(file, where, `datoteke ni v mapi public/ (preverite tudi velike in male črke): ${ref}`);
    else if (rel.endsWith('.json') && !seen.has(rel)) {
      seen.add(rel);
      const json = readJson(`public/${rel}`);
      if (json) checkPaths(json.data, `public/${rel}`);
    }
  }
  function checkPaths(data, file) {
    walk(data,
      (v, where) => { if (typeof v === 'string' && isSitePath(v)) checkPath(v, file, where); },
      (k, where) => { if (isSitePath(k)) checkPath(k, file, where); });
  }

  const contents = listFiles(path.join(root, 'content')).filter((f) => f.endsWith('.json')).sort();
  if (!contents.length) error('content', '', 'v mapi ni nobene datoteke JSON');
  for (const name of contents) {
    const file = `content/${name}`;
    const json = readJson(file);
    if (!json) continue;
    checkPaths(json.data, file);
    walk(json.data, (v, where) => {
      if (isObject(v)) checkPairs(v, where, (w, text) => error(file, w, text));
      // the top-level "note" describes the file for editors and is not shown on the site
      if (typeof v === 'string' && where !== 'note') for (const m of v.match(MARKER) ?? []) warnings.push({ file, where, text: m });
    }, () => {});
  }

  for (const name of listFiles(path.join(root, 'src')).filter((f) => f.endsWith('.ts')).sort()) {
    const code = fs.readFileSync(path.join(root, 'src', name), 'utf8');
    for (const m of code.matchAll(/(['"`])((?:data|brand)\/[^'"`$\s]+\.\w+)\1/g)) {
      checkPath(m[2], `src/${name}`, `vrstica ${code.slice(0, m.index).split('\n').length}`);
    }
  }

  try {
    const { T } = await import(pathToFileURL(path.join(root, I18N)).href);
    comparePair(T.sl, T.en, '', (w, text) => error(I18N, w, text));
  } catch (e) {
    error(I18N, '', `besedil vmesnika ni mogoče prebrati: ${e.message}`);
  }
  return { errors, warnings };
}

const line = (x) => `${x.file}${x.where ? `, ${x.where}` : ''}: ${x.text}`;

function report({ errors, warnings }) {
  const byFile = Map.groupBy(warnings, (w) => w.file);
  if (warnings.length) console.log(`Opozorila (${warnings.length}), objave ne ustavijo:\n${warnings.map((w) => `  ${line(w)}`).join('\n')}\n`);
  if (errors.length) console.log(`Napake (${errors.length}):\n${errors.map((e) => `  ${line(e)}`).join('\n')}\n`);
  console.log(errors.length ? 'Preverjanje ni uspelo.' : 'Preverjanje je uspelo.');

  if (!process.env.GITHUB_ACTIONS) return;
  // GitHub shows only the first ten annotations of each kind, so the warnings are one per file
  const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  for (const e of errors) console.log(`::error file=${e.file}::${esc(line(e))}`);
  for (const [file, list] of byFile) console.log(`::warning file=${file}::${esc(`${file}: še odprte oznake [vnesi] in [preveri]: ${list.length}`)}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const items = (list) => list.map((x) => `- \`${line(x).replace(/`/g, "'").replace(/\s+/g, ' ')}\``).join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      `## Preverjanje vsebine: ${errors.length ? 'ni uspelo' : 'uspelo'}`,
      errors.length ? `### Napake (${errors.length})\n\n${items(errors)}` : '',
      warnings.length ? `### Opozorila (${warnings.length}), objave ne ustavijo\n\n${items(warnings)}` : '',
    ].filter(Boolean).join('\n\n') + '\n');
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkSite(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  report(result);
  process.exitCode = result.errors.length ? 1 : 0;
}
