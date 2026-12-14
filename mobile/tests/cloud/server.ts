import { request } from 'node:http';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { CloudClient, type Runtime, type Vault, type Saved } from '../../src/cloud/client';

export function memoryVault() {
  let stored: Saved | null = null;
  const vault: Vault = { read: async () => stored, write: async data => { stored = data; } };
  return vault;
}
export const origin = 'https://wmind.example.test';
export const serverBinary = process.env.WMIND_TEST_GO_BIN;

export async function disposable(t: TestContext) {
  if (!serverBinary) throw Error('Set WMIND_TEST_GO_BIN to a local Go test executable.');
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const addr = socket.address();
  assert.ok(addr && typeof addr === 'object');
  const address = '127.0.0.1:' + addr.port;
  socket.close();
  await once(socket, 'close');
  const cwd = mkdtempSync(join(tmpdir(), 'wmind-cloud-'));
  const login = 'tester@example.test';
  const password = randomBytes(20).toString('hex') + 'X1!';
  const proc = spawn(resolve(serverBinary), [], { cwd, stdio: 'ignore', env: {
    NODE_ENV: 'test', WMIND_ADDR: address, WMIND_DB_DRIVER: 'sqlite', WMIND_SQLITE_PATH: join(cwd, 'data.db'),
    WMIND_STORAGE_DIR: join(cwd, 'uploads'), WMIND_AUTO_MIGRATE: 'true',
    WMIND_JWT_SECRET: randomBytes(32).toString('hex'), WMIND_ADMIN_EMAIL: login, WMIND_ADMIN_PASSWORD: password,
    WMIND_2FA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  } });
  t.after(async () => {
    if (proc.exitCode === null && proc.kill()) await once(proc, 'exit');
    rmSync(cwd, { recursive: true, force: true });
  });
  for (let i = 0; i < 120; i++) {
    if (proc.exitCode !== null) throw Error('Disposable test backend failed to start');
    try { await fetch('http://' + address + '/healthz'); break; } catch { await delay(60); }
  }
  const runtime: Runtime = {
    platform: 'Android', random: async size => new Uint8Array(randomBytes(size)),
    send: async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin, origin);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers['X-Wmind-Client'], 'mobile');
      if (url.pathname.startsWith('/api/v1/auth/login')) assert.ok(!init.body?.includes(password));
      // Test only: never contacts an external site or a configured production backend.
      // node:fetch always adds browser-only Sec-Fetch-* headers. Simulate a native HTTP client.
      return new Promise<Response>((ok, fail) => {
        const req = request('http://' + address + url.pathname + url.search,
          { headers: init.headers, method: init.method, signal: init.signal }, res => {
            const chunks: Buffer[] = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('error', fail);
            res.on('end', () => ok(new Response(res.statusCode === 204 ? null : Buffer.concat(chunks),
              { status: res.statusCode })));
          });
        req.on('error', fail);
        req.end(init.body);
      });
    },
  };
  const phone = (vault = memoryVault()) => new CloudClient(runtime, vault);
  return { runtime, phone, login, password, sqlitePath: join(cwd, 'data.db') };
}

export function totp(secret: string) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.replace(/=/g, '')].map(c => chars.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/[01]{8}/g) ?? []).map(x => parseInt(x, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const data = createHmac('sha1', key).update(counter).digest();
  return ((data.readUInt32BE(data[19] & 15) & 0x7fffffff) % 1000000).toString().padStart(6, '0');
}
