import { types as mediasoupTypes } from 'mediasoup';

import * as signalingTypes from '@/signaling/types.js';

export type SocketResponseDTO<T> = {
  status: 'OK' | 'ERROR';
  error?: string;
  data: T;
};

export namespace SocketRes {
  export type GetRouterRtpCapabilities = {
    routerRtpCapabilities: mediasoupTypes.RouterRtpCapabilities;
  };

  export type Join = {
    peers: signalingTypes.SerializedPeer[];
  };

  export type CreateWebRtcTransport = {
    transportID: string;
    iceParameters: mediasoupTypes.IceParameters;
    iceCandidates: mediasoupTypes.IceCandidate[];
    dtlsParameters: mediasoupTypes.DtlsParameters;
    sctpParameters?: mediasoupTypes.SctpParameters;
  };

  export type RestartJoin = { iceParameters: mediasoupTypes.IceParameters };

  export type Produce = { producerID: string };

  export type ProduceData = { dataProducerId: string };

  export type GetTransportStats = { stats: mediasoupTypes.WebRtcTransportStat[] };

  export type GetProducerStats = { stats: mediasoupTypes.ProducerStat[] };

  export type GetConsumerStats = { stats: mediasoupTypes.ConsumerStat[] };

  export type GetDataProducerStats = { stats: mediasoupTypes.DataProducerStat[] };

  export type GetDataConsumerStats = { stats: mediasoupTypes.DataConsumerStat[] };
}
