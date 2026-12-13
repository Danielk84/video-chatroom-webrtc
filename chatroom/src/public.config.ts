'use client';

export type PublicConfigType = {
  signalingURL: string;
};

const DEFAULT_SIGNALING_PORT = '3001';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isLoopback(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function resolveSignalingURL(): string {
  const configured = process.env.NEXT_PUBLIC_SIGNALING_URL?.trim();
  if (typeof window === 'undefined') {
    return configured || `ws://localhost:${DEFAULT_SIGNALING_PORT}`;
  }
  const { protocol, hostname } = window.location;
  const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';
  if (!configured) {
    return `${wsProtocol}//${hostname}:${DEFAULT_SIGNALING_PORT}`;
  }
  try {
    const url = new URL(configured);
    if (isLoopback(url.hostname) && !isLoopback(hostname)) {
      const port = url.port || DEFAULT_SIGNALING_PORT;
      const path = url.pathname === '/' ? '' : url.pathname;
      return `${wsProtocol}//${hostname}:${port}${path}`;
    }
  } catch {
    // Invalid override, fall through and return it so the failure is visible in the UI.
  }
  return configured;
}

const publicConfig: PublicConfigType = {
  signalingURL: resolveSignalingURL(),
} as const;

export default publicConfig;
