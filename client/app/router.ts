import { useSyncExternalStore } from 'react';

/*
 * Paths: /            home
 *        /r/ABCD      invite link: join room ABCD (the room screens follow the room phase from there)
 *        /practice    solo practice
 *        /settings    keys, handling, theme, language
 */

export type Route = { name: 'home' } | { name: 'join'; code: string } | { name: 'practice' } | { name: 'settings' };

export function parseRoute(path: string): Route {
  const m = /^\/r\/([A-Za-z0-9]{4})\/?$/.exec(path);
  if (m) return { name: 'join', code: m[1].toUpperCase() };
  if (path === '/practice') return { name: 'practice' };
  if (path === '/settings') return { name: 'settings' };
  return { name: 'home' };
}

export function routePath(r: Route): string {
  switch (r.name) {
    case 'home':
      return '/';
    case 'join':
      return `/r/${r.code}`;
    default:
      return `/${r.name}`;
  }
}

const listeners = new Set<() => void>();
if (typeof window !== 'undefined') window.addEventListener('popstate', () => listeners.forEach((l) => l()));

export function navigate(r: Route, replace = false): void {
  const path = routePath(r);
  if (location.pathname === path) return;
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  listeners.forEach((l) => l());
}

export function useRoute(): Route {
  const path = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => location.pathname,
    () => '/',
  );
  return parseRoute(path);
}

/** The invite link for a room: this page's origin, or the host's LAN address when opened on localhost. */
export function inviteUrl(code: string, lanUrls: string[]): string {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const base = local && lanUrls.length > 0 ? lanUrls[0] : location.origin;
  return `${base}/r/${code}`;
}
