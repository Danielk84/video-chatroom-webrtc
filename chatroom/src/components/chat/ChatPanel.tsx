'use client';

import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';

import style from '@/components/chat/ChatPanel.module.css';
import { useRoomClient, useRoomClientStore } from '@/stores';

function formatTime(at: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
}

export default function ChatPanel() {
  const client = useRoomClient();
  const messages = useRoomClientStore((s) => s.messages);
  const displayName = useRoomClientStore((s) => s.displayName);
  const setChatOpen = useRoomClientStore((s) => s.setChatOpen);
  const [text, setText] = useState('');
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages]);

  function submit() {
    if (!text.trim()) {
      return;
    }
    client.sendChat(text);
    setText('');
  }

  return (
    <aside className={style.panel}>
      <header className={style.header}>
        <div>
          <h2>Room chat</h2>
          <p>Messages are not stored after you leave.</p>
        </div>
        <button
          type="button"
          className={style.close}
          onClick={() => setChatOpen(false)}
          aria-label="close chat"
        >
          ×
        </button>
      </header>

      <ul className={style.messages} ref={listRef}>
        {messages.length === 0 && (
          <li className={style.empty}>
            <span>No messages yet.</span>
            <small>Say hello to the room.</small>
          </li>
        )}
        {messages.map((message) => (
          <li key={message.id} className={clsx(style.message, message.self && style.selfMessage)}>
            <div className={style.messageHead}>
              <strong>
                {message.self ? `${displayName || 'You'} (you)` : message.displayName}
              </strong>
              <time>{formatTime(message.at)}</time>
            </div>
            <p>{message.text}</p>
          </li>
        ))}
      </ul>

      <form
        className={style.composer}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Write a message…"
          maxLength={2000}
        />
        <button type="submit" disabled={!text.trim()}>
          Send
        </button>
      </form>
    </aside>
  );
}
