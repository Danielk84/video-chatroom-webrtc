'use client';

import { type ReactNode, useEffect } from 'react';

import style from '@/components/floating/FloatingBox.module.css';
import icons from '@/icons';
import IconStyle from '@/components/IconStyle';

export default function FloatingBox({
  onDelete,
  children,
}: {
  onDelete: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onDelete]);

  return (
    <section className={'c-floating-window'} role="dialog" aria-modal="true" aria-label="Room menu">
      <div className={'c-floating-box'}>
        <div className={style['floating-box-nav-bar']}>
          <IconStyle>
            <button type="button" onClick={onDelete} aria-label="close menu">
              <icons.controlBar.closeMenu />
            </button>
          </IconStyle>
        </div>
        <div>{children}</div>
      </div>
    </section>
  );
}
