import type { types as mediasoupTypes } from 'mediasoup';

export type WorkerAppData = {
  idx: number;
};

export type WorkersAndWebRTCServers = Map<
  number,
  {
    worker: mediasoupTypes.Worker<WorkerAppData>;
    webRtcServer: mediasoupTypes.WebRtcServer;
  }
>;

export type RoomID = string;

export type PeerID = string;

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

export type TransportDirection = 'producer' | 'consumer';

export type MediaSource = 'audio' | 'video' | 'screensharing';

export type TransportAppData = {
  direction: TransportDirection;
};

export type MediaSourceAppData = {
  source: MediaSource;
};

export type RelationAppData = {
  peerID: PeerID;
} & MediaSourceAppData;

export type Channel = 'chat' | 'bot';

export type DataChannelAppData = {
  peerID: PeerID;
  channel: Channel;
};

export type MediaState = {
  audio: boolean;
  video: boolean;
  screensharing: boolean;
};

export type SerializedRoom = {
  roomID: RoomID;
  createdAt: Date;
  numPeers: number;
  numJoiningPeers: number;
  peers: SerializedPeer[];
};

export type SerializedPeer = {
  peerID: PeerID;
  displayName: string;
  device: PeerDevice;
  isAdmin: boolean;
  media: MediaState;
};
