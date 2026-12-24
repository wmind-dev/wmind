import { createHash } from 'node:crypto';

/** Only a demo build emits Cloudflare Pages routing and security headers. */
export function demoPages() {
  let enabled = false;
  return {
    name: 'wmind-demo-pages',
    configResolved(config) {
      enabled = config.command === 'build' && config.env.VITE_WMIND_DEMO === '1';
    },
    generateBundle: { order: 'post', handler(_options, bundle) {
      if (!enabled) return;
      const html = bundle['index.html'];
      if (html?.type !== 'asset') throw new Error('Demo Pages requires index.html');
      // The existing pre-paint theme script is inline; allow its exact hash, not arbitrary scripts.
      const hashes = [...String(html.source).matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
        .map(match => match[1]).filter(script => script.trim())
        .map(script => "'sha256-" + createHash('sha256').update(script).digest('base64') + "'");
      const routes = ['/maps/*', '/templates', '/trash', '/login', '/register', '/account', '/shares', '/admin', '/admin/*', '/site-settings', '/s/*'];
      this.emitFile({ type: 'asset', fileName: '_redirects', source: routes.map(route => route + ' /index.html 200').join('\n') + '\n' });
      // Use a real 404 (rather than redirect every missing image/font/API to the app).
      this.emitFile({ type: 'asset', fileName: '404.html', source: '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Not found · Wmind</title><h1>Page not found</h1><p><a href="/">Wmind</a></p></html>' });
      this.emitFile({ type: 'asset', fileName: '_headers', source: [
        '/*',
        '  X-Content-Type-Options: nosniff',
        '  Referrer-Policy: no-referrer',
        '  Content-Security-Policy: default-src \'self\'; script-src \'self\' ' + hashes.join(' ') + '; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; font-src \'self\' data:; connect-src \'self\' data: blob:; worker-src \'self\' blob:; object-src \'none\'; base-uri \'none\'; frame-ancestors \'none\'',
      ].join('\n') + '\n' });
    } },
  };
}
