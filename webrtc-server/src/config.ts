import fs from 'node:fs';
import os from 'node:os';
import { CsrfProtectionOptions, HttpStatus } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/internal';
import type { types as mediasoupTypes } from 'mediasoup';
import type { ConsoleLoggerOptions, LogLevel } from '@nestjs/common';
import type { HttpsOptions } from '@nestjs/common/interfaces/external/https-options.interface.js';

export type ConfigType = {
  port: number;
  addr: string;
  httpsOptions?: HttpsOptions;
  logger: ConsoleLoggerOptions;
  cors: CorsOptions;
  csrf: CsrfProtectionOptions;
  sfuSettings: {
    workerPool: number;
    maxRooms: number;
    maxPeerJoinTimerSec: number;
    workerSettings: mediasoupTypes.WorkerSettings;
    webRtcServerOptions: {
      listenInfos: mediasoupTypes.TransportListenInfo[];
    };
    audioLevelObserver: mediasoupTypes.AudioLevelObserverOptions;
    webRtcTransportOptions: <T extends mediasoupTypes.AppData>(
      forceTcp: boolean,
      disableBwe: boolean,
      appData: T,
      mediasoupWebRtcServer: mediasoupTypes.WebRtcServer,
    ) => mediasoupTypes.WebRtcTransportOptions<T>;
    additionalWebRtcTransportOptions: {
      maxIncomingBitrate: number | undefined;
    };
    routerOptions: {
      mediaCodecs: mediasoupTypes.RouterRtpCodecCapability[];
    };
  };
};

function parseEnvList(key: string): string[] {
  if (key === '') {
    throw new Error('invalid env key');
  }
  const value = process.env[key];
  if (value === undefined) {
    throw new Error(`undefined value for key=${key}`);
  }
  return value
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function optionalEnv(key: string): string | undefined {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
}

function integerEnv(
  key: string,
  fallback: number,
  { min, max }: { min: number; max: number },
): number {
  const raw = process.env[key]?.trim();
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function defaultRouteInterface(): string | undefined {
  try {
    const routes = fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1);
    for (const line of routes) {
      const columns = line.trim().split(/\s+/);
      if (columns.length > 1 && columns[1] === '00000000') {
        return columns[0];
      }
    }
  } catch {}
  return undefined;
}

function detectAnnouncedAddress(): string | undefined {
  const interfaces = os.networkInterfaces();
  const preferred = defaultRouteInterface();
  const candidates = [
    ...(preferred ? (interfaces[preferred] ?? []) : []),
    ...Object.values(interfaces).flatMap((addresses) => addresses ?? []),
  ];
  for (const address of candidates) {
    if (address.family !== 'IPv4' || address.internal) {
      continue;
    }
    if (address.address.startsWith('169.254.')) {
      continue;
    }
    return address.address;
  }
  return undefined;
}

function resolveListenIp(): string {
  return process.env['MEDIASOUP_LISTEN_IP']?.trim() || '0.0.0.0';
}

function resolveAnnouncedAddress(listenIp: string): string | undefined {
  const announced = optionalEnv('MEDIASOUP_ANNOUNCED_ADDRESS');
  if (announced) {
    return announced;
  }
  if (listenIp === '0.0.0.0' || listenIp === '::') {
    return detectAnnouncedAddress() ?? '127.0.0.1';
  }
  return undefined;
}

function readHttpsOptions(): HttpsOptions | undefined {
  const keyPath = process.env['HTTPS_PRIVATE_KEY'] ?? './secrets/private-key.pem';
  const certPath = process.env['HTTPS_PUBLIC_CERT'] ?? './secrets/public-certificate.pem';
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    return undefined;
  }
  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  };
}

const listenIp = resolveListenIp();
const announcedAddress = resolveAnnouncedAddress(listenIp);

