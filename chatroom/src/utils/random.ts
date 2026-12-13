'use client';

export function randomString(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return Math.floor(Math.random() * Date.now()).toString();
}
