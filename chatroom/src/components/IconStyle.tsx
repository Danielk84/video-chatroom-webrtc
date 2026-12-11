'use client';

import { type ReactNode } from 'react';

import { getVarCss } from '@/utils/helpers';
import type { IconStyleType } from '@/components/types';

export default function IconStyle({
  strokeColor = '--color-nord-6',
  fillColor = '--color-nord-6',
  size = '24px',
  children,
}: IconStyleType & { children: ReactNode }) {
  return (
    <div
      style={{
        color: getVarCss(strokeColor),
        strokeColor: getVarCss(strokeColor),
        fill: getVarCss(fillColor),
        width: size,
        height: size,
      }}
    >
      {children}
    </div>
  );
}
