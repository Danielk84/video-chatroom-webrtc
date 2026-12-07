'use client';

import { useRef, createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';

import RoomClient from '@/app/room/RoomClient';
import { createRoomClientStore, type RoomClientStore } from '@/stores/RoomClientStore';
import { useNotificationAPI } from '@/stores/providers/NotificationProvider';

type RoomClientAPI = ReturnType<typeof createRoomClientStore>;

type RoomClientContextValue = {
  store: RoomClientAPI;
  client: RoomClient;
};

const RoomClientContext = createContext<RoomClientContextValue | undefined>(undefined);

export function RoomClientProvider({ children }: { children: ReactNode }) {
  const notifications = useNotificationAPI();
  const ref = useRef<RoomClientContextValue | null>(null);
  if (ref.current === null) {
    const store = createRoomClientStore();
    ref.current = {
      store,
      client: new RoomClient(store, notifications.getState()),
    };
  }
  return <RoomClientContext.Provider value={ref.current}>{children}</RoomClientContext.Provider>;
}

function useRoomClientContext(): RoomClientContextValue {
  const ctx = useContext(RoomClientContext);
  if (ctx === undefined) {
    throw new Error('invalid room client context');
  }
  return ctx;
}

export function useRoomClientStore<T>(selector: (store: RoomClientStore) => T) {
  const ctx = useRoomClientContext();
  return useStore(ctx.store, selector);
}

export function useRoomClient(): RoomClient {
  return useRoomClientContext().client;
}

export function useRoomClientStoreApi(): RoomClientAPI {
  return useRoomClientContext().store;
}
