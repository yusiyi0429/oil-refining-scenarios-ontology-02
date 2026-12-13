// Light or dark: the stored choice, else the system setting. index.html sets data-theme before the first
// paint with the same rule; this module keeps it in step and tells React when it changes.
import { useSyncExternalStore } from 'react';

export type Scheme = 'light' | 'dark';

const KEY = 'theme';
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function stored(): Scheme | undefined {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : undefined;
  } catch {
    return undefined; // storage blocked: follow the system
  }
}

export function scheme(): Scheme {
  return stored() ?? (system.matches ? 'dark' : 'light');
}

function apply(): void {
  document.documentElement.dataset['theme'] = scheme();
  for (const l of listeners) l();
}
system.addEventListener('change', apply);
document.documentElement.dataset['theme'] ??= scheme();

export function setScheme(s: Scheme): void {
  try {
    localStorage.setItem(KEY, s);
  } catch {
    // not persisted; still applies to this page
  }
  document.documentElement.dataset['theme'] = s;
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useScheme(): Scheme {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light');
}
