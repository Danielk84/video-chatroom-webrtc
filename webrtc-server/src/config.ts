import { CsrfProtectionOptions, HttpStatus } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/internal';
import type { types as mediasoupTypes } from 'mediasoup';
import type { ConsoleLoggerOptions } from '@nestjs/common';

export type ConfigType = {
  port: number;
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

const config: ConfigType = {
  port: 3000,
  logger: {
    json: true,
    colors: false,
    logLevels: ['log', 'fatal', 'error', 'warn', 'debug', 'verbose'],
    timestamp: true,
  },
  cors: {
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3001').split(','),
    maxAge: 600,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    optionsSuccessStatus: HttpStatus.NO_CONTENT,
  },
  csrf: {
    trustedOrigins: ['http://localhost:3000', 'ws://localhost:3000'],
  },
  sfuSettings: {
    workerPool: 5,
    maxPeerJoinTimerSec: 10,
    workerSettings: {
      logLevel: 'debug',
      logTags: ['bwe', 'dtls', 'ice', 'info', 'message', 'rtcp', 'rtp', 'sctp', 'srtp'],
    },
    webRtcServerOptions: {
      listenInfos: [
        {
          protocol: 'udp',
          ip: process.env['MEDIASOUP_LISTEN_IP'] ?? '0.0.0.0',
          announcedAddress: process.env['MEDIASOUP_ANNOUNCED_ADDRESS'],
          port: 44444,
          sendBufferSize: undefined,
          recvBufferSize: undefined,
        },
        {
          protocol: 'tcp',
          ip: process.env['MEDIASOUP_LISTEN_IP'] ?? '0.0.0.0',
          announcedAddress: process.env['MEDIASOUP_ANNOUNCED_ADDRESS'],
          port: 44444,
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
