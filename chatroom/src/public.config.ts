'use client';

export type PublicConfigType = {
  signalingURL: string;
  signalingPath: string;
};

const DEFAULT_SIGNALING_PORT = '443';
const DEFAULT_SIGNALING_PATH = '/webrtc-server/socket.io/';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isLoopback(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function trimTrailingSlashes(pathname: string): string {
  return pathname.replace(/\/+$/, '');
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
      const port = url.port ? `:${url.port}` : '';
      const path = trimTrailingSlashes(url.pathname);
      return `${wsProtocol}//${hostname}${port}${path}`;
    }
  } catch {
    // Invalid override, fall through and return it so the failure is visible in the UI.
  }
  return configured;
}

function resolveSignalingPath(): string {
  const configured = process.env.NEXT_PUBLIC_SIGNALING_URL?.trim();
  if (!configured) {
    return DEFAULT_SIGNALING_PATH;
  }
  try {
    const base = trimTrailingSlashes(new URL(configured).pathname);
    return base.endsWith(DEFAULT_SIGNALING_PATH) ? base : `${base}${DEFAULT_SIGNALING_PATH}`;
  } catch {
    return DEFAULT_SIGNALING_PATH;
  }
}

const publicConfig: PublicConfigType = {
  signalingURL: resolveSignalingURL(),
  signalingPath: resolveSignalingPath(),
} as const;

export default publicConfig;
