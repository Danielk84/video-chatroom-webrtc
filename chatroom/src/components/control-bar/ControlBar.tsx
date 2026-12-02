'use client';

import clsx from 'clsx';
import { useState } from 'react';

import style from '@/components/control-bar/ControlBar.module.css';
import icons from '@/icons';
import IconStyle from '@/components/IconStyle';
import TwoStateButton from '@/components/button/TwoStateButton';
import ConnectionStatus from '@/components/control-bar/ConnectionStatus';
import FloatingBox from '@/components/floating/FloatingBox';
import { useRoomClientStore } from '@/stores';

const iconSize = '48px';

export default function ControlBar() {
  const roomStore = useRoomClientStore((s) => s);
  const [menuState, setMenu] = useState<boolean>(false);
  return (
    <section className={clsx('c-flex-all-center', style['control-bar-box'])}>
      <div
        className={clsx('c-flex-all-center', style['control-bar'], style['control-bar-content'])}
      >
        <div className={clsx('c-flex-all-center', style['control-bar-content'])}>
          <button
            onChange={(event) => {
              event.preventDefault();
              roomStore.doExitRoom();
            }}
            aria-label="exit button"
          >
            <IconStyle strokeColor={'--color-sol-4'} fillColor={'--color-sol-4'} size={iconSize}>
              <icons.controlBar.exit />
            </IconStyle>
          </button>
          <ConnectionStatus status={'disconnect'} />
        </div>
        <div className={clsx('c-flex-all-center', style['control-bar-content'])}>
          <TwoStateButton
            state={roomStore.camera}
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
                strokeColor: '--color-sol-4',
                fillColor: '--color-sol-4',
              },
            }}
            btn={{
              onClick: (event) => {
                event.preventDefault();
                roomStore.chageCameraState();
              },
              'aria-label': roomStore.camera ? 'close camera' : 'enable camera',
            }}
          />
          <TwoStateButton
            state={roomStore.mic}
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
                strokeColor: '--color-sol-4',
                fillColor: '--color-sol-4',
              },
            }}
            btn={{
              onClick: (event) => {
                event.preventDefault();
                roomStore.chageMicState();
              },
              'aria-label': roomStore.mic ? 'close mic' : 'enable mic',
            }}
          />
          <button
            onClick={(event) => {
              event.preventDefault();
              setMenu(true);
            }}
            aria-label={menuState ? 'close menu' : ' open menu'}
          >
            <IconStyle size={iconSize}>
              <icons.controlBar.menu />
            </IconStyle>
          </button>
        </div>
      </div>
      {menuState && (
        <FloatingBox
          onDelete={() => {
            setMenu(false);
          }}
        >
          <div></div>
        </FloatingBox>
      )}
    </section>
  );
}
