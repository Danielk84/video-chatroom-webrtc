import type { ComponentType, ReactNode } from 'react';
import type { Metadata } from 'next';
import localFont from 'next/font/local';
import clsx from 'clsx';

import '@/styles/globals.css';
import '@/styles/utils.css';
import style from '@/app/layout.module.css';
import * as stores from '@/stores';
import NotificationContainer from '@/components/NotificationContainer';

const Font = localFont({
  src: 'fonts/DMSans.woff2',
  weight: '400',
  style: 'normal',
  preload: false,
});

export const metadata: Metadata = {
  title: 'Nordroom · video rooms',
  description:
    'A calm video room built on WebRTC and mediasoup. Create a room, share the link and approve who joins.',
};

const storeProviders: ComponentType<{ children: ReactNode }>[] = [
  stores.RoomClientProvider,
  stores.NotificationProvider,
];

function reduceAllProvider(children: ReactNode): ReactNode {
  return storeProviders.reduce(
    (Prev, Current) => <Current>{Prev}</Current>,
    <>
      <NotificationContainer />
      {children}
    </>,
  );
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className={clsx(Font.className, style['base-bg'])}>{reduceAllProvider(children)}</body>
    </html>
  );
}
