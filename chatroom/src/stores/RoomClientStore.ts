'use client';

import { createStore } from 'zustand/vanilla';
import { persist, createJSONStorage } from 'zustand/middleware';

import type {
  ConnectionStatus,
  MediaSource,
  PeerInfo,
  PeerMedia,
  RoomChatMessage,
} from '@/stores/types';

type RoomClientStates = {
  camera: boolean;
  mic: boolean;
  screen: boolean;
  exitRoom: boolean;
  status: ConnectionStatus;
  roomID: string | null;
  selfID: string | null;
  displayName: string;
  isAdmin: boolean;
  peers: Record<string, PeerInfo>;
  joiningPeers: PeerInfo[];
  speaking: Record<string, number>;
  activeSpeakerID: string | null;
  blocked: Record<MediaSource, boolean>;
  mediaVersion: number;
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  peerStreams: Record<string, { camera: MediaStream | null; screen: MediaStream | null }>;
  messages: RoomChatMessage[];
  chatOpen: boolean;
  unreadChat: number;
  error: string | null;
};

type RoomClientActions = {
  patch: (partial: Partial<RoomClientStates>) => void;
  reset(): void;
  setConnection(status: ConnectionStatus): void;
  setSelf(info: {
    roomID: string;
    selfID?: string | null;
    displayName: string;
    isAdmin: boolean;
  }): void;
  setPeers(peers: PeerInfo[]): void;
  upsertPeer(peer: PeerInfo): void;
  removePeer(peerID: string): void;
  addJoiningPeer(peer: PeerInfo): void;
  removeJoiningPeer(peerID: string): void;
  setPeerMedia(peerID: string, media: PeerMedia): void;
  setSpeaking(volumes: { peerID: string; volume: number }[]): void;
  setActiveSpeaker(peerID: string | null): void;
  setCamera(camera: boolean): void;
  setMic(mic: boolean): void;
  setScreen(screen: boolean): void;
  setBlocked(source: MediaSource, blocked: boolean): void;
  setLocalStream(stream: MediaStream | null): void;
  setLocalScreenStream(stream: MediaStream | null): void;
  setPeerStreams(
    peerID: string,
    streams: { camera: MediaStream | null; screen: MediaStream | null } | null,
  ): void;
  bumpMedia(): void;
  addMessage(message: RoomChatMessage): void;
  setChatOpen: (open: boolean) => void;
  markChatRead(): void;
  doExitRoom(): void;
};

export type RoomClientStore = RoomClientStates & RoomClientActions;

const defaultInitStates: RoomClientStates = {
  camera: true,
  mic: true,
  screen: false,
  exitRoom: false,
  status: 'idle',
  roomID: null,
  selfID: null,
  displayName: '',
  isAdmin: false,
  peers: {},
  joiningPeers: [],
  speaking: {},
  activeSpeakerID: null,
  blocked: {
    audio: false,
    video: false,
    screensharing: false,
  },
  mediaVersion: 0,
  localStream: null,
  localScreenStream: null,
  peerStreams: {},
  messages: [],
  chatOpen: false,
  unreadChat: 0,
  error: null,
};

function freshStates(): RoomClientStates {
  return {
    ...defaultInitStates,
    blocked: { ...defaultInitStates.blocked },
    peers: {},
    joiningPeers: [],
    speaking: {},
    peerStreams: {},
    messages: [],
  };
}

export function createRoomClientStore(initStates: RoomClientStates = defaultInitStates) {
  return createStore<RoomClientStore>()(
    persist(
      (set) => ({
        ...initStates,
        patch: (partial) => {
          set(() => partial);
        },
        reset() {
          set((state) => ({
            ...freshStates(),
            camera: state.camera,
            mic: state.mic,
          }));
        },
        setConnection(status) {
          set({ status });
        },
        setSelf({ roomID, selfID, displayName, isAdmin }) {
          set((state) => ({
            roomID,
            selfID: selfID ?? state.selfID,
            displayName,
            isAdmin,
            exitRoom: false,
          }));
        },
        setPeers(peers) {
          set({
            peers: Object.fromEntries(peers.map((peer) => [peer.peerID, peer])),
          });
        },
        upsertPeer(peer) {
          set((state) => ({
            peers: { ...state.peers, [peer.peerID]: peer },
            joiningPeers: state.joiningPeers.filter((item) => item.peerID !== peer.peerID),
          }));
        },
        removePeer(peerID) {
          set((state) => {
            const next = { ...state.peers };
            delete next[peerID];
            const speaking = { ...state.speaking };
            delete speaking[peerID];
            return {
              peers: next,
              joiningPeers: state.joiningPeers.filter((item) => item.peerID !== peerID),
              speaking,
              activeSpeakerID: state.activeSpeakerID === peerID ? null : state.activeSpeakerID,
            };
          });
        },
        addJoiningPeer(peer) {
          set((state) => ({
            joiningPeers: [
              ...state.joiningPeers.filter((item) => item.peerID !== peer.peerID),
              peer,
            ],
          }));
        },
        removeJoiningPeer(peerID) {
          set((state) => ({
            joiningPeers: state.joiningPeers.filter((item) => item.peerID !== peerID),
          }));
        },
        setPeerMedia(peerID, media) {
          set((state) => {
            const peer = state.peers[peerID];
            if (!peer) {
              return {};
            }
            return {
              peers: {
                ...state.peers,
                [peerID]: { ...peer, media },
              },
            };
          });
        },
        setSpeaking(volumes) {
          set({
            speaking: Object.fromEntries(volumes.map(({ peerID, volume }) => [peerID, volume])),
          });
        },
        setActiveSpeaker(peerID) {
          set({ activeSpeakerID: peerID ?? null });
        },
        setCamera(camera) {
          set({ camera });
        },
        setMic(mic) {
          set({ mic });
        },
        setScreen(screen) {
          set({ screen });
        },
        setBlocked(source, blocked) {
          set((state) => ({
            blocked: { ...state.blocked, [source]: blocked },
          }));
        },
        setLocalStream(stream) {
          set({ localStream: stream });
        },
        setLocalScreenStream(stream) {
          set({ localScreenStream: stream });
        },
        setPeerStreams(peerID, streams) {
          set((state) => {
            const next = { ...state.peerStreams };
            if (streams) {
              next[peerID] = { ...streams };
            } else {
              delete next[peerID];
            }
            return { peerStreams: next };
          });
        },
        bumpMedia() {
          set((state) => ({ mediaVersion: state.mediaVersion + 1 }));
        },
        addMessage(message) {
          set((state) => ({
            messages: [...state.messages.slice(-199), message],
            unreadChat: message.self || state.chatOpen ? state.unreadChat : state.unreadChat + 1,
          }));
        },
        setChatOpen(open) {
          set(open ? { chatOpen: true, unreadChat: 0 } : { chatOpen: false });
        },
        markChatRead() {
          set({ unreadChat: 0 });
        },
        doExitRoom() {
          set({ exitRoom: true });
        },
      }),
      {
        name: 'room-state',
        storage: createJSONStorage(() => sessionStorage),
        partialize: (state) => ({
          camera: state.camera,
          mic: state.mic,
        }),
      },
    ),
  );
}
