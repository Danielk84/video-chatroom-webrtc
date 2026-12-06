import fs from 'node:fs';
import { CsrfProtectionOptions, HttpStatus } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/internal';
import type { types as mediasoupTypes } from 'mediasoup';
import type { ConsoleLoggerOptions, LogLevel } from '@nestjs/common';
import type { HttpsOptions } from '@nestjs/common/interfaces/external/https-options.interface.js';

export type ConfigType = {
  port: number;
  httpsOptions?: HttpsOptions;
  logger: ConsoleLoggerOptions;
  cors: CorsOptions;
  csrf: CsrfProtectionOptions;
  sfuSettings: {
    workerPool: number;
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

const config: ConfigType = {
  port: parseInt(process.env['PORT'] ?? '3001'),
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
    workerPool: parseInt(process.env['SFU_WORKER_POOL'] ?? '1'),
    maxPeerJoinTimerSec: parseInt(process.env['SFU_PEER_JOIN_TIMER_SEC'] ?? '120'),
    workerSettings: {
      logLevel: (process.env['WORKER_SETTINGS_LOGLEVEL'] ??
        'warn') as mediasoupTypes.WorkerLogLevel,
      logTags: parseEnvList('WORKER_SETTINGS_LOGTAGS') as mediasoupTypes.WorkerLogTag[],
    },
    webRtcServerOptions: {
      listenInfos: [
        {
          protocol: 'udp',
          ip: process.env['MEDIASOUP_LISTEN_IP'] ?? '0.0.0.0',
          announcedAddress: optionalEnv('MEDIASOUP_ANNOUNCED_ADDRESS'),
          port: parseInt(process.env['WEBRTC_SERVER_UDP_PORT'] ?? '44444'),
          sendBufferSize: undefined,
          recvBufferSize: undefined,
        },
        {
          protocol: 'tcp',
          ip: process.env['MEDIASOUP_LISTEN_IP'] ?? '0.0.0.0',
          announcedAddress: optionalEnv('MEDIASOUP_ANNOUNCED_ADDRESS'),
          port: parseInt(process.env['WEBRTC_SERVER_TCP_PORT'] ?? '44444'),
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
