import {trustedService} from '../shared/manifest.mjs';

// Only account and community traffic may leave the bundled API. Catalog, bootstrap,
// publisher credentials and installation permissions stay local to the launcher.
export function communityOrigin(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 255 || !/^https:\/\/[a-z0-9.-]+\/?$/i.test(value)) {
    throw Error('Enter an HTTPS server name without a path, port or credentials.');
  }
  const origin = trustedService(value);
  const host = new URL(origin).hostname;
  if (host === 'localhost' || host.endsWith('.localhost') || /^[0-9.]+$/.test(host)) {
    throw Error('Use the public hostname of your trusted community server.');
  }
  return origin;
}
export function apiOrigin(route, local, community) {
  if (route === '/api/apps') return local;
  if (typeof route !== 'string' ||
      !/^\/api\/(?:auth\/(?:me|login|signup|logout)|community(?:\/(?:profile|join|betas|redeem|betas\/[a-f0-9]{32}\/remove|reviews\/[a-z0-9][a-z0-9-]{1,63}))?)$/.test(route)) {
    throw Error('Unsupported API route.');
  }
  return community || local;
}
