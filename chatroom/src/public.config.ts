'use client';

export type PublicConfigType = {
  signalingURL: string;
};

const publicConfig: PublicConfigType = {
  signalingURL: process.env.NEXT_PUBLIC_SIGNALING_URL ?? 'ws://localhost:3001',
} as const;

export default publicConfig;
