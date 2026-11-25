import { EventEmitter } from 'node:events';
import { randomUUIDv7 } from 'node:crypto';
import io from 'socket.io';
import { HttpStatus, Logger } from '@nestjs/common';
import * as mediasoup from 'mediasoup';
import type { types as mediasoupTypes } from 'mediasoup';

import config from '@/config.js';
import { SignalingError } from './errors.js';
import type * as signalingTypes from '@/signaling/types.js';
import type * as signalingRes from '@/signaling/res.js';
import type * as signalingReq from '@/signaling/req.js';

type PeerEvents = {
  closed: [];
  joined: [callback: (serializedPeers: signalingTypes.SerializedPeer[]) => void];
  disconnected: [];
  'sctp-connected': [direction: signalingTypes.TransportDirection];
  'get-router-rtp-capabilities': [
    callback: (routerRtpCapabilities: mediasoupTypes.RouterRtpCapabilities) => void,
  ];
  'create-webrtc-transport': [
    {
      direction: signalingTypes.TransportDirection;
      forceTcp?: boolean;
      disableBwe?: boolean;
    },
    resolve: (transport: mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData>) => void,
    reject: (error: Error) => void,
  ];
  'new-producer': [{ producer: mediasoupTypes.Producer<signalingTypes.RelationAppData> }];
  'new-data-producer': [
    { dataProducer: mediasoupTypes.DataProducer<signalingTypes.DataChannelAppData> },
  ];
  'get-can-consume': [
    {
      producerID: string;
      rtpCapabilities?: mediasoupTypes.RtpCapabilities;
    },
    callback: (canConsume: boolean) => void,
  ];
  'display-name-changed': [{ displayName: string; oldDisplayName: string }];
  'stop-network-throttle': [
    {
      secret: string;
    },
    resolve: () => void,
    reject: (error: Error) => void,
  ];
};

export default class Peer extends EventEmitter<PeerEvents> {
  private joinTimer: ReturnType<typeof setTimeout>;
  private peerID: string;
  private joined: boolean = false;
  private displayName: string;
  private device: signalingTypes.PeerDevice;
  private rtpCapabilities: mediasoupTypes.RtpCapabilities;
  private readonly transports: Map<
    string,
    mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData>
  > = new Map();
  private readonly producers: Map<string, mediasoupTypes.Producer<signalingTypes.RelationAppData>> =
    new Map();
  private readonly consumers: Map<string, mediasoupTypes.Consumer<signalingTypes.RelationAppData>> =
    new Map();
  private readonly dataProducers: Map<
    string,
    mediasoupTypes.DataProducer<signalingTypes.DataChannelAppData>
  > = new Map();
  private readonly dataConsumers: Map<
    string,
    mediasoupTypes.DataConsumer<signalingTypes.DataChannelAppData>
  > = new Map();
  private closed: boolean = false;

  private readonly log = new Logger(Peer.name);

  constructor(public readonly client: io.Socket) {
    super();
    this.peerID = randomUUIDv7();
    this.log.debug('constructor', { peerID: this.id });
    this.joinTimer = setTimeout(() => {
      this.close();
    }, config.sfuSettings.maxPeerJoinTimerSec * 1000);
    this.setClientHandlers();
    this.notify('mediasoupVersion', { version: mediasoup.version });
  }

