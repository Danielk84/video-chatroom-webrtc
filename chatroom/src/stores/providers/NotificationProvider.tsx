'use client';

import { useRef, useContext, createContext, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { createNotificationStore, type NotificationStore } from '@/stores/NotificationStore';

type NotificationAPI = ReturnType<typeof createNotificationStore>;

const NotificationContext = createContext<NotificationAPI | undefined>(undefined);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const storeRef = useRef<NotificationAPI | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createNotificationStore();
  }
  return (
    <NotificationContext.Provider value={storeRef.current}>{children}</NotificationContext.Provider>
  );
}

export function useNotificationAPI() {
  const ctx = useContext(NotificationContext);
  if (ctx === undefined) {
    throw new Error('invalid notification context');
  }
  return ctx;
}

export function useNotificationStore<T>(selector: (store: NotificationStore) => T) {
  const ctx = useNotificationAPI();
  return useStore(ctx, selector);
}