const config: ConfigType = {
  port: integerEnv('PORT', 3001, { min: 1, max: 65_535 }),
  addr: process.env['ADDR'] ?? '0.0.0.0',
  httpsOptions: readHttpsOptions(),
  logger: {
    json: true,
    colors: false,
    logLevels: parseEnvList('LOGGER_LOGLEVEL') as LogLevel[],
    timestamp: true,
  },
  cors: {
    origin: parseEnvList('CORS_ORIGINS'),
    maxAge: 600,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    optionsSuccessStatus: HttpStatus.NO_CONTENT,
  },
  csrf: {
    trustedOrigins: parseEnvList('CSRF_TRUSTED_ORIGINS'),
  },
  sfuSettings: {
    workerPool: integerEnv('SFU_WORKER_POOL', 1, { min: 1, max: 16 }),
    maxRooms: integerEnv('SFU_MAX_ROOMS', 50, { min: 1, max: 1000 }),
    maxPeerJoinTimerSec: integerEnv('SFU_PEER_JOIN_TIMER_SEC', 120, { min: 5, max: 3600 }),
    workerSettings: {
      logLevel: (process.env['WORKER_SETTINGS_LOGLEVEL'] ??
        'warn') as mediasoupTypes.WorkerLogLevel,
      logTags: parseEnvList('WORKER_SETTINGS_LOGTAGS') as mediasoupTypes.WorkerLogTag[],
    },
    webRtcServerOptions: {
      listenInfos: [
        {
          protocol: 'udp',
          ip: listenIp,
          announcedAddress: announcedAddress,
          port: integerEnv('WEBRTC_SERVER_UDP_PORT', 44444, { min: 1, max: 65_535 }),
          sendBufferSize: undefined,
          recvBufferSize: undefined,
        },
        {
          protocol: 'tcp',
          ip: listenIp,
          announcedAddress: announcedAddress,
          port: integerEnv('WEBRTC_SERVER_TCP_PORT', 44444, { min: 1, max: 65_535 }),
          sendBufferSize: undefined,
          recvBufferSize: undefined,
        },
      ],
    },
    audioLevelObserver: {
      maxEntries: 10,
      threshold: -80,
      interval: 800,
    },
    webRtcTransportOptions: <T extends mediasoupTypes.AppData>(
      forceTcp: boolean,
      disableBwe: boolean,
      appData: T,
      mediasoupWebRtcServer: mediasoupTypes.WebRtcServer,
    ): mediasoupTypes.WebRtcTransportOptions<T> => {
      return {
        initialAvailableOutgoingBitrate: 1000000,
        minOutgoingBitrate: 600000,
        maxSendMessageSize: 5000000,
        sctpSendBufferSize: 7000000,
        sctpPerStreamSendQueueLimit: 5000000,
        maxReceiveMessageSize: 5000000,
        sctpMaxReceiverWindowBufferSize: 7000000,
        enableUdp: !forceTcp,
        enableTcp: true,
        webRtcServer: mediasoupWebRtcServer,
        iceConsentTimeout: 20,
        enableBwe: !disableBwe,
        enableSctp: true,
        appData,
      };
    },
    routerOptions: {
      mediaCodecs: [
        {
          kind: 'audio',
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
        },
        {
          kind: 'video',
          mimeType: 'video/VP8',
          clockRate: 90000,
          parameters: {
            'x-google-start-bitrate': 1000,
          },
        },
        {
          kind: 'video',
          mimeType: 'video/VP9',
          clockRate: 90000,
          parameters: {
            'profile-id': 2,
            'x-google-start-bitrate': 1000,
          },
        },
        {
          kind: 'video',
          mimeType: 'video/h264',
          clockRate: 90000,
          parameters: {
            'packetization-mode': 1,
            'profile-level-id': '4d0032',
            'level-asymmetry-allowed': 1,
            'x-google-start-bitrate': 1000,
          },
        },
        {
          kind: 'video',
          mimeType: 'video/h264',
          clockRate: 90000,
          parameters: {
            'packetization-mode': 1,
            'profile-level-id': '42e01f',
            'level-asymmetry-allowed': 1,
            'x-google-start-bitrate': 1000,
          },
        },
      ],
    },
    additionalWebRtcTransportOptions: {
      maxIncomingBitrate: undefined,
    },
  },
};

export default config;