  async consume({
    producer,
    consumerReplicas,
  }: {
    producer: mediasoupTypes.Producer<signalingTypes.RelationAppData>;
    consumerReplicas: number;
  }): Promise<void> {
    this.log.debug('consume', { peerID: this.id });
    const transport = this.consumerWebRtcTransport;
    if (transport === undefined) {
      this.log.debug('no consumer on WebRtcTransport');
      return;
    }
    let canConsume: boolean = false;
    this.emit(
      'get-can-consume',
      { producerID: producer.id, rtpCapabilities: this.rtpCapabilities },
      (_canConsume) => {
        canConsume = _canConsume;
      },
    );
    if (canConsume === undefined) {
      this.log.debug('cannot consume Producer', {
        producerID: producer.id,
      });
      return;
    }
    const consumerCount = 1 + consumerReplicas;
    for (let i = 0; i < consumerCount; ++i) {
      let consumer: mediasoupTypes.Consumer<signalingTypes.RelationAppData>;
      try {
        consumer = await transport.consume<signalingTypes.RelationAppData>({
          producerId: producer.id,
          rtpCapabilities: this.rtpCapabilities,
          enableRtx: true,
          paused: true,
          ignoreDtx: true,
          appData: {
            peerID: producer.appData.peerID,
            source: producer.appData.source,
          },
        });
      } catch (error) {
        this.log.warn(`failed to get consumer from WebRtcTransport`, {
          error,
        });
        return;
      }
      this.consumers.set(consumer.id, consumer);
      this.handleConsumer(consumer);
      try {
        this.client.emit('newConsumer', {
          peerID: consumer.appData.peerID,
          transportID: transport.id,
          consumerID: consumer.id,
          producerID: producer.id,
          kind: consumer.kind,
          rtpParameters: consumer.rtpParameters,
          type: consumer.type,
          producerPaused: consumer.producerPaused,
          consumerScore: consumer.score,
          appData: consumer.appData,
        });
        await consumer.resume();
      } catch (error) {
        this.log.warn(`failed to send and resume new consumer`, {
          error,
        });
      }
    }
  }

  async consumeData({
    dataProducer,
  }: {
    dataProducer: mediasoupTypes.DataProducer<signalingTypes.DataChannelAppData>;
  }): Promise<void> {
    this.log.debug('consumeData', {
      peerID: dataProducer.appData.peerID,
      dataProducerID: dataProducer.id,
      channel: dataProducer.appData.channel,
    });
    const transport = this.consumerWebRtcTransport;
    if (!transport) {
      this.log.debug('no consumer WebRtcTransport, cannot consume data');
      return;
    }
    let dataConsumer: mediasoupTypes.DataConsumer<signalingTypes.DataChannelAppData>;
    try {
      dataConsumer = await transport.consumeData<signalingTypes.DataChannelAppData>({
        dataProducerId: dataProducer.id,
        appData: {
          peerID: dataProducer.appData.peerID,
          channel: dataProducer.appData.channel,
        },
      });
    } catch (error) {
      this.log.warn('failed to consume data in WebRtcTransport', {
        error,
      });
      return;
    }
    this.dataConsumers.set(dataConsumer.id, dataConsumer);
    this.handleDataConsumer(dataConsumer);
    try {
      this.client.emit('newDataConsumer', {
        peerID: dataConsumer.appData.peerID,
        transportID: transport.id,
        dataConsumerID: dataConsumer.id,
        dataProducerID: dataProducer.id,
        sctpStreamParameters: dataConsumer.sctpStreamParameters!,
        label: dataConsumer.label,
        protocol: dataConsumer.protocol,
        appData: dataConsumer.appData,
      });
    } catch (error) {
      this.log.warn('failed to send new data consumer', {
        error,
      });
    }
  }

  private setClientHandlers(): void {
    this.client.on('disconnect', async () => {
      this.log.debug('client.on:disconnect', { peerID: this.id });
      this.close();
    });
    this.client.on('notification', async (req: signalingReq.NotificationRequest) => {
      try {
        await this.handleNotificationReq(req);
      } catch (error) {
        if (error instanceof SignalingError) {
          this.acceptDTO(`${error.getStatusCode}`, {
            status: 'ERROR',
            data: undefined,
            error: error.message,
          });
          return;
        }
        this.log.error('failed to handle notification', {
          error: error,
          peerID: this.id,
        });
      }
    });
    this.client.on('request', async (req: signalingReq.SocketRequest) => {
      try {
        await this.handleSocketReq(req);
      } catch (error) {
        if (error instanceof SignalingError) {
          this.acceptDTO(`${error.getStatusCode}`, {
            status: 'ERROR',
            data: undefined,
            error: error.message,
          });
          return;
        }
        this.acceptDTO('500', {
          status: 'ERROR',
          data: undefined,
          error: 'failed to process request',
        });
      }
    });
  }

