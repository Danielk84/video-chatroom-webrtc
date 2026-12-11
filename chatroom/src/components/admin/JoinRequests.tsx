'use client';

import style from '@/components/admin/JoinRequests.module.css';
import { useRoomClient, useRoomClientStore } from '@/stores';

export default function JoinRequests() {
  const client = useRoomClient();
  const isAdmin = useRoomClientStore((s) => s.isAdmin);
  const joining = useRoomClientStore((s) => s.joiningPeers);

  if (!isAdmin || joining.length === 0) {
    return null;
  }

  return (
    <section className={style.panel} aria-live="polite">
      <header>
        <span className={style.pulse} aria-hidden="true" />
        <h2>Join requests</h2>
        <span className={style.count}>{joining.length}</span>
      </header>
      <ul>
        {joining.map((peer) => (
          <li key={peer.peerID}>
            <div className={style.identity}>
              <strong>{peer.displayName || 'Guest'}</strong>
              <small>{peer.device?.flag ?? 'unknown device'}</small>
            </div>
            <div className={style.actions}>
              <button
                type="button"
                className={style.reject}
                onClick={() => {
                  void client.rejectUser(peer.peerID).catch(() => undefined);
                }}
              >
                Reject
              </button>
              <button
                type="button"
                className={style.accept}
                onClick={() => {
                  void client.acceptUser(peer.peerID).catch(() => undefined);
                }}
              >
                Admit
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
