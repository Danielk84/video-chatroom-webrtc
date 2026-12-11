'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import style from '@/app/page.module.css';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeRoomID(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  try {
    if (trimmed.includes('://') || trimmed.startsWith('/')) {
      const url = new URL(trimmed, 'https://room.local');
      return url.searchParams.get('room') ?? url.pathname.split('/').filter(Boolean).pop() ?? '';
    }
  } catch {
    return trimmed;
  }
  return trimmed;
}

export default function Home() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [roomID, setRoomID] = useState('');
  const [camera, setCamera] = useState(true);
  const [mic, setMic] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const stored = sessionStorage.getItem('display-name');
    if (stored) {
      setName(stored);
    }
    const query = new URLSearchParams(window.location.search);
    const sharedRoom = query.get('room');
    if (sharedRoom) {
      setRoomID(sharedRoom);
    }
  }, []);

  function go(mode: 'create' | 'join') {
    const displayName = name.trim();
    if (displayName.length < 2) {
      setError('Please enter a display name with at least 2 characters.');
      return;
    }
    if (displayName.length > 64) {
      setError('Display name is too long.');
      return;
    }
    const room = normalizeRoomID(roomID);
    if (mode === 'join' && !UUID_RE.test(room)) {
      setError('Please enter a valid room link or room ID.');
      return;
    }
    setError('');
    sessionStorage.setItem('display-name', displayName);
    const params = new URLSearchParams({
      mode,
      name: displayName,
      mic: mic ? '1' : '0',
      camera: camera ? '1' : '0',
    });
    if (mode === 'join') {
      params.set('room', room);
    }
    router.push(`/room?${params.toString()}`);
  }

  return (
    <main className={style.page}>
      <div className={style.backdrop} aria-hidden="true" />
      <header className={style.header}>
        <div className={style.brand}>
          <span className={style.brandMark} aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <div>
            <strong>Nordroom</strong>
            <small>peer-to-peer video rooms</small>
          </div>
        </div>
        <span className={style.status}>
          <i aria-hidden="true" />
          mediasoup SFU
        </span>
      </header>

      <section className={style.hero}>
        <p className={style.kicker}>Calm, focused conversations</p>
        <h1>
          Meet without the
          <br />
          <span>noise.</span>
        </h1>
        <p className={style.lede}>
          A small video room built on WebRTC and mediasoup. Create a room in one click, share the
          link, and approve who joins.
        </p>
      </section>

      <section className={style.cards}>
        <form
          className={style.card}
          onSubmit={(event) => {
            event.preventDefault();
            go('create');
          }}
        >
          <div className={style.cardHeading}>
            <span className={style.cardIndex}>01</span>
            <div>
              <h2>Create a room</h2>
              <p>You become the host and control who may join.</p>
            </div>
          </div>
          <label className={style.field}>
            <span>Your display name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={64}
              placeholder="e.g. Ada Lovelace"
              autoComplete="name"
            />
          </label>
          <div className={style.toggles}>
            <label className={style.toggle}>
              <input
                type="checkbox"
                checked={mic}
                onChange={(event) => setMic(event.target.checked)}
              />
              <span>Microphone</span>
            </label>
            <label className={style.toggle}>
              <input
                type="checkbox"
                checked={camera}
                onChange={(event) => setCamera(event.target.checked)}
              />
              <span>Camera</span>
            </label>
          </div>
          <button type="submit" className={style.primary}>
            Create room
            <span aria-hidden="true">→</span>
          </button>
        </form>

        <form
          className={style.card}
          onSubmit={(event) => {
            event.preventDefault();
            go('join');
          }}
        >
          <div className={style.cardHeading}>
            <span className={style.cardIndex}>02</span>
            <div>
              <h2>Join a room</h2>
              <p>Paste the room link or ID you received from the host.</p>
            </div>
          </div>
          <label className={style.field}>
            <span>Room link or ID</span>
            <input
              value={roomID}
              onChange={(event) => setRoomID(event.target.value)}
              placeholder="Room ID: XXXX-XXXX-XXXX-XXXX"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label className={style.field}>
            <span>Your display name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={64}
              placeholder="e.g. Grace Hopper"
              autoComplete="name"
            />
          </label>
          <button type="submit" className={style.secondary}>
            Ask to join
          </button>
        </form>
      </section>

      {error && (
        <p className={style.error} role="alert">
          {error}
        </p>
      )}

      <footer className={style.footer}>
        <span>No accounts. No recordings.</span>
        <span>WebRTC · mediasoup · Socket.IO</span>
      </footer>
    </main>
  );
}
