'use client';

import clsx from 'clsx';
import { useState } from 'react';

import style from '@/components/control-bar/ControlBar.module.css';
import icons from '@/icons';
import IconStyle from '@/components/IconStyle';
import TwoStateButton from '@/components/button/TwoStateButton';
import ConnectionStatus from '@/components/control-bar/ConnectionStatus';
import RoomMenu from '@/components/room/RoomMenu';
import { useRoomClient, useRoomClientStore } from '@/stores';
import type { ConnectionStatusType } from '@/components/control-bar/types';
import type { ConnectionStatus as StoreConnectionStatus } from '@/stores/types';

const iconSize = 'var(--control-icon-size, 42px)';

function toStatus(status: StoreConnectionStatus): ConnectionStatusType {
  switch (status) {
    case 'connected': {
      return 'connected';
    }
    case 'connecting':
    case 'waiting': {
      return 'connecting';
    }
    default: {
      return 'disconnect';
    }
  }
}

export default function ControlBar() {
  const client = useRoomClient();
  const camera = useRoomClientStore((s) => s.camera);
  const mic = useRoomClientStore((s) => s.mic);
  const screen = useRoomClientStore((s) => s.screen);
  const status = useRoomClientStore((s) => s.status);
  const chatOpen = useRoomClientStore((s) => s.chatOpen);
  const unreadChat = useRoomClientStore((s) => s.unreadChat);
  const setChatOpen = useRoomClientStore((s) => s.setChatOpen);
  const [menuState, setMenu] = useState<boolean>(false);
  return (
    <section className={clsx('c-flex-all-center', style['control-bar-box'])}>
      <div
        className={clsx('c-flex-all-center', style['control-bar'], style['control-bar-content'])}
      >
        <div className={clsx('c-flex-all-center', style['control-bar-content'])}>
          <button
            onClick={(event) => {
              event.preventDefault();
              client.leave();
            }}
            aria-label="leave room"
            title="Leave room"
          >
            <IconStyle
              strokeColor={'--color-nord-11'}
              fillColor={'--color-nord-11'}
              size={iconSize}
            >
              <icons.controlBar.exit />
            </IconStyle>
          </button>
          <ConnectionStatus status={toStatus(status)} />
        </div>
        <div className={clsx('c-flex-all-center', style['control-bar-content'])}>
          <TwoStateButton
            state={camera}
            onIcon={{
              Icon: icons.controlBar.videoCamera,
              style: {
                size: iconSize,
              },
            }}
            offIcon={{
              Icon: icons.controlBar.closeVideoCamera,
              style: {
                size: iconSize,
                strokeColor: '--color-nord-11',
                fillColor: '--color-nord-11',
              },
            }}
            btn={{
              onClick: (event) => {
                event.preventDefault();
                void client.toggleCamera();
              },
              'aria-label': camera ? 'close camera' : 'enable camera',
              title: camera ? 'Turn camera off' : 'Turn camera on',
            }}
          />
          <TwoStateButton
            state={mic}
            onIcon={{
              Icon: icons.controlBar.mic,
              style: {
                size: iconSize,
              },
            }}
            offIcon={{
              Icon: icons.controlBar.closeMic,
              style: {
                size: iconSize,
                strokeColor: '--color-nord-11',
                fillColor: '--color-nord-11',
              },
            }}
            btn={{
              onClick: (event) => {
                event.preventDefault();
                void client.toggleMic();
              },
              'aria-label': mic ? 'close mic' : 'enable mic',
              title: mic ? 'Mute microphone' : 'Unmute microphone',
            }}
          />
          <TwoStateButton
            state={screen}
            onIcon={{
              Icon: icons.controlBar.screenShare,
              style: {
                size: iconSize,
                strokeColor: '--color-nord-14',
                fillColor: '--color-nord-14',
              },
            }}
            offIcon={{
              Icon: icons.controlBar.screenShare,
              style: {
                size: iconSize,
              },
            }}
            btn={{
              onClick: (event) => {
                event.preventDefault();
                void client.toggleScreenShare();
              },
              'aria-label': screen ? 'stop screen sharing' : 'share screen',
              title: screen ? 'Stop sharing screen' : 'Share screen',
            }}
          />
          <button
            onClick={(event) => {
              event.preventDefault();
              setChatOpen(!chatOpen);
            }}
            aria-label={chatOpen ? 'close chat' : 'open chat'}
            title="Room chat"
            className={style['chat-button']}
          >
            <IconStyle size={iconSize}>
              <icons.controlBar.chat />
            </IconStyle>
            {unreadChat > 0 && !chatOpen && (
              <span className={style['unread-badge']}>{unreadChat > 9 ? '9+' : unreadChat}</span>
            )}
          </button>
          <button
            onClick={(event) => {
              event.preventDefault();
              setMenu(true);
            }}
            aria-label="open room menu"
            title="Room menu"
          >
            <IconStyle size={iconSize}>
              <icons.controlBar.menu />
            </IconStyle>
          </button>
        </div>
      </div>
      {menuState && (
        <RoomMenu
          onClose={() => {
            setMenu(false);
          }}
        />
      )}
    </section>
  );
}
