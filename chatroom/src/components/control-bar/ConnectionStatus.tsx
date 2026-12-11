'use client';

import clsx from 'clsx';
import { useMemo, type ElementType } from 'react';

import style from '@/components/control-bar/ConnectionStatus.module.css';
import icons from '@/icons';
import IconStyle from '@/components/IconStyle';
import type { ConnectionStatusType } from '@/components/control-bar/types';
import type { IconStyleType } from '@/components/types';

export default function ConnectionStatus({ status }: { status: ConnectionStatusType }) {
  const { Icon, bStyle, iStyle } = useMemo<{
    Icon: ElementType;
    bStyle: string;
    iStyle?: IconStyleType;
  }>(() => {
    switch (status) {
      case 'connected': {
        return {
          Icon: icons.controlBar.connected,
          bStyle: style['connected'],
          iStyle: {
            strokeColor: '--color-nord-0',
            fillColor: '--color-nord-0',
          },
        };
      }
      case 'disconnect': {
        return {
          Icon: icons.controlBar.disconnect,
          bStyle: style['disconnect'],
          iStyle: {
            strokeColor: '--color-nord-6',
            fillColor: '--color-nord-6',
          },
        };
      }
      case 'connecting': {
        return {
          Icon: icons.controlBar.connecting,
          bStyle: style['connecting'],
          iStyle: {
            strokeColor: '--color-nord-0',
            fillColor: '--color-nord-0',
          },
        };
      }
      default: {
        throw new Error('invalid connection status');
      }
    }
  }, [status]);
  return (
    <div className={clsx(style['connection-status'], bStyle)}>
      <IconStyle {...iStyle}>
        <Icon />
      </IconStyle>
      <span>{status}</span>
    </div>
  );
}
