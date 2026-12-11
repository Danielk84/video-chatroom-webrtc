import type { types as MediasoupTypes } from 'mediasoup-client';

export type RoomID = string;

export type PeerID = string;

export type TransportDirection = 'producer' | 'consumer';

export type MediaSource = 'audio' | 'video' | 'screensharing';

export type PeerDevice = {
  flag:
    | 'chrome'
    | 'firefox'
    | 'safari'
    | 'opera'
    | 'edge'
    | 'aiortc'
    | 'ffmpeg'
    | 'gstreamer'
    | 'unknown';
  name: string;
  version?: string;
};

export type MediaState = {
  audio: boolean;
  video: boolean;
  screensharing: boolean;
};

export type SerializedPeer = {
  peerID: PeerID;
  displayName: string;
  device: PeerDevice;
  isAdmin: boolean;
  media: MediaState;
};

export type TransportAppData = {
  direction: TransportDirection;
};

export type RelationAppData = {
  peerID: PeerID;
  source: MediaSource;
};

export type DataChannelAppData = {
  peerID: PeerID;
  channel: 'chat' | 'bot';
};

export type SocketResponseDTO<T> = {
  status: 'OK' | 'ERROR';
  error?: string;
  data: T;
};

export type ConsumerLayers = {
  spatialLayer: number;
  temporalLayer: number;
};

export namespace SocketRes {
  export type GetRouterRtpCapabilities = {
    routerRtpCapabilities: MediasoupTypes.RtpCapabilities;
  };

  export type Join = {
    peers: SerializedPeer[];
  };

  export type CreateWebRtcTransport = {
    transportID: string;
    iceParameters: MediasoupTypes.IceParameters;
    iceCandidates: MediasoupTypes.IceCandidate[];
    dtlsParameters: MediasoupTypes.DtlsParameters;
    sctpParameters?: MediasoupTypes.SctpParameters;
  };

  export type RestartIce = {
    iceParameters: MediasoupTypes.IceParameters;
  };

  export type Produce = {
    producerID: string;
  };

  export type ProduceData = {
    dataProducerId: string;
  };

  export type Stats<T> = {
    stats: T[];
  };
}

export type ClientNotificationRequest =
  | { method: 'closeProducer'; data: { producerID: string } }
  | { method: 'pauseProducer'; data: { producerID: string } }
  | { method: 'resumeProducer'; data: { producerID: string } }
  | { method: 'pauseConsumer'; data: { consumerID: string } }
  | { method: 'resumeConsumer'; data: { consumerID: string } }
  | {
      method: 'setConsumerPreferredLayers';
      data: { consumerID: string; spatialLayer: number; temporalLayer: number };
    }
  | { method: 'setConsumerPriority'; data: { consumerID: string; priority: number } }
  | { method: 'requestConsumerKeyFrame'; data: { consumerID: string } }
  | { method: 'changeDisplayName'; data: { displayName: string } };

export type ClientSocketRequest =
  | { method: 'getRouterRtpCapabilities'; data: Record<string, never> }
  | {
      method: 'join';
      data: {
        displayName: string;
        device: PeerDevice;
        rtpCapabilities: MediasoupTypes.RtpCapabilities;
      };
    }
  | {
      method: 'createWebRtcTransport';
      data: {
        forceTcp: boolean;
        disableBwe: boolean;
        appData: TransportAppData;
      };
    }
  | {
      method: 'connectWebRtcTransport';
      data: { transportID: string; dtlsParameters: MediasoupTypes.DtlsParameters };
    }
  | { method: 'restartIce'; data: { transportID: string } }
  | {
      method: 'produce';
      data: {
        transportID: string;
        kind: MediasoupTypes.MediaKind;
        rtpParameters: MediasoupTypes.RtpParameters;
        appData: RelationAppData;
      };
    }
  | {
      method: 'produceData';
      data: {
        transportID: string;
        sctpStreamParameters: MediasoupTypes.SctpStreamParameters;
        label: string;
        protocol: string;
        appData: DataChannelAppData;
      };
    }
  | { method: 'getTransportStats'; data: { transportID: string } }
  | { method: 'getProducerStats'; data: { producerID: string } }
  | { method: 'getConsumerStats'; data: { consumerID: string } }
  | { method: 'getDataProducerStats'; data: { dataProducerID: string } }
  | { method: 'getDataConsumerStats'; data: { dataConsumerID: string } };

export type ResponseMethod = ClientSocketRequest['method'];

export type NewUserEvent = SocketResponseDTO<{
  peerID: PeerID;
  displayName?: string;
  device?: PeerDevice;
}>;

export type NewConsumerEvent = {
  peerID: PeerID;
  transportID: string;
  consumerID: string;
  producerID: string;
  kind: MediasoupTypes.MediaKind;
  rtpParameters: MediasoupTypes.RtpParameters;
  type: string;
  producerPaused: boolean;
  consumerScore: unknown;
  appData: RelationAppData;
};

export type NewDataConsumerEvent = {
  peerID: PeerID;
  transportID: string;
  dataConsumerID: string;
  dataProducerID: string;
  sctpStreamParameters: MediasoupTypes.SctpStreamParameters;
  label: string;
  protocol: string;
  appData: DataChannelAppData;
};

export type ServerNotification =
  | { method: 'mediasoupVersion'; data: { version: string } }
  | { method: 'producerScore'; data: { producerID: string; score: unknown } }
  | { method: 'consumerClosed'; data: { consumerID: string } }
  | { method: 'consumerPaused'; data: { consumerID: string } }
  | { method: 'consumerResumed'; data: { consumerID: string } }
  | { method: 'consumerScore'; data: { consumerID: string; score: unknown } }
  | {
      method: 'consumerLayersChanged';
      data: { consumerID: string; layers: ConsumerLayers | undefined };
    }
  | { method: 'dataConsumerClosed'; data: { dataConsumerID: string } }
  | { method: 'newPeer'; data: { peer: SerializedPeer } }
  | { method: 'peerClosed'; data: { peerID: PeerID } }
  | {
      method: 'peerDisplayNameChanged';
      data: { peerId: PeerID; displayName: string; oldDisplayName: string };
    }
  | { method: 'peerMediaChanged'; data: { peerID: PeerID; media: MediaState } }
  | { method: 'mediaControlChanged'; data: { source: MediaSource; enabled: boolean } }
  | { method: 'accept-join'; data: string }
  | { method: 'not-joined'; data: { msg: string } }
  | { method: 'removed-from-room'; data: { msg: string } }
  | { method: 'msg'; data: string }
  | { method: 'speakingPeers'; data: { peerVolumes: { peerID: PeerID; volume: number }[] } }
  | { method: 'activeSpeaker'; data: { peerID?: PeerID } };

export type ChatPayload = {
  type: 'chat';
  text: string;
  at: number;
};

export type ConnectOptions = {
  mode: 'create' | 'join';
  roomID?: RoomID;
  displayName: string;
};

export type RequestWaiter = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type ConsumerEntry = {
  consumer: MediasoupTypes.Consumer<RelationAppData>;
  peerID: string;
  source: MediaSource;
};

export type RemoteStreams = {
  camera: MediaStream;
  screen: MediaStream;
};

export type JoinWaiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
