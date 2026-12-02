import type { ComponentType, ReactNode } from 'react';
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

const storeProviders: ComponentType<{ children: ReactNode }>[] = [
  stores.NotificationProvider,
  stores.RoomClientProvider,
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

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body className={clsx(Font.className, style['base-bg'])}>
        {reduceAllProvider(children)}
      </body>
    </html>
  );
}
