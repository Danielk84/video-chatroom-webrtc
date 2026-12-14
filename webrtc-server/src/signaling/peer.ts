import { EventEmitter } from 'node:events';
import { randomUUIDv7 } from 'node:crypto';
import type { Socket } from 'socket.io';
import { HttpStatus, Logger } from '@nestjs/common';
import * as mediasoup from 'mediasoup';
import type { types as mediasoupTypes } from 'mediasoup';

import config from '@/config.js';
import { SignalingError } from '@/signaling/errors.js';
import { normalizeDisplayName } from '@/signaling/utils.js';
import type * as signalingTypes from '@/signaling/types.js';
import type * as signalingRes from '@/signaling/res.js';
import type * as signalingReq from '@/signaling/req.js';

const browserFlags = [
  'chrome',
  'firefox',
  'safari',
  'opera',
  'edge',
  'aiortc',
  'ffmpeg',
  'gstreamer',
  'unknown',
];

const ICE_DISCONNECTED_GRACE_MS = 15_000;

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
  'media-state-changed': [];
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
  private accepted: boolean = false;
  private displayName: string;
  private device: signalingTypes.PeerDevice;
  private rtpCapabilities: mediasoupTypes.RtpCapabilities;
  private isAdmin: boolean = false;
  private readonly blockedSources: Set<signalingTypes.MediaSource> = new Set();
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

  constructor(public readonly client: Socket) {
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
    if (!canConsume) {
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
          this.acceptDTO(req.method, {
            status: 'ERROR',
            data: undefined,
            error: error.message,
          });
          return;
        }
        this.log.error('failed to process request', {
          error,
          peerID: this.id,
          method: req.method,
        });
        this.acceptDTO(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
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
    this.assertJoin();
    this.log.debug('handleNotificationReq', { peerID: this.id, method });
    switch (method) {
      case 'closeProducer': {
        const producer = this.assertAndGetProducer(data.producerID);
        producer.close();
        this.emit('media-state-changed');
        break;
      }
      case 'pauseProducer': {
        const producer = this.assertAndGetProducer(data.producerID);
        await producer.pause();
        this.emit('media-state-changed');
        break;
      }
      case 'resumeProducer': {
        const producer = this.assertAndGetProducer(data.producerID);
        if (this.blockedSources.has(producer.appData.source)) {
          throw new SignalingError(
            `the room admin has disabled your ${producer.appData.source}`,
            HttpStatus.FORBIDDEN,
          );
        }
        await producer.resume();
        this.emit('media-state-changed');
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
        const { spatialLayer, temporalLayer } = data;
        if (
          !Number.isInteger(spatialLayer) ||
          spatialLayer < 0 ||
          !Number.isInteger(temporalLayer) ||
          temporalLayer < 0
        ) {
          throw new SignalingError('invalid preferred layers', HttpStatus.BAD_REQUEST);
        }
        await consumer?.setPreferredLayers({ spatialLayer, temporalLayer });
        break;
      }
      case 'setConsumerPriority': {
        const consumer = this.consumers.get(data.consumerID);
        const { priority } = data;
        if (!Number.isInteger(priority) || priority < 0 || priority > 255) {
          throw new SignalingError('invalid consumer priority', HttpStatus.BAD_REQUEST);
        }
        await consumer?.setPriority(priority);
        break;
      }
      case 'requestConsumerKeyFrame': {
        const consumer = this.consumers.get(data.consumerID);
        await consumer?.requestKeyFrame();
        break;
      }
      case 'changeDisplayName': {
        const displayName = normalizeDisplayName(data?.displayName);
        if (!displayName) {
          throw new SignalingError('invalid display name', HttpStatus.BAD_REQUEST);
        }
        const old = this.displayName;
        this.displayName = displayName;
        this.emit('display-name-changed', {
          displayName,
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
        this.assertAccepted();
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
        this.assertAccepted();
        if (this.joined) {
          throw new SignalingError('user already joined', HttpStatus.NOT_ACCEPTABLE);
        }
        const { device, rtpCapabilities } = data;
        const normalizedName = normalizeDisplayName(data?.displayName);
        if (!normalizedName) {
          throw new SignalingError('invalid display name', HttpStatus.BAD_REQUEST);
        }
        if (!rtpCapabilities || typeof rtpCapabilities !== 'object') {
          throw new SignalingError('invalid rtp capabilities', HttpStatus.BAD_REQUEST);
        }
        if (device !== undefined) {
          if (
            !device ||
            typeof device.name !== 'string' ||
            device.name.length > 120 ||
            !browserFlags.includes(device.flag) ||
            (device.version !== undefined &&
              (typeof device.version !== 'string' || device.version.length > 40))
          ) {
            throw new SignalingError('invalid device information', HttpStatus.BAD_REQUEST);
          }
        }
        this.joined = true;
        this.displayName = normalizedName;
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
        this.assertAccepted();
        const { forceTcp, disableBwe, appData } = data;
        const direction = appData?.direction;
        if (direction !== 'producer' && direction !== 'consumer') {
          throw new SignalingError('invalid transport direction', HttpStatus.BAD_REQUEST);
        }
        if (this.findTransportByDirection(direction) !== undefined) {
          throw new SignalingError(`a ${direction} transport already exists`, HttpStatus.CONFLICT);
        }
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
        this.assertJoin();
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
        this.assertJoin();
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
        const source = appData?.source;
        if (!rtpParameters || typeof rtpParameters !== 'object') {
          throw new SignalingError('invalid rtp parameters', HttpStatus.BAD_REQUEST);
        }
        const transport = this.assertAndGetTransport(transportID);
        if (transport.appData.direction !== 'producer') {
          throw new SignalingError('not a producer transport', HttpStatus.FORBIDDEN);
        }
        if (source !== 'audio' && source !== 'video' && source !== 'screensharing') {
          throw new SignalingError('invalid media source', HttpStatus.BAD_REQUEST);
        }
        if (source === 'audio' && kind !== 'audio') {
          throw new SignalingError('audio source must be an audio track', HttpStatus.BAD_REQUEST);
        }
        if (source !== 'audio' && kind !== 'video') {
          throw new SignalingError('video source must be a video track', HttpStatus.BAD_REQUEST);
        }
        if (this.blockedSources.has(source)) {
          throw new SignalingError(`the room admin has disabled ${source}`, HttpStatus.FORBIDDEN);
        }
        for (const existing of this.producers.values()) {
          if (!existing.closed && existing.appData.source === source) {
            throw new SignalingError(`a ${source} producer already exists`, HttpStatus.CONFLICT);
          }
        }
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
        this.emit('media-state-changed');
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
        const channel = appData?.channel;
        if (channel !== 'chat' && channel !== 'bot') {
          throw new SignalingError('invalid data channel', HttpStatus.BAD_REQUEST);
        }
        if (typeof label !== 'string' || label.length > 64) {
          throw new SignalingError('invalid data channel label', HttpStatus.BAD_REQUEST);
        }
        if (typeof protocol !== 'string' || protocol.length > 64) {
          throw new SignalingError('invalid data channel protocol', HttpStatus.BAD_REQUEST);
        }
        for (const existing of this.dataProducers.values()) {
          if (!existing.closed && existing.appData.channel === channel) {
            throw new SignalingError(
              `a ${channel} data producer already exists`,
              HttpStatus.CONFLICT,
            );
          }
        }
        const transport = this.assertAndGetTransport(transportID);
        if (transport.appData.direction !== 'producer') {
          throw new SignalingError('not a producer transport', HttpStatus.FORBIDDEN);
        }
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
        this.assertJoin();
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
        this.assertJoin();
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
        this.assertJoin();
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
        this.assertJoin();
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
        this.assertJoin();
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
        throw new SignalingError('requested method not found', HttpStatus.NOT_FOUND);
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

  private findTransportByDirection(
    direction: signalingTypes.TransportDirection,
  ): mediasoupTypes.WebRtcTransport<signalingTypes.TransportAppData> | undefined {
    return Array.from(this.transports.values()).find(
      (transport) => transport.appData.direction === direction,
    );
  }

  markAsAdmin(): void {
    this.isAdmin = true;
  }

  markAsAccepted(): void {
    this.accepted = true;
  }

  private assertAccepted(): void {
    if (!this.accepted) {
      throw new SignalingError('waiting for the room host to accept you', HttpStatus.FORBIDDEN);
    }
  }

  getMediaState(): signalingTypes.MediaState {
    const state: signalingTypes.MediaState = {
      audio: false,
      video: false,
      screensharing: false,
    };
    for (const producer of this.producers.values()) {
      if (producer.closed || producer.paused) {
        continue;
      }
      const { source } = producer.appData;
      if (source in state) {
        state[source] = true;
      }
    }
    return state;
  }

  get isMediaBlocked(): boolean {
    return this.blockedSources.size > 0;
  }

  isSourceBlocked(source: signalingTypes.MediaSource): boolean {
    return this.blockedSources.has(source);
  }

  async setMediaEnabled(source: signalingTypes.MediaSource, enabled: boolean): Promise<void> {
    if (enabled) {
      this.blockedSources.delete(source);
    } else {
      this.blockedSources.add(source);
    }
    for (const producer of this.producers.values()) {
      if (producer.appData.source !== source || producer.closed) {
        continue;
      }
      try {
        if (enabled) {
          await producer.resume();
        } else {
          await producer.pause();
        }
      } catch (error) {
        this.log.warn('failed to change producer state', { error, producerID: producer.id });
      }
    }
    this.notify('mediaControlChanged', { source, enabled });
    this.emit('media-state-changed');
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
    let iceDisconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const clearIceDisconnectTimer = () => {
      if (iceDisconnectTimer) {
        clearTimeout(iceDisconnectTimer);
        iceDisconnectTimer = undefined;
      }
    };
    transport.observer.on('close', () => {
      clearIceDisconnectTimer();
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
        iceState,
      });
      if (iceState === 'connected' || iceState === 'completed') {
        clearIceDisconnectTimer();
        return;
      }
      if (iceState === 'disconnected') {
        if (iceDisconnectTimer) {
          return;
        }
        this.log.warn('WebRtcTransport ice disconnected, waiting for recovery', {
          direction: direction,
          peerID: this.id,
          transportID: transport.id,
          graceMs: ICE_DISCONNECTED_GRACE_MS,
        });
        iceDisconnectTimer = setTimeout(() => {
          iceDisconnectTimer = undefined;
          if (transport.closed || this.closed) {
            return;
          }
          this.log.warn('WebRtcTransport ice stayed disconnected, closing', {
            direction: direction,
            peerID: this.id,
            transportID: transport.id,
          });
          this.close();
        }, ICE_DISCONNECTED_GRACE_MS);
        iceDisconnectTimer.unref?.();
        return;
      }
      if (iceState === 'closed') {
        clearIceDisconnectTimer();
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
        this.log.warn('WebRtcTransport sctp state changed', {
          direction: direction,
          sctpState: sctpState,
          peerID: this.id,
          transportID: transport.id,
        });
      }
    });
  }

  private handleProducer(producer: mediasoupTypes.Producer<signalingTypes.RelationAppData>): void {
    producer.observer.on('close', () => {
      this.log.debug('producer.observer.on::close', { peerID: this.id, producerID: producer.id });
      this.producers.delete(producer.id);
      this.emit('media-state-changed');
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

  get getIsAdmin(): boolean {
    return this.isAdmin;
  }

  get isJoined(): boolean {
    return this.joined;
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
      isAdmin: this.isAdmin,
      media: this.getMediaState(),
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