  private async handleNotificationReq({
    method,
    data,
  }: signalingReq.NotificationRequest): Promise<void> {
    this.log.debug('handleNotificationReq', { peerID: this.id, method });
    switch (method) {
      case 'closeProducer': {
        const producer = this.assertAndGetProducer(data.producerID);
        producer.close();
        break;
      }
      case 'pauseProducer': {
        const producer = this.assertAndGetProducer(data.producerID);
        await producer.pause();
        break;
      }
      case 'resumeProducer': {
        const producer = this.assertAndGetProducer(data.producerID);
        await producer.resume();
        break;
      }
      case 'pauseConsumer': {
        const consumer = this.consumers.get(data.consumerID);
        await consumer?.pause();
        break;
      }
      case 'resumeConsumer': {
        const consumer = this.consumers.get(data.consumerID);
        await consumer?.resume();
        break;
      }
      case 'setConsumerPreferredLayers': {
        const consumer = this.consumers.get(data.consumerID);
        await consumer?.setPreferredLayers({
          spatialLayer: data.spatialLayer,
          temporalLayer: data.temporalLayer,
        });
        break;
      }
      case 'setConsumerPriority': {
        const consumer = this.consumers.get(data.consumerID);
        await consumer?.setPriority(data.priority);
        break;
      }
      case 'requestConsumerKeyFrame': {
        const consumer = this.consumers.get(data.consumerID);
        await consumer?.requestKeyFrame();
        break;
      }
      case 'changeDisplayName': {
        const old = this.displayName;
        this.emit('display-name-changed', {
          displayName: data.displayName,
          oldDisplayName: old,
        });
        break;
      }
      default: {
        throw new SignalingError(`unhandled peer notification`, HttpStatus.NOT_FOUND);
      }
    }
  }

