'use client';

export function getVarCss(value: string | undefined) {
  return value === 'none' || value === '' || value === undefined ? 'none' : `var(${value})`;
}
