'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

import style from '@/app/room/page.module.css';
import ControlBar from '@/components/control-bar/ControlBar';
import ChatPanel from '@/components/chat/ChatPanel';
import JoinRequests from '@/components/admin/JoinRequests';
import RoomStage from '@/components/room/RoomStage';
import { useRoomClient, useRoomClientStore } from '@/stores';
import type { ConnectOptions } from '@/lib/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readConnectOptions(): ConnectOptions {
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room')?.trim() || undefined;
  const requestedMode = params.get('mode');
  const storedName = sessionStorage.getItem('display-name') ?? '';
  const displayName = (params.get('name') || storedName).trim().slice(0, 64) || 'Guest';
  const mode: ConnectOptions['mode'] =
    requestedMode === 'join' || (!requestedMode && room) ? 'join' : 'create';
  return {
    mode,
    roomID: mode === 'join' && room && UUID_RE.test(room) ? room : undefined,
    displayName,
  };
}

export default function Page() {
  const router = useRouter();
  const client = useRoomClient();
  const roomClientStore = useRoomClientStore((s) => s);
  const optionsRef = useRef<ConnectOptions | null>(null);
  const startedRef = useRef(false);
  const start = useCallback(
    (options: ConnectOptions) => {
      optionsRef.current = options;
      if (!options.roomID && options.mode === 'join') {
        roomClientStore.patch({
          status: 'error',
          error: 'The room link is invalid or incomplete.',
        });
        return;
      }
      void client.connect(options);
    },
    [client, roomClientStore],
  );
  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    startedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const mic = params.get('mic') !== '0';
    const camera = params.get('camera') !== '0';
    const options = readConnectOptions();
    roomClientStore.patch({
      camera,
      mic,
      status: 'connecting',
      error: null,
      exitRoom: false,
    });
    const timer = setTimeout(() => {
      start(options);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      startedRef.current = false;
    };
  }, [start, roomClientStore]);
  useEffect(() => {
    return () => {
      client.disconnect();
    };
  }, [client]);
  useEffect(() => {
    if (!roomClientStore.exitRoom) {
      return;
    }
    roomClientStore.patch({ exitRoom: false });
    router.replace('/');
  }, [roomClientStore.exitRoom, router, roomClientStore]);
  const retry = useCallback(() => {
    if (optionsRef.current) {
      start(optionsRef.current);
    }
  }, [start]);
  const busy =
    roomClientStore.status === 'idle' ||
    roomClientStore.status === 'connecting' ||
    roomClientStore.status === 'waiting';
  return (
    <main className={style.page}>
      <header className={style.topbar}>
        <div className={style.brand}>
          <span className={style.brandMark} aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <strong>Nordroom</strong>
        </div>
        <div className={style.roomMeta}>
          {roomClientStore.roomID && (
            <code title={roomClientStore.roomID} className={style.roomID}>
              {roomClientStore.roomID}
            </code>
          )}
          <span className={style.mode}>{roomClientStore.isAdmin ? 'host' : 'guest'}</span>
        </div>
      </header>
      <div className={style.workspace}>
        <RoomStage />
        {roomClientStore.chatOpen && (
          <div className={style.chat}>
            <ChatPanel />
          </div>
        )}
      </div>
      <JoinRequests />
      <ControlBar />
      {busy && (
        <div className={style.overlay} aria-live="polite">
          <div className={style.overlayCard}>
            <span className={style.spinner} aria-hidden="true" />
            <h1>
              {roomClientStore.status === 'waiting'
                ? 'Waiting for the host'
                : 'Setting up your room'}
            </h1>
            <p>
              {roomClientStore.status === 'waiting'
                ? 'The host has been notified and will admit you shortly.'
                : 'Connecting to the signaling server and preparing your media.'}
            </p>
          </div>
        </div>
      )}
      {roomClientStore.status === 'error' && (
        <div className={style.overlay} role="alert">
          <div className={style.overlayCard}>
            <h1>Could not join the room</h1>
            <p>{roomClientStore.error ?? 'An unexpected error happened.'}</p>
            <div className={style.overlayActions}>
              <button type="button" className={style.primary} onClick={retry}>
                Try again
              </button>
              <button type="button" className={style.secondary} onClick={() => router.push('/')}>
                Back to home
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
