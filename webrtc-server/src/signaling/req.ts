import { types as mediasoupTypes } from 'mediasoup';

import * as signalingTypes from '@/signaling/types.js';

type SocketNameDataMap<U extends { name: string }> = {
  [K in U as K['name']]: K extends { data: infer D } ? D : undefined;
};

type ProducerID = { producerID: string };
type ConsumerID = { consumerID: string };
export type NotificationRequest =
  | {
      method: 'closeProducer';
      data: ProducerID;
    }
  | {
      method: 'pauseProducer';
      data: ProducerID;
    }
  | {
      method: 'resumeProducer';
      data: ProducerID;
    }
  | {
      method: 'pauseConsumer';
      data: ConsumerID;
    }
  | {
      method: 'resumeConsumer';
      data: ConsumerID;
    }
  | {
      method: 'setConsumerPreferredLayers';
      data: {
        spatialLayer: number;
        temporalLayer: number;
      } & ConsumerID;
    }
  | {
      method: 'setConsumerPriority';
      data: {
        priority: number;
      } & ConsumerID;
    }
  | {
      method: 'requestConsumerKeyFrame';
      data: ConsumerID;
    }
  | {
      method: 'changeDisplayName';
      data: {
        displayName: string;
      };
    };

type SocketFromPeer =
  | {
      name: 'getRouterRtpCapabilities';
    }
  | {
      name: 'join';
      data: {
        displayName: string;
        device: signalingTypes.PeerDevice;
        rtpCapabilities: mediasoupTypes.RtpCapabilities;
      };
    }
  | {
      name: 'createWebRtcTransport';
      data: {
        forceTcp: boolean;
        disableBwe: boolean;
        appData: signalingTypes.TransportAppData;
      };
    }
  | {
      name: 'connectWebRtcTransport';
      data: {
        transportID: string;
        dtlsParameters: mediasoupTypes.DtlsParameters;
      };
    }
  | {
      name: 'restartIce';
      data: { transportID: string };
    }
  | {
      name: 'produce';
      data: {
        transportID: string;
        kind: mediasoupTypes.MediaKind;
        rtpParameters: mediasoupTypes.RtpParameters;
        appData: signalingTypes.MediaSourceAppData;
      };
    }
  | {
      name: 'produceData';
      data: {
        transportID: string;
        sctpStreamParameters: mediasoupTypes.SctpStreamParameters;
        label: string;
        protocol: string;
        appData: signalingTypes.DataChannelAppData;
      };
    }
  | {
      name: 'getTransportStats';
      data: { transportID: string };
    }
  | {
      name: 'getProducerStats';
      data: { producerID: string };
    }
  | {
      name: 'getConsumerStats';
      data: { consumerID: string };
    }
  | {
      name: 'getDataProducerStats';
      data: { dataProducerID: string };
    }
  | {
      name: 'getDataConsumerStats';
      data: { dataConsumerID: string };
    };

type SocketNameFromPeer = keyof SocketNameDataMap<SocketFromPeer>;

type SocketDataFromPeer<Name extends SocketNameFromPeer> = SocketNameDataMap<SocketFromPeer>[Name];

export type SocketRequest = {
  [Name in SocketNameFromPeer]: {
    method: Name;
    data: SocketDataFromPeer<Name>;
  };
}[SocketNameFromPeer];
