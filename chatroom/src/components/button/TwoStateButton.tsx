'use client';

import { useMemo } from 'react';

import IconStyle from '@/components/IconStyle';
import type { TwoStateButtonType } from '@/components/button/types';

export default function TwoStateButton({ state, onIcon, offIcon, btn }: TwoStateButtonType) {
  const { Icon, style } = useMemo(() => {
    return state ? onIcon : offIcon;
  }, [state]);
  return (
    <button {...btn}>
      <IconStyle strokeColor={style?.strokeColor} fillColor={style?.fillColor} size={style?.size}>
        <Icon />
      </IconStyle>
    </button>
  );
}
