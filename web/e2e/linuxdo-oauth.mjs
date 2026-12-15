/** Chromium regression with synthetic responses. No provider request is ever dispatched. */
import assert from 'node:assert/strict';
import { BASE, launchBrowser, newPage } from './lib/harness.mjs';

const browser = await launchBrowser();
try {
  const { page } = await newPage(browser);
  let available = false;
  let googleAvailable = false;
  let startLocation = 'https://accounts.google.com/o/oauth2/v2/auth?state=fake';
  const calls = [];
  const attempted = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(BASE).origin) {
      attempted.push(url.origin + url.pathname);
      return route.fulfill({ status: 200, contentType: 'text/plain', body: 'Synthetic redirect target' });
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    calls.push(path);
    switch (path) {
      case '/auth/oauth/google': return route.fulfill({ json: { data: { available: googleAvailable } } });
      case '/auth/oauth/linuxdo': return route.fulfill({ json: { data: { available } } });
      case '/auth/oauth/linuxdo/start': return route.fulfill({ json: { data: { location: startLocation } } });
      case '/auth/oauth/linuxdo/verify': return route.fulfill({ status: 400, json: { error: { code: 'AUTH_2FA_INVALID', message: 'Synthetic bad code' } } });
      case '/auth/refresh': return route.fulfill({ status: 401, json: { error: { code: 'AUTH_UNAUTHORIZED', message: 'Signed out' } } });
      default: return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Fixture' } } });
    }
  });
  const linuxdo = page.getByRole('button', { name: /Linux DO/ });
  const google = page.getByRole('button', { name: /Google/ });
  const advice = page.getByText(/第一次用第三方账号登录|First time signing in with a third-party account/);
  const startup = page.waitForResponse(response => response.url().endsWith('/auth/oauth/google'));
  await page.goto(BASE + '/login?linuxdo=failed');
  await startup;
  await page.getByRole('alert').filter({ hasText: /Linux DO/ }).waitFor();
  assert.equal(await google.count(), 0);
  assert.equal(await linuxdo.count(), 0);
  assert.equal(await advice.count(), 0, 'disabled site must not advertise third-party sign-in');

  googleAvailable = true;
  await page.reload();
  await google.waitFor();
  await advice.waitFor();
  assert.equal(await linuxdo.count(), 0);

  available = true;
  await page.reload();
  await linuxdo.click();
  await page.waitForFunction(() => !!document.querySelector('[data-sonner-toast]'));
  assert.equal(attempted.length, 0, 'Linux DO must reject Google URL');
  startLocation = 'https://connect.linux.do/oauth2/authorize?state=fake';
  await Promise.all([page.waitForURL('https://connect.linux.do/oauth2/authorize?state=fake'), linuxdo.click()]);
  assert.deepEqual(attempted, ['https://connect.linux.do/oauth2/authorize']);

  await page.goto(BASE + '/login?linuxdo=failed');
  await page.getByRole('alert').filter({ hasText: /Linux DO/ }).waitFor();
  await advice.waitFor();

  await page.goto(BASE + '/login?linuxdo=mfa');
  const code = page.locator('input[autocomplete="one-time-code"]');
  await code.fill('123456');
  assert.equal(await linuxdo.count(), 0);
  assert.equal(await advice.count(), 0);
  const [verification] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/auth/oauth/linuxdo/verify')),
    page.locator('button[type=submit]').click(),
  ]);
  assert.equal(verification.status(), 400);
  assert.deepEqual(verification.request().postDataJSON(), { code: '123456' });
  assert.equal(calls.filter(path => path === '/auth/oauth/linuxdo/verify').length, 1);
  assert.ok(!calls.includes('/auth/oauth/google/verify'));
  assert.ok(!new URL(page.url()).searchParams.has('linuxdo'));

  await page.goto(BASE + '/login?google=mfa&linuxdo=mfa');
  await linuxdo.waitFor();
  assert.equal(await code.count(), 0);
  console.log('Linux DO mock Chromium: unavailable, origin isolation, official redirect, Linux DO MFA, ambiguous callback');
} finally { await browser.close(); }
