import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { maxBytes, newMap } from '../src/documents';
import { documentFile } from '../src/export/file';
import { exportStrings } from '../src/export/strings';

test('native destinations: cancellation, unique SAF copies, non-overwrite, truncated writes and exact share payloads', async () => {
  const doc = newMap('试验 / test');
  const source = documentFile(doc, doc.sheets[0].id, 'wmind', 'zh', 'all');
  const saved = new Map<string, Uint8Array>();
  let mode = 'cancel', available = true;
  const sent: Array<{ uri: string; mimeType?: string; UTI?: string }> = [];
  class File {
    uri: string;
    constructor(dir: Directory, name: string) { this.uri = dir.uri + '/' + name; }
    get size() { return saved.get(this.uri)?.length ?? 0; }
    create(options = { overwrite: false }) {
      assert.equal(options.overwrite, false);
      assert.equal(saved.has(this.uri), false);
      saved.set(this.uri, new Uint8Array());
    }
    async write(data: Uint8Array | string) {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      assert.equal(this.size, 0);
      // Expo SDK 58 performs File.write on the native IO dispatcher. The
      // previous synchronous fake hid the size-check/share race on devices.
      await new Promise<void>(resolve => setImmediate(resolve));
      if (mode === 'io-error') throw new Error('EIO');
      saved.set(this.uri, mode === 'truncate' ? bytes.slice(0, 2) : bytes);
    }
  }
  class Directory {
    uri: string;
    constructor(path: string, name: string) { this.uri = path + '/' + name; }
    create(options = { overwrite: false }) { assert.equal(options.overwrite, false); }
    static async pickDirectoryAsync() {
      if (mode === 'cancel') throw { code: 'ERR_PICKER_CANCELLED' };
      if (mode === 'denied') throw { code: 'ERR_PERMISSION' };
      return new Directory('content://documents', 'folder');
    }
    createFile(name: string, mime: string) {
      assert.equal(mime, source.mimeType);
      assert.match(name, /^试验 _ test-[A-Z0-9]{8}\.wmind$/);
      const result = new File(this, name);
      if (mode === 'collision') saved.set(result.uri, new Uint8Array([51, 52]));
      return result;
    }
  }
  const overrides = {
    'expo-document-picker': {},
    'expo-file-system': { File, Directory, Paths: { cache: 'file:///cache' } },
    'expo-sharing': {
      isAvailableAsync: async () => available,
      shareAsync: async (uri: string, options: object) => {
        assert.ok(saved.get(uri)?.length, 'only completed files reach the chooser');
        if (mode === 'chooser-error') throw new Error('Cannot launch chooser');
        sent.push({ uri, ...options });
      },
    },
  };
  for (const [key, exports] of Object.entries(overrides)) {
    const stub = new Module(key);
    stub.exports = exports;
    stub.loaded = true;
    require.cache[require.resolve(key)] = stub;
  }
  try {
    const { shareFile, saveCopy, shareCacheFile } = require('../src/export/native') as typeof import('../src/export/native');
    assert.equal(await saveCopy(source), false);
    assert.equal(saved.size, 0);
    for (mode of ['denied', 'collision', 'truncate', 'io-error']) {
      await assert.rejects(saveCopy(source), { reason: 'write' });
    }
    mode = 'ok';
    assert.equal(await saveCopy(source), true);
    assert.equal(await saveCopy(source), true);
    assert.equal([...saved.values()].filter(bytes => bytes === source.bytes).length, 2);
    available = false;
    await assert.rejects(shareFile(source, 'Export', false), { reason: 'unavailable' });
    available = true;
    await shareFile(source, 'Export', false);
    await shareFile(source, 'Export', false);
    assert.notEqual(sent[0].uri, sent[1].uri);
    assert.equal(sent[0].mimeType, 'application/x-wmind');
    assert.deepEqual(saved.get(sent[0].uri), source.bytes);
    await shareFile(documentFile(doc, doc.sheets[0].id, 'opml', 'en', 'current'), 'Export', true);
    assert.match(sent[2].uri, /\.opml$/);
    assert.equal(sent[2].UTI, undefined);
    assert.equal(sent[2].mimeType, undefined);

    // App → failed local save → Export first must remain available above the
    // local size limit, but must never bypass share-proof removal or short-write checks.
    const { share } = require('../src/files') as typeof import('../src/files');
    const root = doc.sheets[0].rootTopic;
    const path = '/uploads/file_1_0123456789abcdef0123456789abcdef.png';
    root.image = { width: 24, height: 24, src: path + '?access=proof&share=secret&other=value' };
    root.notes.plain = 'x'.repeat(maxBytes);
    await share(doc, 'en');
    const rescue = saved.get(sent[3].uri)!;
    assert.ok(rescue.byteLength > maxBytes);
    const recovered = JSON.parse(new TextDecoder().decode(rescue)).sheets[0].rootTopic;
    assert.equal(recovered.image.src, path + '?other=value');
    assert.equal(recovered.notes.plain.length, maxBytes);
    assert.match(root.image.src, /proof/);
    mode = 'truncate';
    await assert.rejects(share(doc), { reason: 'write' });
    assert.equal(sent.length, 4);

    for (mode of ['truncate', 'io-error']) {
      await assert.rejects(shareFile(source, 'Export', false), { reason: 'write' });
      await assert.rejects(shareCacheFile('image.png', new Uint8Array([1, 2, 3]), { mimeType: 'image/png' }), { reason: 'write' });
      assert.equal(sent.length, 4);
    }
    mode = 'chooser-error';
    await assert.rejects(shareFile(source, 'Export', false), { reason: 'shareDialog' });
    assert.equal(sent.length, 4);
    mode = 'ok';
    const attachment = new Uint8Array([1, 2, 3]);
    await shareCacheFile('attachment.bin', attachment, { mimeType: 'application/octet-stream' });
    assert.match(sent[4].uri, /\/attachment\.bin$/);
    assert.deepEqual(saved.get(sent[4].uri), attachment);

  } finally {
    for (const key of Object.keys(overrides)) delete require.cache[require.resolve(key)];
  }
});

test('English and Chinese export labels cover the same controls and errors', () => {
  assert.deepEqual(Object.keys(exportStrings.en).sort(), Object.keys(exportStrings.zh).sort());
  for (const key of Object.keys(exportStrings.en) as (keyof typeof exportStrings.en)[]) {
    assert.ok(exportStrings.en[key].trim());
    assert.ok(exportStrings.zh[key].trim());
    assert.doesNotMatch(exportStrings.en[key], /[\u4e00-\u9fff]/u);
  }
});
