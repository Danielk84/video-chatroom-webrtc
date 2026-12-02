'use client';

import { type ReactNode } from 'react';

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
  return (
    <section className={'c-floating-window'}>
      <div className={'c-floating-box'}>
        <div className={style['floating-box-nav-bar']}>
          <IconStyle>
            <button onClick={onDelete}>
              <icons.controlBar.closeMenu />
            </button>
          </IconStyle>
        </div>
        <div>{children}</div>
      </div>
    </section>
  );
}
