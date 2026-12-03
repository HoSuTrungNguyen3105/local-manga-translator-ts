import { useSyncExternalStore } from 'react';
import type { ClientPage } from '../types';

/**
 * In-memory page store (nothing is written to a server or database).
 * Pages disappear when the tab is closed – use "Tải tất cả (ZIP)" to keep them.
 */
let pages = new Map<string, ClientPage>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const store = {
  get: (id: string) => pages.get(id),
  all: () => [...pages.values()],
  set(page: ClientPage) {
    pages = new Map(pages).set(page.pageId, page);
    emit();
  },
  patch(id: string, patch: Partial<ClientPage>) {
    const old = pages.get(id);
    if (!old) return;
    pages = new Map(pages).set(id, { ...old, ...patch, updatedAt: Date.now() });
    emit();
  },
  remove(id: string) {
    pages = new Map(pages);
    pages.delete(id);
    emit();
  },
  clear() {
    pages = new Map();
    emit();
  },
};

export function usePages(): Map<string, ClientPage> {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => pages,
  );
}
