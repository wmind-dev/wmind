import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createEditorStore } from '@/editor/store/editor-store';
import { renameTopicCommand } from '@/editor/commands/topic';
import { walkSheet } from '@/editor/model/traverse';
import { darkTheme, themePreference, servicePreference, languageFor, savedLanguage, saveLanguage, palette } from '../src/appearance';
import { categoryName, importMap, newMap, templateName, templates } from '../src/documents';
import { strings } from '../src/strings';

test('follow the first supported locale, explicit choice overrides it, invalid or inaccessible settings are safe', () => {
  assert.equal(languageFor('system', ['zh-Hans-CN']), 'zh');
  assert.equal(languageFor('system', [null, 'ja', 'EN_GB', 'zh']), 'en');
  assert.equal(languageFor('system', ['ja', 'zh-Hant']), 'zh');
  assert.equal(languageFor('system', []), 'en');
  assert.equal(languageFor('zh', ['en']), 'zh');
  assert.equal(languageFor('en', ['zh']), 'en');
  const broken = { getItemSync() { throw Error('SQLITE_CANTOPEN'); }, setItemSync() { throw Error('SQLITE_FULL'); } };
  assert.equal(savedLanguage(broken), 'system');
  assert.equal(saveLanguage(broken, 'en'), false);
  assert.equal(savedLanguage({ ...broken, getItemSync: () => 'not-a-language' }), 'system');
  assert.equal(require('../app.json').expo.userInterfaceStyle, 'automatic');
});

test('preferences are independent of an open offline editing session, history and authored map colours', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)');
  const storage = {
    getItemSync(key: string) { return db.prepare('SELECT v FROM kv WHERE k=?').get(key)?.v as string ?? null; },
    setItemSync(key: string, value: string) { db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(key, value); },
  };
  const doc = newMap('Title', undefined, 'en');
  const store = createEditorStore({ doc });
  const node = doc.sheets[0].rootTopic.id;
  store.getState().select([node]);
  store.getState().dispatch(renameTopicCommand(node, '保留作者的文字'));
  const before = store.getState();
  for (const lang of ['zh', 'en', 'system'] as const) {
    assert.ok(saveLanguage(storage, lang));
    assert.equal(savedLanguage({ ...storage }), lang);
    for (const dark of [true, false]) assert.equal(palette(dark).dark, dark);
    assert.equal(store.getState(), before);
    assert.equal(store.getState().doc.sheets[0].rootTopic.title, '保留作者的文字');
  }
  store.getState().undo();
  assert.equal(store.getState().doc.sheets[0].rootTopic.title, 'Title');
  assert.deepEqual(store.getState().doc.theme, doc.theme);
  db.close();
});

test('both languages build real template topics, sheet titles, branch labels and localised import warnings', async () => {
  assert.equal(newMap('Blank', undefined, 'en').sheets[0].title, 'Canvas 1');
  assert.equal(newMap('空白', undefined, 'zh').sheets[0].title, '画布 1');
  for (const template of templates) {
    const english = templateName(template, 'en');
    assert.notEqual(english, templateName(template, 'zh'));
    assert.notEqual(categoryName(template.category, 'zh'), categoryName(template.category, 'en'));
    const sheet = newMap(english, template, 'en').sheets[0];
    const titles = [sheet.title, ...sheet.relationships.map(r => r.title)];
    walkSheet(sheet, t => { titles.push(t.title); });
    assert.doesNotMatch(titles.join(';'), /[\u3400-\u9fff]|templates\.|editor\.|\{\{/, template.uid);
    assert.match(newMap('same', template, 'zh').sheets[0].rootTopic.title, /[\u3400-\u9fff]/);
  }
  const input = new TextEncoder().encode('<map><node TEXT="用户数据"/></map>');
  const en = await importMap('a.mm', input, 'en');
  const zh = await importMap('a.mm', input, 'zh');
  assert.equal(en.document.sheets[0].rootTopic.title, '用户数据');
  assert.ok(en.warnings.length > 0);
  assert.doesNotMatch(en.warnings.join(' '), /[\u3400-\u9fff]|import\.warning/);
  assert.notDeepEqual(en.warnings, zh.warnings);
});

function contrast(one: string, two: string) {
  const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
    const c = parseInt(hex.slice(index * 2 + 1, index * 2 + 3), 16) / 255;
    return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  const a = luminance(one), b = luminance(two);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
test('text contrast in light/dark and opaque modes; shared templates and controls have matching languages', () => {
  for (const dark of [false, true]) {
    const c = palette(dark);
    assert.equal(palette(dark, true).glass, c.card);
    for (const bg of [c.page, c.card, c.tint, c.field, c.pressed]) {
      for (const fg of [c.ink, c.dim, c.accent, c.red]) assert.ok(contrast(fg, bg) >= 4.5, fg + ' on ' + bg);
    }
    assert.ok(contrast(c.brand, c.onAccent) >= 4.5);
  }
  assert.deepEqual(Object.keys(strings.zh).sort(), Object.keys(strings.en).sort());
  assert.ok(!Object.values(strings.en).some(v => !v.trim()));
  const home = readFileSync('src/Library.tsx', 'utf8');
  assert.match(readFileSync('src/LibraryHeader.tsx', 'utf8'), /assets\/icon\.png/);
  assert.ok(!home.includes('git-branch'));
  for (const id of ['home-new', 'home-import', 'MySharesButton']) assert.ok(home.includes(id));
  assert.ok(!home.includes('language-settings') && !home.includes('LanguagePicker'));
  const settings = readFileSync('src/UpdateChip.tsx', 'utf8');
  for (const id of ['language-settings', 'settings-ai', 'settings-update', 'settings-update-dot']) assert.ok(settings.includes(id));
});

test('theme and preferred AI service survive relaunch independently of language and secret storage', () => {
  const settings = new Map<string, string>();
  const storage = { getItemSync: (k: string) => settings.get(k) ?? null,
    setItemSync: (k: string, value: string) => { settings.set(k, value); } };
  assert.equal(themePreference.read(storage), 'system');
  assert.equal(servicePreference.read(storage), 'server');
  assert.equal(darkTheme('system', 'dark'), true);
  assert.equal(darkTheme('system', null), false);
  assert.equal(darkTheme('light', 'dark'), false);
  assert.equal(darkTheme('dark', 'light'), true);
  assert.ok(themePreference.write(storage, 'light'));
  assert.ok(servicePreference.write(storage, 'local'));
  assert.ok(saveLanguage(storage, 'zh'));
  assert.equal(themePreference.read({ ...storage }), 'light');
  assert.equal(servicePreference.read({ ...storage }), 'local');
  assert.deepEqual([...settings.values()], ['light', 'local', 'zh']);
  const bad = { getItemSync: () => 'invalid', setItemSync: () => { throw Error('readonly'); } };
  assert.equal(themePreference.read(bad), 'system');
  assert.equal(servicePreference.read(bad), 'server');
  assert.equal(servicePreference.write(bad, 'local'), false);
  assert.equal(themePreference.write(bad, 'light'), false);
});