  private async handleSocketReq({ method, data }: signalingReq.SocketRequest): Promise<void> {
    this.log.debug('handleSocketReq', { peerID: this.id, method });
    switch (method) {
      case 'getRouterRtpCapabilities': {
        this.emit('get-router-rtp-capabilities', (routerRtpCapabilities) => {
          this.acceptDTO<signalingRes.SocketRes.GetRouterRtpCapabilities>(method, {
            status: 'OK',
            data: {
              routerRtpCapabilities,
            },
          });
        });
        break;
      }
      case 'join': {
        if (this.joined) {
          throw new SignalingError('user already joined', HttpStatus.NOT_ACCEPTABLE);
        }
        const { displayName, device, rtpCapabilities } = data;
        this.joined = true;
        this.displayName = displayName;
        this.device = device;
        this.rtpCapabilities = rtpCapabilities;
        clearTimeout(this.joinTimer);
        this.emit('joined', (serializedPeer) => {
          this.acceptDTO<signalingRes.SocketRes.Join>(method, {
            status: 'OK',
            data: {
              peers: serializedPeer,
            },
          });
        });
        break;
      }
      case 'createWebRtcTransport': {
        const { forceTcp, disableBwe, appData } = data;
        const { direction } = appData;
        const transport = await new Promise<
          mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData>
        >((resolve, reject) => {
          this.emit(
            'create-webrtc-transport',
            { direction, forceTcp, disableBwe },
            resolve,
            reject,
          );
        });
        this.transports.set(transport.id, transport);
        this.handleTransport(transport);
        this.acceptDTO<signalingRes.SocketRes.CreateWebRtcTransport>(method, {
          status: 'OK',
          data: {
            transportID: transport.id,
            iceParameters: transport.iceParameters,
            iceCandidates: transport.iceCandidates,
            dtlsParameters: transport.dtlsParameters,
            sctpParameters: transport.sctpParameters,
          },
        });
        break;
      }
      case 'connectWebRtcTransport': {
        const { transportID, dtlsParameters } = data;
        const transport = this.assertAndGetTransport(transportID);
        await transport.connect({ dtlsParameters });
        this.acceptDTO(method, {
          status: 'OK',
          data: undefined,
        });
        break;
      }
      case 'restartIce': {
        const { transportID } = data;
        const transport = this.assertAndGetTransport(transportID);
        const iceParameters = await transport.restartIce();
        this.acceptDTO<signalingRes.SocketRes.RestartJoin>(method, {
          status: 'OK',
          data: { iceParameters },
        });
        break;
      }
      case 'produce': {
        this.assertJoin();
        const { transportID, kind, rtpParameters, appData } = data;
        const { source } = appData;
        const transport = this.assertAndGetTransport(transportID);
        const producer = await transport.produce<signalingTypes.RelationAppData>({
          kind,
          rtpParameters,
          enableMediasoupPacketIdHeaderExtension: true,
          appData: {
            peerID: this.id,
            source,
          },
        });
        this.producers.set(producer.id, producer);
        this.handleProducer(producer);
        this.emit('new-producer', { producer });
        this.acceptDTO<signalingRes.SocketRes.Produce>(method, {
          status: 'OK',
          data: {
            producerID: producer.id,
          },
        });
        break;
      }
      case 'produceData': {
        this.assertJoin();
        const { transportID, label, protocol, sctpStreamParameters, appData } = data;
        const { channel } = appData;
        const transport = this.assertAndGetTransport(transportID);
        const dataProducer = await transport.produceData<signalingTypes.DataChannelAppData>({
          sctpStreamParameters,
          label,
          protocol,
          appData: {
            peerID: this.id,
            channel,
          },
        });
        this.dataProducers.set(dataProducer.id, dataProducer);
        this.handleDataProducer(dataProducer);
        this.emit('new-data-producer', { dataProducer });
        this.acceptDTO<signalingRes.SocketRes.ProduceData>(method, {
          status: 'OK',
          data: {
            dataProducerId: dataProducer.id,
          },
        });
        break;
      }
      case 'getTransportStats': {
        const { transportID } = data;
        const transport = this.assertAndGetTransport(transportID);
        const stats = await transport.getStats();
        this.acceptDTO<signalingRes.SocketRes.GetTransportStats>(method, {
          status: 'OK',
          data: {
            stats,
          },
        });
        break;
      }
      case 'getProducerStats': {
        const { producerID } = data;
        const producer = this.assertAndGetProducer(producerID);
        const stats = await producer.getStats();
        this.acceptDTO<signalingRes.SocketRes.GetProducerStats>(method, {
          status: 'OK',
          data: {
            stats,
          },
        });
        break;
      }
      case 'getConsumerStats': {
        const { consumerID } = data;
        const consumer = this.assertAndGetConsumer(consumerID);
        const stats = await consumer.getStats();
        this.acceptDTO<signalingRes.SocketRes.GetConsumerStats>(method, {
          status: 'OK',
          data: { stats },
        });
        break;
      }
      case 'getDataProducerStats': {
        const { dataProducerID } = data;
        const dataProducer = this.assertAndGetDataProducer(dataProducerID);
        const stats = await dataProducer.getStats();
        this.acceptDTO<signalingRes.SocketRes.GetDataProducerStats>(method, {
          status: 'OK',
          data: { stats },
        });
        break;
      }
      case 'getDataConsumerStats': {
        const { dataConsumerID } = data;
        const dataConsumer = this.assertAndGetDataConsumer(dataConsumerID);
        const stats = await dataConsumer.getStats();
        this.acceptDTO<signalingRes.SocketRes.GetDataConsumerStats>(method, {
          status: 'OK',
          data: { stats },
        });
        break;
      }
      default: {
        this.acceptDTO('404', {
          status: 'ERROR',
          data: undefined,
          error: 'requested method not found',
        });
      }
    }
  }

  private assertJoin() {
    if (!this.joined) {
      throw new SignalingError('user not joined', HttpStatus.UNAUTHORIZED);
    }
  }

  private assertAndGetProducer(
    producerID: string,
  ): mediasoupTypes.Producer<signalingTypes.RelationAppData> {
    const producer = this.producers.get(producerID);
    if (producer === undefined) {
      throw new SignalingError(`producerID=${producerID} not found`, HttpStatus.NOT_FOUND);
    }
    return producer;
  }

