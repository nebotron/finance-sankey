import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * View options (filters, sort order, date ranges) kept in localStorage so they survive
 * refreshes. These are UI preferences only; financial data lives in IndexedDB.
 */
const PREFIX = 'finance-sankey/ui/';

export function readPref<T>(key: string, fallback: T, validate?: (v: unknown) => v is T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw == null) return fallback;
    const v = JSON.parse(raw) as unknown;
    if (validate ? validate(v) : typeof v === typeof fallback && v !== null) return v as T;
  } catch {
    // Unavailable storage or corrupt JSON: fall back to the default.
  }
  return fallback;
}

export function writePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full or blocked (e.g. some private modes): the option just won't persist.
  }
}

/** Like useState, but the value is restored from and saved to localStorage under `key`. */
export function usePersistentState<T>(key: string, fallback: T, validate?: (v: unknown) => v is T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readPref(key, fallback, validate));
  useEffect(() => writePref(key, value), [key, value]);
  return [value, setValue];
}

export const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
