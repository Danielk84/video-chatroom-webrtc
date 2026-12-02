'use client';

import { type ReactNode } from 'react';

import { getVarCss } from '@/utils/helpers';
import type { IconStyleType } from '@/components/types';

export default function IconStyle({
  strokeColor = '--color-sol-3',
  fillColor = '--color-sol-3',
  size = '24px',
  children,
}: IconStyleType & { children: ReactNode }) {
  return (
    <div
      style={{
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