  private assertAndGetConsumer(
    consumerID: string,
  ): mediasoupTypes.Consumer<signalingTypes.RelationAppData> {
    const consumer = this.consumers.get(consumerID);
    if (consumer === undefined) {
      throw new SignalingError(`consumerID=${consumerID} not found`, HttpStatus.NOT_FOUND);
    }
    return consumer;
  }

  private assertAndGetTransport(
    transportID: string,
  ): mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData> {
    const transport = this.transports.get(transportID);
    if (transport === undefined) {
      throw new SignalingError(`transportID=${transportID} not found`, HttpStatus.NOT_FOUND);
    }
    return transport;
  }

  private assertAndGetDataProducer(
    dataProducerID: string,
  ): mediasoupTypes.DataProducer<signalingTypes.DataChannelAppData> {
    const dataProducer = this.dataProducers.get(dataProducerID);
    if (!dataProducer) {
      throw new SignalingError(`DataProducer '${dataProducerID}' not found`, HttpStatus.NOT_FOUND);
    }
    return dataProducer;
  }

  private assertAndGetDataConsumer(
    dataConsumerID: string,
  ): mediasoupTypes.DataConsumer<signalingTypes.DataChannelAppData> {
    const dataConsumer = this.dataConsumers.get(dataConsumerID);
    if (dataConsumer === undefined) {
      throw new SignalingError(`DataConsumer '${dataConsumerID}' not found`, HttpStatus.NOT_FOUND);
    }
    return dataConsumer;
  }

  acceptDTO<T>(method: string, res: signalingRes.SocketResponseDTO<T>): void {
    this.log.debug('acceptDTO', { peerID: this.id, method });
    this.client.emit(method, res);
  }

  notify<T>(method: string, data: T): void {
    this.log.debug('notify', { peerID: this.id, method });
    this.client.emit('notification', {
      method,
      data,
    });
  }

  private handleTransport(
    transport: mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData>,
  ): void {
    const { direction } = transport.appData;
    transport.observer.on('close', () => {
      this.log.debug('transport.observer.on::close', {
        peerID: this.id,
        transportID: transport.id,
      });
      this.transports.delete(transport.id);
    });
    transport.on('icestatechange', (iceState) => {
      this.log.debug('transport.on::icestatechange', {
        peerID: this.id,
        transportID: transport.id,
      });
      if (iceState === 'disconnected' || iceState === 'closed') {
        this.log.warn('WebRtcTransport ice state changed, closing', {
          direction: direction,
          iceState: iceState,
          peerID: this.id,
          transportID: transport.id,
        });
        this.close();
      }
    });
    transport.on('dtlsstatechange', (dtlsState) => {
      this.log.debug('transport.on::dtlsstatechange', {
        peerID: this.id,
        transportID: transport.id,
      });
      if (dtlsState === 'failed' || dtlsState === 'closed') {
        this.log.warn('WebRtcTransport dtls state changed, closing', {
          direction: direction,
          dtlsState: dtlsState,
          peerID: this.id,
          transportID: transport.id,
        });
        this.close();
      }
    });
    transport.on('sctpstatechange', (sctpState) => {
      this.log.debug('transport.on::sctpstatechange', {
        peerID: this.id,
        transportID: transport.id,
      });
      if (sctpState === 'connected') {
        this.log.debug('WebRtcTransport sctp state changed', {
          direction: direction,
          sctpState: sctpState,
          peerID: this.id,
          transportID: transport.id,
        });
        this.emit('sctp-connected', direction);
      } else if (sctpState === 'failed' || sctpState === 'closed') {
        this.log.debug('WebRtcTransport sctp state changed, closing', {
          direction: direction,
          sctpState: sctpState,
          peerID: this.id,
          transportID: transport.id,
        });
        this.close();
      }
    });
  }

  private handleProducer(producer: mediasoupTypes.Producer<signalingTypes.RelationAppData>): void {
    producer.observer.on('close', () => {
      this.log.debug('producer.observer.on::close', { peerID: this.id, producerID: producer.id });
      this.producers.delete(producer.id);
    });
    producer.on('score', (score) => {
      this.log.debug('producer.observer.on::score', {
        peerID: this.id,
        producerID: producer.id,
        score,
      });
      this.notify('producerScore', { producerID: producer.id, score });
    });
  }

