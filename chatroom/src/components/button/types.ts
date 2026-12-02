import type { ElementType, ButtonHTMLAttributes } from 'react';

import type { IconStyleType } from '@/components/types';

type IconState = {
  Icon: ElementType;
  style?: IconStyleType;
};

export type TwoStateButtonType = {
  state: boolean;
  onIcon: IconState;
  offIcon: IconState;
  btn: ButtonHTMLAttributes<HTMLButtonElement>;
};
