'use client';

import clsx from 'clsx';
import { useMemo, useEffect } from 'react';

import style from '@/components/NotificationContainer.module.css';
import IconStyle from '@/components/IconStyle';
import icons from '@/icons';
import { useNotificationStore } from '@/stores';
import type { NotificationType } from '@/stores/types';

function getNotifyStyle(type: NotificationType): string {
  switch (type) {
    case 'success':
      return style['notify-success'];
    case 'info':
      return style['notify-info'];
    case 'warning':
      return style['notify-warn'];
    case 'error':
      return style['notify-error'];
    default:
      throw new Error('invalid notify type');
  }
}

export default function NotificationContainer() {
  const store = useNotificationStore((s) => s);
  useEffect(() => {
    store.initTimeout();
    return;
  }, []);
  const revQueue = useMemo(() => {
    return [...store.queue].reverse();
  }, [store.queue]);
  return (
    <section className={clsx('c-flex-all-center', style['notification-container'])}>
      <ul className={clsx('c-flex-all-center', style['notification-container-list'])}>
        {revQueue.map((value) => (
          <li
            key={value.id}
            className={clsx(
              'c-flex-all-center',
              style['notification-container-item'],
              getNotifyStyle(value.type),
            )}
          >
            <div className={clsx('c-flex-all-center', style['notification-container-header'])}>
              <button
                onClick={(event) => {
                  event.preventDefault();
                  store.remove(value.id);
                }}
              >
                <IconStyle strokeColor={'--color-nord-6'}>
                  <icons.controlBar.closeMenu />
                </IconStyle>
              </button>
              <p>{value.type}</p>
            </div>
            <div className={clsx('c-flex-all-center', style['notification-container-content'])}>
              <p>{value.msg}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
