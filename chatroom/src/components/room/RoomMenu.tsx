'use client';

import { useState } from 'react';

import style from '@/components/room/RoomMenu.module.css';
import FloatingBox from '@/components/floating/FloatingBox';
import { useNotificationStore, useRoomClient, useRoomClientStore } from '@/stores';

export default function RoomMenu({ onClose }: { onClose: () => void }) {
  const client = useRoomClient();
  const roomID = useRoomClientStore((s) => s.roomID);
  const displayName = useRoomClientStore((s) => s.displayName);
  const isAdmin = useRoomClientStore((s) => s.isAdmin);
  const peers = useRoomClientStore((s) => s.peers);
  const chatOpen = useRoomClientStore((s) => s.chatOpen);
  const setChatOpen = useRoomClientStore((s) => s.setChatOpen);
  const notifications = useNotificationStore((s) => s);
  const [name, setName] = useState(displayName);
  const [copied, setCopied] = useState(false);

  const peerList = Object.values(peers);
  const shareLink =
    roomID && typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${encodeURIComponent(roomID)}`
      : '';

  async function copyRoom() {
    if (!roomID) {
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('the clipboard is not available in this browser');
      }
      await navigator.clipboard.writeText(shareLink || roomID);
      setCopied(true);
      notifications.success('Room link copied');
      setTimeout(() => setCopied(false), 1600);
    } catch (error) {
      setCopied(false);
      notifications.warn(
        `Could not copy the link: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  return (
    <FloatingBox onDelete={onClose}>
      <div className={style.menu}>
        <section className={style.section}>
          <h2>Room</h2>
          <div className={style.roomRow}>
            <code>{roomID ?? '—'}</code>
            <button type="button" onClick={() => void copyRoom()} className={style.copy}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <p className={style.hint}>Share the link so guests can request to join.</p>
        </section>

        <section className={style.section}>
          <h2>Display name</h2>
          <form
            className={style.nameForm}
            onSubmit={(event) => {
              event.preventDefault();
              const value = name.trim();
              if (!value) {
                notifications.warn('Display name cannot be empty');
                return;
              }
              client.changeDisplayName(value);
              setName(value);
              notifications.success('Display name updated');
            }}
          >
            <input
              value={name}
              maxLength={64}
              onChange={(event) => setName(event.target.value)}
              aria-label="display name"
            />
            <button type="submit">Save</button>
          </form>
        </section>

        <section className={style.section}>
          <h2>Workspace</h2>
          <button
            type="button"
            className={style.wideButton}
            onClick={() => {
              setChatOpen(!chatOpen);
              onClose();
            }}
          >
            {chatOpen ? 'Hide chat' : 'Show chat'}
          </button>
        </section>

        {isAdmin && (
          <section className={style.section}>
            <div className={style.sectionHead}>
              <h2>Participants</h2>
              <span>{peerList.length}</span>
            </div>
            {peerList.length === 0 && <p className={style.hint}>No one else has joined yet.</p>}
            <ul className={style.peers}>
              {peerList.map((peer) => (
                <li key={peer.peerID}>
                  <div className={style.peerIdentity}>
                    <strong>{peer.displayName}</strong>
                    <small>
                      {peer.media.audio ? 'mic on' : 'muted'} ·{' '}
                      {peer.media.video ? 'camera on' : 'camera off'}
                    </small>
                  </div>
                  <div className={style.peerActions}>
                    <button
                      type="button"
                      title={peer.media.audio ? 'Mute microphone' : 'Allow microphone'}
                      onClick={() => {
                        void client
                          .setUserMedia(peer.peerID, 'audio', !peer.media.audio)
                          .catch(() => undefined);
                      }}
                    >
                      {peer.media.audio ? 'Mute' : 'Unmute'}
                    </button>
                    <button
                      type="button"
                      title={peer.media.video ? 'Disable camera' : 'Allow camera'}
                      onClick={() => {
                        void client
                          .setUserMedia(peer.peerID, 'video', !peer.media.video)
                          .catch(() => undefined);
                      }}
                    >
                      {peer.media.video ? 'Cam off' : 'Cam on'}
                    </button>
                    <button
                      type="button"
                      title={
                        peer.media.screensharing ? 'Stop screen sharing' : 'Allow screen sharing'
                      }
                      onClick={() => {
                        void client
                          .setUserMedia(peer.peerID, 'screensharing', !peer.media.screensharing)
                          .catch(() => undefined);
                      }}
                    >
                      {peer.media.screensharing ? 'Share off' : 'Share on'}
                    </button>
                    <button
                      type="button"
                      className={style.danger}
                      onClick={() => {
                        void client.kickUser(peer.peerID).catch(() => undefined);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={style.footer}>
          {isAdmin && (
            <button
              type="button"
              className={style.dangerWide}
              onClick={() => {
                void client.endRoom().catch(() => undefined);
              }}
            >
              End room for everyone
            </button>
          )}
          <button
            type="button"
            className={style.leave}
            onClick={() => {
              client.leave();
            }}
          >
            Leave room
          </button>
        </section>
      </div>
    </FloatingBox>
  );
}