  private handleDataProducer(
    dataProducer: mediasoupTypes.DataProducer<signalingTypes.DataChannelAppData>,
  ): void {
    dataProducer.observer.on('close', () => {
      this.log.debug('dataProducer.observer.on::close', {
        peerID: this.id,
        dataProducerID: dataProducer.id,
      });
      this.dataProducers.delete(dataProducer.id);
    });
  }

  get id(): signalingTypes.PeerID {
    return this.peerID;
  }

  get remoteAddress(): string {
    return this.client.handshake.address;
  }

  get getDisplayName(): string {
    return this.displayName;
  }

  private get consumerWebRtcTransport():
    | mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData>
    | undefined {
    return Array.from(this.transports.values()).find(
      (transport) => transport.appData.direction === 'consumer',
    );
  }

  get getSerialize(): signalingTypes.SerializedPeer {
    this.assertJoin();
    return {
      peerID: this.id,
      displayName: this.displayName!,
      device: this.device,
      remoteAddress: this.remoteAddress,
    };
  }

  get getProducers(): mediasoupTypes.Producer<signalingTypes.RelationAppData>[] {
    return Array.from(this.producers.values());
  }

  get getChatDataProducers(): mediasoupTypes.DataProducer<signalingTypes.DataChannelAppData>[] {
    return Array.from(this.dataProducers.values()).filter(
      (dataProducer) => dataProducer.appData.channel === 'chat',
    );
  }

  private handleConsumer(consumer: mediasoupTypes.Consumer<signalingTypes.RelationAppData>): void {
    consumer.observer.on('close', () => {
      this.log.debug('consumer.observer.on::close', { peerID: this.id, consumerID: consumer.id });
      this.consumers.delete(consumer.id);
    });
    consumer.on('producerclose', () => {
      this.log.debug('consumer.observer.on::producerclose', {
        peerID: this.id,
        consumerID: consumer.id,
      });
      this.notify('consumerClosed', { consumerID: consumer.id });
    });
    consumer.on('producerpause', () => {
      this.log.debug('consumer.observer.on::producerpause', {
        peerID: this.id,
        consumerID: consumer.id,
      });
      this.notify('consumerPaused', { consumerID: consumer.id });
    });
    consumer.on('producerresume', () => {
      this.log.debug('consumer.observer.on::producerresume', {
        peerID: this.id,
        consumerID: consumer.id,
      });
      this.notify('consumerResumed', { consumerID: consumer.id });
    });
    consumer.on('score', (score) => {
      this.log.debug('consumer.observer.on::score', { peerID: this.id, consumerID: consumer.id });
      this.notify('consumerScore', { consumerID: consumer.id, score });
    });
    consumer.on('layerschange', (layers) => {
      this.log.debug('consumer.observer.on::layerschange', {
        peerID: this.id,
        consumerID: consumer.id,
      });
      this.notify('consumerLayersChanged', {
        consumerID: consumer.id,
        layers,
      });
    });
  }

  private handleDataConsumer(
    dataConsumer: mediasoupTypes.DataConsumer<signalingTypes.DataChannelAppData>,
  ): void {
    dataConsumer.observer.on('close', () => {
      this.log.debug('dataConsumer.observer.on::close', {
        peerID: this.id,
        dataConsumerID: dataConsumer.id,
      });
      this.dataConsumers.delete(dataConsumer.id);
    });
    dataConsumer.on('dataproducerclose', () => {
      this.log.debug('dataConsumer.observer.on::dataproducerclose', {
        peerID: this.id,
        dataConsumerID: dataConsumer.id,
      });
      this.notify('dataConsumerClosed', { dataConsumerID: dataConsumer.id });
    });
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.log.debug('close', { peerID: this.id });
    this.closed = true;
    this.client.disconnect(true);
    setTimeout(() => {
      for (const transport of this.transports.values()) {
        transport.close();
      }
    }, 1000);
    clearTimeout(this.joinTimer);
    this.emit('closed');
    if (this.joined) {
      this.emit('disconnected');
    }
  }
}
