'use client';

import { createStore } from 'zustand/vanilla';
import { persist, createJSONStorage } from 'zustand/middleware';

import type { Notification, NotificationType } from '@/stores/types';
import { randomString } from '@/utils/random';

type NotificationStates = {
  readonly queue: Notification[];
};

type NotificationActions = {
  show(msg: string, type: NotificationType, duration: number): string;
  success(msg: string, duration?: number): string;
  info(msg: string, duration?: number): string;
  warn(msg: string, duration?: number): string;
  error(msg: string, duration?: number): string;
  initTimeout(): void;
  setTimeout(notif: Notification): void;
  remove(id: string): void;
};

export type NotificationStore = NotificationStates & NotificationActions;

const defaultInitStates: NotificationStates = {
  queue: new Array(),
};

export function createNotificationStore(initStates: NotificationStates = defaultInitStates) {
  return createStore<NotificationStore>()(
    persist(
      (set, get) => ({
        ...initStates,
        show(msg, type, duration) {
          const id = randomString();
          const notif = {
            id,
            msg,
            type,
            duration,
          };
          set((state) => ({
            queue: [...state.queue, notif],
          }));
          get().setTimeout(notif);
          return id;
        },
        success(msg, duration = 3000) {
          return get().show(msg, 'success', duration);
        },
        info(msg, duration = 3000) {
          return get().show(msg, 'info', duration);
        },
        warn(msg, duration = 4000) {
          return get().show(msg, 'warning', duration);
        },
        error(msg, duration = 4000) {
          return get().show(msg, 'error', duration);
        },
        initTimeout() {
          for (const notif of get().queue) {
            get().setTimeout(notif);
          }
        },
        setTimeout(notif) {
          if (notif.duration > 0) {
            setTimeout(() => {
              get().remove(notif.id);
            }, notif.duration);
          }
        },
        remove(id) {
          set((state) => ({
            queue: state.queue.filter((v) => v.id !== id),
          }));
        },
      }),
      {
        name: 'notification-store',
        storage: createJSONStorage(() => sessionStorage),
      },
    ),
  );
}
