export type NotificationType = 'success' | 'error' | 'warning' | 'info';

export type Notification = {
  id: string;
  type: NotificationType;
  msg: string;
  duration: number;
};

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'connected'
  | 'disconnected'
  | 'error';

export type PeerMedia = {
  audio: boolean;
  video: boolean;
  screensharing: boolean;
};

export type PeerInfo = {
  peerID: string;
  displayName: string;
  device?: {
    flag: string;
    name: string;
    version?: string;
  };
  isAdmin: boolean;
  media: PeerMedia;
};

export type RoomChatMessage = {
  id: string;
  peerID: string;
  displayName: string;
  text: string;
  at: number;
  self: boolean;
};

export type MediaSource = 'audio' | 'video' | 'screensharing';
