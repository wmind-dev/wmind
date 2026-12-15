import { fromByteArray, toByteArray } from 'base64-js';

// Rotating sessions and the optional last-used login are separate keychain entries.
// Neither the access JWT nor any second factor is persisted.
export type Identity = { server: string; uid: string; username: string };
export type Saved = Identity & { refreshToken: string };
type Active = Saved & { accessToken: string; expiresAt: number };
export interface Vault {
  read(): Promise<Saved | null>;
  write(value: Saved | null): Promise<void>;
}
export type LoginProfile = { server: string; identifier: string; uid: string; password?: string };
export interface LoginVault {
  read(): Promise<unknown>;
  write(value: LoginProfile | null): Promise<void>;
}
type LoginAttempt = Omit<LoginProfile, 'uid'> & { uid?: string };
type TransportResponse = Pick<Response, 'status' | 'headers' | 'arrayBuffer' | 'text'>;
export type Transport = (url: string, init: {
  method: string; headers: Record<string, string>; body?: string;
  credentials: 'omit'; redirect: 'error'; signal: AbortSignal;
}) => Promise<TransportResponse>;
type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type OAuthProvider = "google" | "linuxdo";
export type Runtime = { send: Transport; random: (length: number) => Promise<Uint8Array>; platform: string; oauthDigest?: (value: string) => Promise<string> };
export type ErrorCode = 'network' | 'protocol' | 'https' | 'secure' | 'reauth' | 'password' | 'loginFailed' |
  'badCode' | 'expired' | 'limit' | 'busy' | 'tooLarge' | 'missing' | 'changed' | 'wrongAccount' | 'serverError' |
  'cancelled' | 'aiUnavailable' | 'aiFailed' | 'imageFailed' | 'shareInvalid' | 'incompatible' | 'notSynced' | 'denied' | 'saveFailed' | 'unsupported';
export class CloudError extends Error {
  constructor(readonly code: ErrorCode, readonly status = 0) { super(code); }
}
export function ensure(condition: unknown, key: ErrorCode = 'protocol'): asserts condition {
  if (!condition) throw new CloudError(key);
}
export const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(v);
export const validSecret = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(v);

export function address(input: string) {
  const raw = input.trim();
  ensure(/^https:\/\//i.test(raw) && raw.length < 500 && !/[\s\\?#@%]/.test(raw), 'https');
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new CloudError('https'); }
  ensure(parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password
    && /^\/[A-Za-z0-9_./~-]*$/.test(parsed.pathname) && !raw.split('/').includes('..'), 'https');
  return parsed.origin + parsed.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
}

function loginProfile(raw: unknown): LoginProfile {
  ensure(object(raw) && typeof raw.server === 'string' && address(raw.server) === raw.server && validId(raw.uid)
    && typeof raw.identifier === 'string' && raw.identifier.trim() === raw.identifier && raw.identifier.length > 0
    && raw.identifier.length <= 500 && (raw.password === undefined || (typeof raw.password === 'string'
      && raw.password.length > 0 && new TextEncoder().encode(raw.password).length <= 72)), 'secure');
  return { server: raw.server, identifier: raw.identifier, uid: raw.uid,
    ...(raw.password === undefined ? {} : { password: raw.password }) };
}

function responseError(status: number, code: unknown) {
  if (code === 'AUTH_REFRESH_INVALID' || code === 'AUTH_ACCOUNT_DISABLED') return new CloudError('reauth', status);
  if (code === 'AUTH_INVALID_CREDENTIALS') return new CloudError('loginFailed', status);
  if (code === 'AUTH_2FA_INVALID') return new CloudError('badCode', status);
  if (code === 'AUTH_2FA_EXPIRED') return new CloudError('expired', status);
  if (code === 'AUTH_TOKEN_EXPIRED' || code === 'AUTH_TOKEN_INVALID') return new CloudError('reauth', status);
  if (code === 'AI_DISABLED' || code === 'AI_CONFIG_INVALID') return new CloudError('aiUnavailable', status);
  if (typeof code === 'string' && code.startsWith('AI_')) return new CloudError('aiFailed', status);
  if (status === 404) return new CloudError('missing', status);
  if (status === 409) return new CloudError('changed', status);
  if (status === 413 || code === 'DOCUMENT_TOO_LARGE') return new CloudError('tooLarge', status);
  if (status === 429) return new CloudError('limit', status);
  if (status === 403) return new CloudError('denied', status);
  if (code === 'VALIDATION_FAILED') return new CloudError('unsupported', status);
  return new CloudError('serverError', status);
}

