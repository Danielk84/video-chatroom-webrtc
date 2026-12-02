'use client';

import { useRef, createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { createRoomClientStore, type RoomClientStore } from '@/stores/RoomClientStore';

type RoomClientStoreAPI = ReturnType<typeof createRoomClientStore>;

const RoomClientStoreContext = createContext<RoomClientStoreAPI | undefined>(undefined);

export function RoomClientProvider({ children }: { children: ReactNode }) {
  const storeRef = useRef<RoomClientStoreAPI>(null);
  if (storeRef.current === null) {
    storeRef.current = createRoomClientStore();
  }
  return (
    <RoomClientStoreContext.Provider value={storeRef.current}>
      {children}
    </RoomClientStoreContext.Provider>
  );
}

export function useRoomClientStore<T>(selector: (store: RoomClientStore) => T) {
  const ctx = useContext(RoomClientStoreContext);
  if (ctx === undefined) {
    throw new Error('invalid room client context');
  }
  return useStore(ctx, selector);
}
