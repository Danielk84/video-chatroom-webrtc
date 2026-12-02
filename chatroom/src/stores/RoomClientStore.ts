import { createStore } from 'zustand/vanilla';
import { persist, createJSONStorage } from 'zustand/middleware';

type RoomClientStates = {
  camera: boolean;
  mic: boolean;
  exitRoom: boolean;
};

type RoomClientActions = {
  chageCameraState(): void;
  chageMicState(): void;
  doExitRoom(): void;
};

export type RoomClientStore = RoomClientStates & RoomClientActions;

const defaultInitStates: RoomClientStates = {
  camera: true,
  mic: true,
  exitRoom: false,
};

export function createRoomClientStore(initStates: RoomClientStates = defaultInitStates) {
  return createStore<RoomClientStore>()(
    persist(
      (set) => ({
        ...initStates,
        chageCameraState() {
          set((state) => ({
            camera: !state.camera,
          }));
        },
        chageMicState() {
          set((state) => ({
            mic: !state.mic,
          }));
        },
        doExitRoom() {
          set(() => ({
            exitRoom: true,
          }));
        },
      }),
      {
        name: 'room-state',
        storage: createJSONStorage(() => sessionStorage),
      },
    ),
  );
}