const maxWire = 16 << 20;
const loginPath = '/api/v1/auth/';
async function wire(runtime: Runtime, server: string, path: string, method: Verb, body?: unknown, token?: string,
  binary = false, controller = new AbortController(), paginated = false): Promise<unknown> {
  const timer = setTimeout(() => controller.abort(), path === '/api/v1/ai/generate' ? 150000 : 25000);
  try {
    ensure(server === address(server) && (path.startsWith('/api/v1/') || path.startsWith('/uploads/')));
    const response = await runtime.send(server + path, {
      method, redirect: 'error', credentials: 'omit', signal: controller.signal,
      headers: { 'X-Wmind-Client': 'mobile', 'User-Agent': 'Wmind Mobile ' + runtime.platform,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const { status } = response;
    if (status === 204) return null;
    const ok = status >= 200 && status < 300;
    ensure(Number(response.headers.get('content-length') ?? 0) <= maxWire, 'tooLarge');
    if (binary && ok) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      ensure(bytes.length > 0 && bytes.length <= maxWire, 'imageFailed');
      return bytes;
    }
    const text = await response.text();
    ensure(text.length <= maxWire, 'tooLarge');
    let payload: unknown;
    try { payload = JSON.parse(text); } catch { throw new CloudError('serverError', status); }
    if (!ok) {
      throw responseError(status, object(payload) && object(payload.error) ? payload.error.code : null);
    }
    ensure(object(payload) && 'data' in payload);
    return paginated ? { data: payload.data, pagination: payload.pagination } : payload.data;
  } catch (e) {
    if (e instanceof CloudError) throw e;
    throw new CloudError('network');
  } finally { clearTimeout(timer); }
}

async function sealPassword(runtime: Runtime, challenge: unknown, password: string) {
  ensure(object(challenge) && validSecret(challenge.challengeId) && typeof challenge.expiresIn === 'number'
    && challenge.expiresIn > 0 && object(challenge.publicKey));
  const key = challenge.publicKey;
  ensure(key.kty === 'RSA' && key.alg === 'RSA-OAEP-256' && key.e === 'AQAB' && key.d === undefined
    && typeof key.n === 'string' && /^[a-zA-Z0-9_-]{342}$/.test(key.n));
  const n = toByteArray(key.n + '==');
  ensure(n.length === 256 && n[0] >= 128 && n[255] % 2 === 1);
  const plain = new TextEncoder().encode(password);
  ensure(plain.length > 0 && plain.length <= 72, 'password');
  try {
    // Lazy import: opening local files does not need the password crypto stack.
    const forge = require('node-forge') as typeof import('node-forge');
    const seed = await runtime.random(32);
    ensure(seed.length === 32);
    const modulus = new forge.jsbn.BigInteger(forge.util.bytesToHex(String.fromCharCode(...n)), 16);
    const pub = forge.pki.setRsaPublicKey(modulus, new forge.jsbn.BigInteger('10001', 16));
    const encrypted = pub.encrypt(String.fromCharCode(...plain), 'RSA-OAEP', {
      md: forge.md.sha256.create(), mgf1: { md: forge.md.sha256.create() },
      label: 'wmind/login/v1:' + challenge.challengeId, seed: String.fromCharCode(...seed),
    });
    return fromByteArray(Uint8Array.from(encrypted, ch => ch.charCodeAt(0)));
  } catch { throw new CloudError('secure'); }
  finally { plain.fill(0); }
}

export function savedIdentity(raw: unknown): Saved {
  ensure(object(raw) && typeof raw.server === 'string' && address(raw.server) === raw.server && validId(raw.uid)
    && typeof raw.username === 'string' && validSecret(raw.refreshToken), 'secure');
  return { server: raw.server, uid: raw.uid, username: raw.username, refreshToken: raw.refreshToken };
}
function session(server: string, data: unknown): Active {
  ensure(object(data) && object(data.user) && typeof data.accessToken === 'string' && data.accessToken.length > 0
    && typeof data.expiresIn === 'number' && data.expiresIn > 0 && validSecret(data.refreshToken)
    && validId(data.user.uid) && typeof data.user.username === 'string', 'incompatible');
  return { server, uid: data.user.uid, username: data.user.username, refreshToken: data.refreshToken,
    accessToken: data.accessToken, expiresAt: Date.now() + data.expiresIn * 1000 };
}

export class CloudClient {
  private active?: Active;
  private rotating?: Promise<void>;
  private pending?: { login: LoginAttempt; token: string; timer: ReturnType<typeof setTimeout> };
  private last?: Omit<LoginProfile, 'password'> & { hasPassword: boolean };
  private memoryError = false;
  private persisted = true;
  private epoch = 0;
  private changing = false;
  constructor(private runtime: Runtime, private vault: Vault, private changed: () => void = () => {},
    private logins?: LoginVault) {}

  // UI state never contains the stored password. A redacted hint is not a credential.
  loginHint() {
    if (!this.last) return;
    const { server, identifier, hasPassword } = this.last;
    return { server, identifier, hasPassword };
  }
  get loginMemoryError() { return this.memoryError; }
  private remember(value: LoginProfile) {
    const { server, identifier, uid } = value;
    this.last = { server, identifier, uid, hasPassword: !!value.password };
    this.memoryError = false;
  }
  private async saveLogin(value: LoginProfile) {
    if (!this.logins) return;
    try {
      const profile = loginProfile(value);
      await this.logins.write(profile);
      this.remember(profile);
    } catch {
      // Never let a failed optional write undo a valid refresh session, or
      // accidentally retain the previous account when the new one signs out.
      this.last = undefined;
      this.memoryError = true;
      await this.logins.write(null).catch(() => {});
    }
  }
  private async restoreLogin() {
    if (!this.logins) return;
    const active = this.identity();
    const fallback = active && { server: active.server, identifier: active.username, uid: active.uid };
    this.last = undefined;
    try {
      const raw = await this.logins.read();
      const profile = raw === null ? null : loginProfile(raw);
      if (profile && (!active || (profile.server === active.server && profile.uid === active.uid))) {
        this.remember(profile);
      } else if (fallback) await this.saveLogin(fallback); // v1 refresh-only installation
    } catch {
      if (fallback) this.remember(fallback);
      this.memoryError = true;
    }
  }
  private async dropPassword() {
    if (!this.last?.hasPassword) return;
    const { server, identifier, uid } = this.last;
    await this.saveLogin({ server, identifier, uid });
  }
  async forgetPassword() {
    return this.transition(async () => {
      ensure(!this.pending, 'busy');
      await this.dropPassword();
      ensure(!this.memoryError, 'secure');
    });
  }
  async forgetLogin() {
    return this.transition(async () => {
      ensure(!this.pending && !this.active, 'busy');
      try { await this.logins?.write(null); } catch { throw new CloudError('secure'); }
      this.last = undefined;
      this.memoryError = false;
    });
  }
  private async savedLogin(server: string, identifier: string) {
    ensure(this.last?.hasPassword && this.last.server === server && this.last.identifier === identifier, 'wrongAccount');
    let profile: LoginProfile;
    try { profile = loginProfile(await this.logins?.read()); } catch { throw new CloudError('secure'); }
    ensure(profile.server === server && profile.identifier === identifier && profile.uid === this.last.uid && profile.password,
      'wrongAccount');
    return profile;
  }

  identity(): Identity | undefined {
    if (!this.active) return;
    const { server, username, uid } = this.active;
    return { server, username, uid };
  }
  get generation() { return this.epoch; }
  isCurrent(generation: number) { return !!this.active && generation === this.epoch && !this.changing; }
  get verifying() { return !!this.pending; }
  private discardVerification() {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
  }
  cancelVerification() { this.discardVerification(); this.changed(); }

  // Only one credential transition may write the keychain at a time.
  private async transition<T>(fn: () => Promise<T>) {
    ensure(!this.changing, 'busy');
    this.changing = true;
    try { return await fn(); } finally { this.changing = false; this.changed(); }
  }
  async restore() {
    return this.transition(async () => {
      ensure(!this.active, 'busy');
      try {
        const value = await this.vault.read();
        if (value) {
          this.active = { ...savedIdentity(value), accessToken: '', expiresAt: 0 };
          this.epoch++;
        }
      } catch { throw new CloudError('secure'); }
      await this.restoreLogin();
    });
  }
  private async persist() {
    if (this.persisted || !this.active) return;
    const current: Active = this.active;
    try { await this.vault.write(savedIdentity(current)); }
    catch { throw new CloudError('secure'); }
    if (current === this.active) this.persisted = true;
  }
  private async accept(login: LoginAttempt, reply: unknown) {
    const { server } = login;
    const next = session(server, reply);
    this.discardVerification();
    if (login.uid && login.uid !== next.uid) {
      await this.dropPassword();
      void wire(this.runtime, server, loginPath + 'logout', 'POST', { refreshToken: next.refreshToken }).catch(() => {});
      throw new CloudError('wrongAccount');
    }
    this.active = next;
    this.epoch++;
    this.persisted = false;
    try { await this.persist(); }
    catch (e) {
      this.active = undefined;
      void wire(this.runtime, server, loginPath + 'logout', 'POST', { refreshToken: next.refreshToken }).catch(() => {});
      throw e;
    }
    await this.saveLogin({ ...login, uid: next.uid });
  }
  private oauth?: { server: string; verifier: string; id: string; url?: string; expiresAt: number };
  private oauthEpoch = 0;
  cancelOAuth() { this.oauthEpoch++; this.oauth = undefined; }
  async oauthProviders(url: string) {
    const server = address(url);
    return (await Promise.all((['google', 'linuxdo'] as const).map(async provider => {
      try {
        const value = await wire(this.runtime, server, loginPath + 'oauth/' + provider, 'GET');
        return object(value) && value.available === true && value.nativeAvailable === true ? provider : undefined;
      } catch { return undefined; }
    }))).filter((value): value is OAuthProvider => value !== undefined);
  }
  async beginOAuth(url: string, provider: OAuthProvider) {
    return this.transition(async () => {
      const digest = this.runtime.oauthDigest;
      ensure(!this.active && !this.pending && digest, 'denied');
      const server = address(url);
      const epoch = this.oauthEpoch;
      const attempt: NonNullable<CloudClient['oauth']> = { server, verifier: fromByteArray(await this.runtime.random(32)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'), id: '', expiresAt: 0 };
      ensure(epoch === this.oauthEpoch, 'cancelled');
      this.oauth = attempt;
      try {
        const result = await wire(this.runtime, server, loginPath + 'oauth/native/start', 'POST',
          { provider, platform: 'mobile', challenge: await digest(attempt.verifier) });
        ensure(this.oauth === attempt, 'cancelled');
        ensure(object(result) && typeof result.attemptId === 'string' && /^[A-Za-z0-9_-]{16,120}$/.test(result.attemptId)
          && typeof result.userCode === 'string' && /^[A-Z2-7]{8}$/.test(result.userCode) && result.expiresIn === 300
          && typeof result.authorizationUrl === 'string' && result.authorizationUrl.length <= 4096);
        const uri = new URL(result.authorizationUrl);
        const endpoint = server + loginPath + 'oauth/native/open';
        ensure(uri.origin + uri.pathname === endpoint && !uri.username && !uri.password && !uri.hash
          && uri.search === '?attempt=' + result.attemptId);
        attempt.id = result.attemptId;
        attempt.url = uri.href;
        attempt.expiresAt = Date.now() + result.expiresIn * 1000;
        return { userCode: result.userCode, expiresAt: attempt.expiresAt };
      } catch (e) { if (this.oauth === attempt) this.cancelOAuth(); throw e; }
    });
  }
  openOAuth(url: string) {
    const attempt = this.oauth;
    ensure(attempt?.url && attempt.server === address(url) && Date.now() < attempt.expiresAt, 'expired');
    return attempt.url;
  }
  async finishOAuth(url: string, code?: string): Promise<'pending' | 'mfa' | 'success'> {
    return this.transition(async () => {
      const attempt = this.oauth;
      ensure(!this.active && !this.pending && attempt?.id && attempt.server === address(url), 'denied');
      ensure(Date.now() < attempt.expiresAt, 'expired');
      const result = await wire(this.runtime, attempt.server, loginPath + 'oauth/native/exchange', 'POST',
        { attemptId: attempt.id, verifier: attempt.verifier, ...(code ? { code: code.trim() } : {}) });
      ensure(this.oauth === attempt, 'cancelled');
      ensure(object(result));
      if (result.status === 'pending' || result.status === 'mfa') return result.status;
      ensure(result.status === 'success');
      this.cancelOAuth();
      const next = session(attempt.server, result.session);
      await this.accept({ server: attempt.server, identifier: next.username }, result.session);
      return 'success';
    });
  }
  async login(url: string, identifier: string, password: string | undefined, rememberPassword = false) {
    return this.transition(async () => {
      ensure(!this.active, 'busy');
      this.cancelOAuth();
      this.discardVerification();
      const server = address(url);
      identifier = identifier.trim();
      ensure(identifier, 'loginFailed');
      const login: LoginAttempt = password === undefined ? await this.savedLogin(server, identifier)
        : { server, identifier, ...(rememberPassword ? { password } : {}) };
      password ??= login.password;
      ensure(password, 'loginFailed');
      if (!rememberPassword) delete login.password;
      const challenge = await wire(this.runtime, server, loginPath + 'login/challenge', 'POST', { identifier });
      ensure(object(challenge));
      const encryptedPassword = await sealPassword(this.runtime, challenge, password);
      const result = await wire(this.runtime, server, loginPath + 'login', 'POST', {
        identifier, challengeId: challenge.challengeId, encryptedPassword,
      });
      if (object(result) && result.twoFactorRequired === true) {
        ensure(typeof result.challengeToken === 'string' && result.challengeToken.length > 0);
        // Bound the lifetime of an opted-in password if verification is abandoned.
        this.pending = { login, token: result.challengeToken, timer: setTimeout(() => this.cancelVerification(), 300000) };
      } else await this.accept(login, result);
    });
  }
  async verify(code: string) {
    return this.transition(async () => {
      ensure(!this.active && this.pending, 'expired');
      const { login, token } = this.pending;
      try {
        const reply = await wire(this.runtime, login.server, loginPath + '2fa/verify', 'POST', { challengeToken: token, code: code.trim() });
        await this.accept(login, reply);
      } catch (e) {
        if (e instanceof CloudError && e.code === 'expired') this.discardVerification();
        throw e;
      }
    });
  }
  private async clear(revoked = true) {
    if (revoked) await this.dropPassword();
    try { await this.vault.write(null); } catch { throw new CloudError('secure'); }
    this.active = undefined;
    this.discardVerification();
    this.epoch++;
    this.changed();
  }
  async logout() {
    return this.transition(async () => {
      await this.rotating?.catch(() => {});
      const old = this.active;
      await this.clear(false);
      if (old) {
        try {
          await wire(this.runtime, old.server, loginPath + 'logout', 'POST', { refreshToken: old.refreshToken });
        } catch { return false; }
      }
      return true;
    });
  }
  private async rotate(rejected: Active) {
    if (this.rotating) return this.rotating;
    if (rejected !== this.active) return;
    ensure(!this.changing, 'busy');
    this.rotating = (async () => {
      try {
        const data = await wire(this.runtime, rejected.server, loginPath + 'refresh', 'POST', { refreshToken: rejected.refreshToken });
        const next = session(rejected.server, data);
        ensure(next.uid === rejected.uid, 'wrongAccount');
        this.active = next;
        this.persisted = false;
        await this.persist();
      } catch (e) {
        if (e instanceof CloudError && (e.code === 'reauth' || e.code === 'wrongAccount')) await this.clear();
        throw e;
      }
    })().finally(() => { this.rotating = undefined; });
    return this.rotating;
  }
  // Never interrupt a rotating token: the old refresh token could already be invalidated.
  private requests = new Set<AbortController>();
  private cancelled = new WeakSet<AbortController>();
  cancelRequests() {
    for (const request of this.requests) { this.cancelled.add(request); request.abort(); }
  }
  request(path: string, method: Verb = 'GET', body?: unknown, binary = false, signal?: AbortSignal) {
    return this.requestWithMode(path, method, body, binary, signal, false);
  }
  list(path: string, signal?: AbortSignal) {
    return this.requestWithMode(path, 'GET', undefined, false, signal, true);
  }
  private async requestWithMode(path: string, method: Verb, body: unknown, binary: boolean,
    signal: AbortSignal | undefined, paginated: boolean) {
    ensure(!signal?.aborted, 'cancelled');
    const controller = new AbortController();
    const stop = () => { this.cancelled.add(controller); controller.abort(); };
    signal?.addEventListener('abort', stop);
    this.requests.add(controller);
    try {
      const result = await this.authorized(controller, path, method, body, binary, paginated);
      ensure(!controller.signal.aborted, 'cancelled');
      return result;
    } catch (e) {
      if (this.cancelled.has(controller)) throw new CloudError('cancelled');
      throw e;
    } finally {
      this.requests.delete(controller);
      signal?.removeEventListener('abort', stop);
    }
  }
  private async authorized(controller: AbortController, path: string, method: Verb, body: unknown, binary: boolean, paginated: boolean): Promise<unknown> {
    ensure(!this.changing && this.active, 'reauth');
    const epoch = this.epoch;
    if (this.rotating) await this.rotating;
    if (!this.persisted) await this.persist();
    ensure(epoch === this.epoch && this.active && !this.changing, 'reauth');
    if (this.active.expiresAt <= Date.now() + 30000) await this.rotate(this.active);
    for (let attempt = 0; attempt < 2; attempt++) {
      ensure(epoch === this.epoch && this.active && !this.changing, 'reauth');
      const current: Active = this.active;
      try {
        ensure(!controller.signal.aborted, 'cancelled');
        const result = await wire(this.runtime, current.server, path, method, body, current.accessToken, binary, controller, paginated);
        ensure(epoch === this.epoch && !this.changing, 'reauth');
        return result;
      } catch (e) {
        if (!(e instanceof CloudError) || e.code !== 'reauth' || this.epoch !== epoch) throw e;
        if (e.status === 403 && !this.changing && !this.rotating && current === this.active) {
          await this.transition(() => this.clear());
        }
        if (attempt || e.status !== 401) throw e;
        await this.rotate(current);
      }
    }
    throw new CloudError('reauth');
  }
}
