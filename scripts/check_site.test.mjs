// Tests for check_site.mjs. Each test builds a small site in a temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSite } from './check_site.mjs';

const I18N = "export const T = { sl: { 'nav.a': 'Atlas' }, en: { 'nav.a': 'Atlas' } };";

function site(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmvpp-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const all = { 'package.json': '{"type":"module"}', 'src/lib/i18n.ts': I18N, 'content/a.json': {}, ...files };
  for (const [rel, body] of Object.entries(all)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
}
const run = async (t, files) => checkSite(site(t, files));
const texts = (list) => list.map((x) => `${x.file} ${x.where} ${x.text}`).join('\n');

test('a complete site has no errors and no warnings', async (t) => {
  const r = await run(t, {
    'content/a.json': { title_sl: 'Hodnik', title_en: 'Corridor', cover: 'data/s01/x.jpg' },
    'public/data/s01/x.jpg': 'x',
  });
  assert.deepEqual(r, { errors: [], warnings: [] });
});

test('broken JSON is an error in that file and the other files are still checked', async (t) => {
  const r = await run(t, { 'content/a.json': '{"x": 1,}', 'content/b.json': { title_sl: 'Samo SL' } });
  assert.deepEqual(r.errors.map((e) => e.file).sort(), ['content/a.json', 'content/b.json']);
});

test('a content folder without JSON files is an error', async (t) => {
  const root = site(t, {});
  fs.rmSync(path.join(root, 'content/a.json'));
  assert.equal((await checkSite(root)).errors.length, 1);
});

test('a missing file is an error that names the file and the place', async (t) => {
  const r = await run(t, { 'content/a.json': { s01: { images: [{ file: 'data/s01/ni.jpg' }] } } });
  assert.equal(r.errors.length, 1);
  assert.match(texts(r.errors), /content\/a\.json s01\.images\[0\]\.file .*data\/s01\/ni\.jpg/);
});

test('a missing file used as an object key is an error', async (t) => {
  const r = await run(t, { 'content/a.json': { clouds: { 'data/s01/ni.bin': { points: 1 } } } });
  assert.match(texts(r.errors), /data\/s01\/ni\.bin/);
});

test('a path with a mistyped folder is an error', async (t) => {
  const r = await run(t, { 'content/a.json': { file: 'dta/s01/x.jpg' }, 'public/data/s01/x.jpg': 'x' });
  assert.equal(r.errors.length, 1);
});

test('a file name that differs only in letter case is an error', async (t) => {
  const r = await run(t, { 'content/a.json': { file: 'data/s01/X.jpg' }, 'public/data/s01/x.jpg': 'x' });
  assert.equal(r.errors.length, 1);
});

test('web addresses, plain text and local document names are not files of the site', async (t) => {
  const r = await run(t, { 'content/a.json': { u: 'https://example.org/a/b.html', n: 'Trak/oblak v razmerju 1:2.', source: 'NMVPP_besedila_v1.md' } });
  assert.deepEqual(r.errors, []);
});

test('a path that leaves the public folder is an error', async (t) => {
  const r = await run(t, { 'content/a.json': { file: 'data/../../package.json' }, 'public/data/x': 'x' });
  assert.equal(r.errors.length, 1);
});

test('files named in the source code are checked', async (t) => {
  const r = await run(t, { 'src/pages/story.ts': "const BIN = 'data/story/ni.bin';" });
  assert.match(texts(r.errors), /src\/pages\/story\.ts.*data\/story\/ni\.bin/);
});

test('files listed in a referenced JSON file are checked', async (t) => {
  const r = await run(t, {
    'content/a.json': { file: 'data/list.json' },
    'public/data/list.json': { tiles: [{ plan: 'data/ni.jpg' }] },
  });
  assert.equal(r.errors.length, 1);
  assert.match(texts(r.errors), /public\/data\/list\.json tiles\[0\]\.plan .*data\/ni\.jpg/);
});

test('broken JSON in a referenced file is an error', async (t) => {
  const r = await run(t, { 'content/a.json': { file: 'data/m.json' }, 'public/data/m.json': '{' });
  assert.equal(r.errors[0].file, 'public/data/m.json');
});

for (const [name, value] of Object.entries({
  'a _sl text without _en': { a_sl: 'Vrata' },
  'an _en text without _sl': { a_en: 'Door' },
  'an empty _en text': { a_sl: 'Vrata', a_en: ' ' },
  '_sl and _en lists of different length': { a_sl: ['ena', 'dve'], a_en: ['one'] },
  'an empty item in an _en list': { a_sl: ['ena'], a_en: [''] },
  'a place name without name_en': { location: { name: 'Klet', lat: 1, lon: 2 } },
  'an sl block without en': { sl: { title: 'Zajem' } },
  'a field missing in the en block': { sl: { title: 'Zajem', text: 'Opis' }, en: { title: 'Capture' } },
  'a table with fewer rows in the en block': { sl: { rows: [['a'], ['b']] }, en: { rows: [['a']] } },
})) {
  test(`${name} is one error`, async (t) => {
    const r = await run(t, { 'content/a.json': { x: value } });
    assert.equal(r.errors.length, 1, texts(r.errors));
  });
}

test('a pair that is empty in both languages is allowed', async (t) => {
  const r = await run(t, { 'content/a.json': { note_sl: '', note_en: '', url: { sl: null, en: null }, list_sl: [], list_en: [] } });
  assert.deepEqual(r.errors, []);
});

test('an interface text missing in one language is an error', async (t) => {
  const r = await run(t, { 'src/lib/i18n.ts': "export const T = { sl: { 'a': 'A', 'b': 'B' }, en: { 'a': 'A' } };" });
  assert.equal(r.errors.length, 1);
  assert.match(texts(r.errors), /src\/lib\/i18n\.ts b /);
});

test('[vnesi] and [preveri] give only warnings', async (t) => {
  const r = await run(t, { 'content/a.json': { time_sl: '[vnesi]', time_en: '[vnesi]', tools: 'ffmpeg [preveri]; COLMAP [preveri: v katerem koraku]' } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 4);
  assert.match(texts(r.warnings), /content\/a\.json tools .*\[preveri: v katerem koraku\]/);
});

test('a marker in the internal note of a file is not a warning', async (t) => {
  const r = await run(t, { 'content/a.json': { note: 'null shows a [vnesi] marker' } });
  assert.deepEqual(r.warnings, []);
});
