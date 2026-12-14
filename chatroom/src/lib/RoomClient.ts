'use client';

import { Device } from 'mediasoup-client';
import type { types as MediasoupTypes } from 'mediasoup-client';
import { Manager, Socket } from 'socket.io-client';

import publicConfig from '@/public.config';
import { randomString } from '@/utils/random';
import type { RoomClientAPI } from '@/stores';
import type { NotificationStore } from '@/stores';
import type { MediaSource as StoreMediaSource, PeerInfo } from '@/stores/types';
import type {
  ChatPayload,
  ClientNotificationRequest,
  ClientSocketRequest,
  DataChannelAppData,
  MediaSource,
  NewConsumerEvent,
  NewDataConsumerEvent,
  NewUserEvent,
  PeerDevice,
  RelationAppData,
  SerializedPeer,
  ServerNotification,
  SocketResponseDTO,
  SocketRes,
  TransportAppData,
  ConsumerEntry,
  RemoteStreams,
  RequestWaiter,
  JoinWaiter,
  ConnectOptions,
} from '@/lib/types';

const SIGNALING_URL = publicConfig.signalingURL;
const SIGNALING_PATH = publicConfig.signalingPath;
const REQUEST_TIMEOUT = 20_000;
const JOIN_TIMEOUT = 2 * 60 * 1000;

function detectDevice(): PeerDevice {
  if (typeof navigator === 'undefined') {
    return { flag: 'unknown', name: 'unknown' };
  }
  const ua = navigator.userAgent;
  const flag: PeerDevice['flag'] = /Edg\//.test(ua)
    ? 'edge'
    : /OPR\//.test(ua)
      ? 'opera'
      : /Firefox\//.test(ua)
        ? 'firefox'
        : /Chrome\//.test(ua)
          ? 'chrome'
          : /Safari\//.test(ua)
            ? 'safari'
            : 'unknown';
  return {
    flag,
    name: ua.slice(0, 120),
  };
}

function toPeerInfo(peer: SerializedPeer): PeerInfo {
  return {
    peerID: peer.peerID,
    displayName: peer.displayName || 'Guest',
    device: peer.device,
    isAdmin: Boolean(peer.isAdmin),
    media: {
      audio: Boolean(peer.media?.audio),
      video: Boolean(peer.media?.video),
      screensharing: Boolean(peer.media?.screensharing),
    },
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'unexpected error';
}

export default class RoomClient {
  private manager: Manager | null = null;
  private socket: Socket | null = null;
  private device: Device | null = null;
  private sendTransport: MediasoupTypes.Transport<TransportAppData> | null = null;
  private recvTransport: MediasoupTypes.Transport<TransportAppData> | null = null;

  private readonly producers = new Map<MediaSource, MediasoupTypes.Producer<RelationAppData>>();
  private readonly consumers = new Map<string, ConsumerEntry>();
  private readonly dataConsumers = new Map<
    string,
    MediasoupTypes.DataConsumer<DataChannelAppData>
  >();
  private chatProducer: MediasoupTypes.DataProducer<DataChannelAppData> | null = null;

  private localStream: MediaStream | null = null;
  private localScreenStream: MediaStream | null = null;
  private readonly remoteStreams = new Map<string, RemoteStreams>();

  private readonly pendingRequests = new Map<string, RequestWaiter[]>();
  private readonly requestChains = new Map<string, Promise<unknown>>();
  private joinWaiter: JoinWaiter | null = null;

  private session = 0;
  private joined = false;
  private roomClosing = false;

  constructor(
    private readonly store: RoomClientAPI,
    private readonly notifications: NotificationStore,
  ) {}

  get isJoined(): boolean {
    return this.joined;
  }

  async connect(options: ConnectOptions): Promise<void> {
    const token = ++this.session;
    this.cleanup();
    this.roomClosing = false;
    const store = this.store.getState();
    const displayName = options.displayName.trim().slice(0, 64) || 'Guest';
    store.reset();
    store.patch({ status: 'connecting', displayName, error: null });
    try {
      await this.openSocket(token);
      this.assertActive(token);
      let roomID = options.roomID;
      let selfID: string | null = null;
      let isAdmin = options.mode === 'create';
      if (options.mode === 'create') {
        const response = await this.emitWithAck<{ roomID: string; peerID: string }>(
          'get-or-create-room',
          {
            consumerReplicas: 0,
            maxRoomDurationSec: 0,
            usePipeTransports: false,
          },
        );
        const data = this.expectOk(response);
        roomID = data.roomID;
        selfID = data.peerID;
        isAdmin = true;
      } else {
        if (!roomID) {
          throw new Error('missing room id');
        }
        const joinAccepted = this.waitForJoinAccepted(token);
        const response = await this.emitWithAck<{ peerID: string }>('join-room', {
          roomID,
          displayName,
          device: detectDevice(),
        });
        const data = this.expectOk(response);
        selfID = data.peerID;
        this.store.getState().setSelf({ roomID, selfID, displayName, isAdmin: false });
        this.store.getState().setConnection('waiting');
        await joinAccepted;
      }
      this.assertActive(token);
      if (!roomID) {
        throw new Error('could not create or find the room');
      }
      this.store.getState().setSelf({ roomID, selfID, displayName, isAdmin });
      await this.loadLocalMedia(token);
      const capabilities = await this.request<SocketRes.GetRouterRtpCapabilities>(
        'getRouterRtpCapabilities',
        {},
      );
      this.device = await Device.factory();
      await this.device.load({
        routerRtpCapabilities: capabilities.routerRtpCapabilities,
      });
      await this.createTransports();
      const joinResponse = await this.request<SocketRes.Join>('join', {
        displayName,
        device: detectDevice(),
        rtpCapabilities: this.device.recvRtpCapabilities,
      });
      this.applyPeers(joinResponse.peers);
      this.joined = true;
      this.store.getState().setConnection('connected');
      await this.publishLocalMedia();
      await this.createChatProducer();
      this.assertActive(token);

      this.notifications.success(isAdmin ? 'Room created' : 'Joined the room');
    } catch (error) {
      if (token !== this.session) {
        return;
      }
      const message = errorMessage(error);
      this.store.getState().patch({ status: 'error', error: message, exitRoom: false });
      this.notifications.error(message);
      this.joined = false;
      this.cleanup();
    }
  }

  disconnect(): void {
    this.session += 1;
    this.joined = false;
    this.cleanup();
    this.store.getState().setConnection('disconnected');
  }

  leave(): void {
    this.store.getState().doExitRoom();
    this.disconnect();
  }

  private async openSocket(token: number): Promise<void> {
    this.cleanupSocket();
    this.manager = new Manager(SIGNALING_URL, {
      autoConnect: false,
      reconnection: false,
      path: SIGNALING_PATH,
    });
    const socket = this.manager.socket('/signaling');
    this.socket = socket;
    this.attachSocketHandlers(socket, token);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('could not connect to the signaling server'));
      }, REQUEST_TIMEOUT);
      const onConnect = () => {
        cleanup();
        resolve();
      };
      const onError = (error: Error) => {
        cleanup();
        reject(new Error(error?.message || 'could not connect to the signaling server'));
      };
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('connect', onConnect);
        socket.off('connect_error', onError);
      };
      socket.once('connect', onConnect);
      socket.once('connect_error', onError);
      socket.connect();
    });
  }

  private attachSocketHandlers(socket: Socket, token: number): void {
    const responseMethods: ClientSocketRequest['method'][] = [
      'getRouterRtpCapabilities',
      'join',
      'createWebRtcTransport',
      'connectWebRtcTransport',
      'restartIce',
      'produce',
      'produceData',
      'getTransportStats',
      'getProducerStats',
      'getConsumerStats',
      'getDataProducerStats',
      'getDataConsumerStats',
    ];
    for (const method of responseMethods) {
      socket.on(method, (response: SocketResponseDTO<unknown>) => {
        this.handleResponse(method, response);
      });
    }
    socket.on('notification', (notification: ServerNotification) => {
      if (token === this.session) {
        void this.handleNotification(notification);
      }
    });
    socket.on('newConsumer', (event: NewConsumerEvent) => {
      if (token === this.session) {
        void this.handleNewConsumer(event);
      }
    });
    socket.on('newDataConsumer', (event: NewDataConsumerEvent) => {
      if (token === this.session) {
        void this.handleNewDataConsumer(event);
      }
    });
    socket.on('new-user', (event: NewUserEvent) => {
      if (token === this.session) {
        this.handleNewUser(event);
      }
    });
    for (const code of ['400', '401', '403', '404', '406', '409', '410', '429', '500']) {
      socket.on(code, (message: unknown) => {
        if (token !== this.session) {
          return;
        }
        const error = (message as { error?: unknown } | null)?.error;
        const text =
          typeof message === 'string'
            ? message
            : typeof error === 'string'
              ? error
              : `the server rejected the request (${code})`;
        this.notifications.error(text);
      });
    }

    socket.on('disconnect', (reason: string) => {
      if (token !== this.session) {
        return;
      }
      if (!this.joined) {
        if (this.joinWaiter) {
          clearTimeout(this.joinWaiter.timer);
          this.joinWaiter.reject(new Error(`connection closed: ${reason}`));
          this.joinWaiter = null;
        }
        return;
      }
      if (this.roomClosing) {
        this.notifications.info('the room was closed');
      } else {
        this.notifications.error(`connection closed: ${reason}`);
      }
      this.joined = false;
      this.store.getState().doExitRoom();
      this.disconnect();
    });
    socket.on('connect_error', (error: Error) => {
      if (token !== this.session || !this.joined) {
        return;
      }
      this.notifications.error(`signaling server unreachable: ${error.message}`);
      console.error(error);
    });
    socket.on('exception', (payload: unknown) => {
      if (token !== this.session) {
        return;
      }
      const message = (payload as { message?: unknown } | null)?.message;
      const text =
        typeof payload === 'string'
          ? payload
          : typeof message === 'string'
            ? message
            : 'the signaling server rejected the request';
      this.notifications.error(text);
    });
  }

  private cleanupSocket(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket.close();
      this.socket = null;
    }
    if (this.manager) {
      this.manager.removeAllListeners();
      this.manager = null;
    }
    this.rejectAllRequests(new Error('signaling connection closed'));
  }

  private handleResponse(method: string, response: SocketResponseDTO<unknown>): void {
    const waiters = this.pendingRequests.get(method);
    if (!waiters || waiters.length === 0) {
      return;
    }
    const waiter = waiters.shift();
    if (!waiter) {
      return;
    }
    clearTimeout(waiter.timer);
    if (response?.status === 'ERROR') {
      waiter.reject(new Error(response.error || 'request failed'));
    } else {
      waiter.resolve(response?.data);
    }
  }

  private rejectAllRequests(error: Error): void {
    for (const waiters of this.pendingRequests.values()) {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
    }
    this.pendingRequests.clear();
  }

  private request<T>(method: ClientSocketRequest['method'], data: unknown): Promise<T> {
    const previous = this.requestChains.get(method) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.sendRequest<T>(method, data));
    this.requestChains.set(
      method,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private sendRequest<T>(method: string, data: unknown): Promise<T> {
    const socket = this.socket;
    if (!socket || !socket.connected) {
      return Promise.reject(new Error('signaling connection is not ready'));
    }
    return new Promise<T>((resolve, reject) => {
      const waiter: RequestWaiter = {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: setTimeout(() => {
          const waiters = this.pendingRequests.get(method);
          const index = waiters?.indexOf(waiter) ?? -1;
          if (waiters && index >= 0) {
            waiters.splice(index, 1);
          }
          reject(new Error(`request timed out: ${method}`));
        }, REQUEST_TIMEOUT),
      };
      const waiters = this.pendingRequests.get(method) ?? [];
      waiters.push(waiter);
      this.pendingRequests.set(method, waiters);
      socket.emit('request', { method, data });
    });
  }

  private notify(method: ClientNotificationRequest['method'], data: unknown): void {
    this.socket?.emit('notification', { method, data });
  }

  private emitWithAck<T>(event: string, data: unknown): Promise<SocketResponseDTO<T>> {
    const socket = this.socket;
    if (!socket || !socket.connected) {
      return Promise.reject(new Error('signaling connection is not ready'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`request timed out: ${event}`));
      }, REQUEST_TIMEOUT);
      socket.emit(event, data, (response: SocketResponseDTO<T>) => {
        clearTimeout(timer);
        resolve(response);
      });
    });
  }

  private expectOk<T>(response: SocketResponseDTO<T> | undefined): T {
    if (!response) {
      throw new Error('empty response from the signaling server');
    }
    if (response.status === 'ERROR') {
      throw new Error(response.error || 'the signaling server rejected the request');
    }
    return response.data;
  }

  private waitForJoinAccepted(token: number): Promise<void> {
    if (this.joinWaiter) {
      clearTimeout(this.joinWaiter.timer);
      this.joinWaiter.reject(new Error('join request was replaced'));
      this.joinWaiter = null;
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.joinWaiter = null;
        reject(new Error('the host did not respond to the join request'));
      }, JOIN_TIMEOUT);
      this.joinWaiter = {
        resolve: () => {
          if (token === this.session) {
            resolve();
          }
        },
        reject,
        timer,
      };
    });
  }

  private assertActive(token: number): void {
    if (token !== this.session) {
      throw new Error('connection was cancelled');
    }
  }

  private async loadLocalMedia(token: number): Promise<void> {
    const state = this.store.getState();
    let audio = state.mic;
    let video = state.camera;
    if (!audio && !video) {
      return;
    }
    try {
      const stream = await this.getUserMedia(audio, video);
      this.assertActive(token);
      this.localStream = stream;
      this.store.getState().setLocalStream(stream);
      this.store.getState().setMic(audio && stream.getAudioTracks().length > 0);
      this.store.getState().setCamera(video && stream.getVideoTracks().length > 0);
      // Local media is read imperatively by the room UI (getLocalStream); bump the
      // version so the self-view re-renders as soon as the stream exists.
      this.store.getState().bumpMedia();
    } catch (error) {
      this.assertActive(token);
      this.store.getState().setMic(false);
      this.store.getState().setCamera(false);
      this.notifications.warn(`camera and microphone are unavailable: ${errorMessage(error)}`);
    }
  }

  private async getUserMedia(audio: boolean, video: boolean): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        !window.isSecureContext
          ? 'camera and microphone require HTTPS or localhost'
          : 'this browser does not support media capture',
      );
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: audio
          ? {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : false,
        video: video
          ? {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30, max: 30 },
            }
          : false,
      });
    } catch (error) {
      if (audio && video) {
        this.notifications.warn('camera is unavailable, continuing with microphone only');
        return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
      throw error;
    }
  }

  private async createTransports(): Promise<void> {
    const device = this.device;
    if (!device) {
      throw new Error('mediasoup device is not ready');
    }

    const sendInfo = await this.request<SocketRes.CreateWebRtcTransport>('createWebRtcTransport', {
      forceTcp: false,
      disableBwe: false,
      appData: { direction: 'producer' },
    });
    this.sendTransport = device.createSendTransport<TransportAppData>({
      id: sendInfo.transportID,
      iceParameters: sendInfo.iceParameters,
      iceCandidates: sendInfo.iceCandidates,
      dtlsParameters: sendInfo.dtlsParameters,
      sctpParameters: sendInfo.sctpParameters,
      appData: { direction: 'producer' },
    });
    this.wireTransport(this.sendTransport);

    const recvInfo = await this.request<SocketRes.CreateWebRtcTransport>('createWebRtcTransport', {
      forceTcp: false,
      disableBwe: false,
      appData: { direction: 'consumer' },
    });
    this.recvTransport = device.createRecvTransport<TransportAppData>({
      id: recvInfo.transportID,
      iceParameters: recvInfo.iceParameters,
      iceCandidates: recvInfo.iceCandidates,
      dtlsParameters: recvInfo.dtlsParameters,
      sctpParameters: recvInfo.sctpParameters,
      appData: { direction: 'consumer' },
    });
    this.wireTransport(this.recvTransport);
  }

  private wireTransport(transport: MediasoupTypes.Transport<TransportAppData>): void {
    transport.on('connect', ({ dtlsParameters }, callback, errback) => {
      void this.request('connectWebRtcTransport', {
        transportID: transport.id,
        dtlsParameters,
      }).then(
        () => callback(),
        (error: unknown) => errback(error instanceof Error ? error : new Error(String(error))),
      );
    });

    transport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
      void this.request<SocketRes.Produce>('produce', {
        transportID: transport.id,
        kind,
        rtpParameters,
        appData,
      }).then(
        ({ producerID }) => callback({ id: producerID }),
        (error: unknown) => errback(error instanceof Error ? error : new Error(String(error))),
      );
    });

    transport.on(
      'producedata',
      ({ sctpStreamParameters, label, protocol, appData }, callback, errback) => {
        void this.request<SocketRes.ProduceData>('produceData', {
          transportID: transport.id,
          sctpStreamParameters,
          label: label ?? 'chat',
          protocol: protocol ?? 'json',
          appData,
        }).then(
          ({ dataProducerId }) => callback({ id: dataProducerId }),
          (error: unknown) => errback(error instanceof Error ? error : new Error(String(error))),
        );
      },
    );

    transport.on('connectionstatechange', (connectionState) => {
      if (connectionState === 'failed') {
        this.notifications.error('media connection failed');
      }
    });
  }

  private async publishLocalMedia(): Promise<void> {
    const stream = this.localStream;
    const transport = this.sendTransport;
    if (!stream || !transport || !this.device) {
      return;
    }
    for (const track of stream.getTracks()) {
      if (track.readyState === 'ended') {
        continue;
      }
      const source: MediaSource = track.kind === 'audio' ? 'audio' : 'video';
      if (this.store.getState().blocked[source]) {
        continue;
      }
      try {
        await this.produceTrack(track, source);
      } catch (error) {
        this.notifications.warn(`could not publish ${source}: ${errorMessage(error)}`);
      }
    }
  }

  private async produceTrack(track: MediaStreamTrack, source: MediaSource): Promise<void> {
    const transport = this.sendTransport;
    if (!transport) {
      throw new Error('producer transport is not ready');
    }
    if (this.producers.has(source)) {
      return;
    }
    const producer = await transport.produce<RelationAppData>({
      track,
      appData: {
        peerID: this.store.getState().selfID ?? '',
        source,
      },
    });
    this.producers.set(source, producer);
    producer.on('transportclose', () => {
      producer.close();
      this.producers.delete(source);
    });
    producer.on('trackended', () => {
      if (!producer.closed) {
        this.notify('closeProducer', { producerID: producer.id });
      }
      if (this.producers.get(source) === producer) {
        this.producers.delete(source);
      }
      if (source === 'screensharing') {
        this.localScreenStream?.getTracks().forEach((localTrack) => localTrack.stop());
        this.localScreenStream = null;
        this.store.getState().setLocalScreenStream(null);
        this.store.getState().setScreen(false);
      } else {
        this.localStream?.removeTrack(track);
        track.stop();
        this.store.getState().setLocalStream(this.localStream);
        if (source === 'audio') {
          this.store.getState().setMic(false);
        } else {
          this.store.getState().setCamera(false);
        }
      }
      this.store.getState().bumpMedia();
    });
  }

  private async createChatProducer(): Promise<void> {
    const transport = this.sendTransport;
    if (!transport) {
      return;
    }
    try {
      this.chatProducer = await transport.produceData<DataChannelAppData>({
        label: 'chat',
        protocol: 'json',
        ordered: true,
        appData: {
          peerID: this.store.getState().selfID ?? '',
          channel: 'chat',
        },
      });
    } catch (error) {
      this.notifications.warn(`chat is unavailable: ${errorMessage(error)}`);
    }
  }

  private async handleNewConsumer(event: NewConsumerEvent): Promise<void> {
    const transport = this.recvTransport;
    if (!transport) {
      return;
    }
    try {
      const consumer = await transport.consume<RelationAppData>({
        id: event.consumerID,
        producerId: event.producerID,
        kind: event.kind,
        rtpParameters: event.rtpParameters,
        appData: event.appData,
      });
      this.consumers.set(event.consumerID, {
        consumer,
        peerID: event.peerID,
        source: event.appData.source,
      });
      const streams = this.ensureRemoteStreams(event.peerID);
      const target = event.appData.source === 'screensharing' ? streams.screen : streams.camera;
      target.addTrack(consumer.track);
      consumer.on('trackended', () => this.removeConsumer(event.consumerID));
      consumer.on('transportclose', () => this.removeConsumer(event.consumerID));
      // Re-publish the (mutated) streams so the room re-renders with the new track.
      this.store.getState().setPeerStreams(event.peerID, streams);
      this.store.getState().bumpMedia();
    } catch (error) {
      this.notifications.warn(`could not receive media: ${errorMessage(error)}`);
    }
  }

  private async handleNewDataConsumer(event: NewDataConsumerEvent): Promise<void> {
    const transport = this.recvTransport;
    if (!transport) {
      return;
    }
    try {
      const dataConsumer = await transport.consumeData<DataChannelAppData>({
        id: event.dataConsumerID,
        dataProducerId: event.dataProducerID,
        sctpStreamParameters: event.sctpStreamParameters,
        label: event.label,
        protocol: event.protocol,
        appData: event.appData,
      });
      this.dataConsumers.set(event.dataConsumerID, dataConsumer);
      dataConsumer.on('message', (raw: unknown) => {
        this.handleChatPayload(event.appData.peerID, raw);
      });
      dataConsumer.on('close', () => {
        this.dataConsumers.delete(event.dataConsumerID);
      });
    } catch (error) {
      this.notifications.warn(`could not receive chat: ${errorMessage(error)}`);
    }
  }

  private handleChatPayload(peerID: string, raw: unknown): void {
    let text = '';
    try {
      const payload = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<ChatPayload>;
      if (payload?.type !== 'chat' || typeof payload.text !== 'string') {
        return;
      }
      text = payload.text.slice(0, 2000);
    } catch {
      return;
    }
    if (!text.trim()) {
      return;
    }
    const peer = this.store.getState().peers[peerID];
    this.store.getState().addMessage({
      id: randomString(),
      peerID,
      displayName: peer?.displayName || 'Guest',
      text,
      at: Date.now(),
      self: false,
    });
  }

  private removeConsumer(consumerID: string): void {
    const entry = this.consumers.get(consumerID);
    if (!entry) {
      return;
    }
    this.consumers.delete(consumerID);
    const streams = this.remoteStreams.get(entry.peerID);
    streams?.camera.removeTrack(entry.consumer.track);
    streams?.screen.removeTrack(entry.consumer.track);
    entry.consumer.close();
    this.store.getState().bumpMedia();
  }

  private ensureRemoteStreams(peerID: string): RemoteStreams {
    let streams = this.remoteStreams.get(peerID);
    if (!streams) {
      streams = {
        camera: new MediaStream(),
        screen: new MediaStream(),
      };
      this.remoteStreams.set(peerID, streams);
      this.store.getState().setPeerStreams(peerID, streams);
    }
    return streams;
  }

  private cleanupPeerMedia(peerID: string): void {
    for (const [consumerID, entry] of this.consumers) {
      if (entry.peerID === peerID) {
        entry.consumer.close();
        this.consumers.delete(consumerID);
      }
    }
    const streams = this.remoteStreams.get(peerID);
    if (streams) {
      for (const track of streams.camera.getTracks()) {
        track.stop();
      }
      for (const track of streams.screen.getTracks()) {
        track.stop();
      }
      this.remoteStreams.delete(peerID);
      this.store.getState().setPeerStreams(peerID, null);
    }
    this.store.getState().bumpMedia();
  }

  private async handleNotification(notification: ServerNotification): Promise<void> {
    const store = this.store.getState();
    switch (notification.method) {
      case 'newPeer': {
        store.upsertPeer(toPeerInfo(notification.data.peer));
        break;
      }
      case 'peerClosed': {
        store.removePeer(notification.data.peerID);
        this.cleanupPeerMedia(notification.data.peerID);
        break;
      }
      case 'peerDisplayNameChanged': {
        const peer = store.peers[notification.data.peerId];
        if (peer) {
          store.upsertPeer({ ...peer, displayName: notification.data.displayName });
        }
        break;
      }
      case 'peerMediaChanged': {
        store.setPeerMedia(notification.data.peerID, notification.data.media);
        break;
      }
      case 'mediaControlChanged': {
        await this.handleMediaControlChanged(notification.data.source, notification.data.enabled);
        break;
      }
      case 'speakingPeers': {
        store.setSpeaking(notification.data.peerVolumes);
        break;
      }
      case 'activeSpeaker': {
        store.setActiveSpeaker(notification.data.peerID ?? null);
        break;
      }
      case 'consumerClosed': {
        this.removeConsumer(notification.data.consumerID);
        break;
      }
      case 'consumerPaused': {
        this.consumers.get(notification.data.consumerID)?.consumer.pause();
        break;
      }
      case 'consumerResumed': {
        this.consumers.get(notification.data.consumerID)?.consumer.resume();
        break;
      }
      case 'dataConsumerClosed': {
        const dataConsumer = this.dataConsumers.get(notification.data.dataConsumerID);
        dataConsumer?.close();
        this.dataConsumers.delete(notification.data.dataConsumerID);
        break;
      }
      case 'accept-join': {
        if (this.joinWaiter) {
          clearTimeout(this.joinWaiter.timer);
          this.joinWaiter.resolve();
          this.joinWaiter = null;
        }
        break;
      }
      case 'not-joined': {
        const error = new Error(notification.data.msg || 'the host rejected the join request');
        if (this.joinWaiter) {
          clearTimeout(this.joinWaiter.timer);
          this.joinWaiter.reject(error);
          this.joinWaiter = null;
        } else {
          this.failAndLeave(error);
        }
        break;
      }
      case 'removed-from-room': {
        this.failAndLeave(new Error(notification.data.msg || 'you were removed from the room'));
        break;
      }
      case 'msg': {
        if (/clos(e|ing) the room|room is closing/i.test(notification.data)) {
          this.roomClosing = true;
        }
        this.notifications.info(notification.data);
        break;
      }
      case 'mediasoupVersion':
      case 'producerScore':
      case 'consumerScore':
      case 'consumerLayersChanged': {
        break;
      }
      default: {
        break;
      }
    }
  }

  private handleNewUser(event: NewUserEvent): void {
    const data = event?.data;
    if (!data?.peerID) {
      return;
    }
    this.store.getState().addJoiningPeer({
      peerID: data.peerID,
      displayName: data.displayName || 'Guest',
      device: data.device,
      isAdmin: false,
      media: { audio: false, video: false, screensharing: false },
    });
    this.notifications.info(`${data.displayName || 'A guest'} wants to join the room`);
  }

  private async handleMediaControlChanged(
    source: StoreMediaSource,
    enabled: boolean,
  ): Promise<void> {
    const store = this.store.getState();
    store.setBlocked(source, !enabled);
    if (source === 'screensharing' && !enabled) {
      this.stopScreenShare();
      if (store.screen) {
        store.setScreen(false);
      }
      this.notifications.warn('the host disabled your screensharing');
      return;
    }
    const producer = this.producers.get(source);
    const track = this.getLocalTrack(source);
    if (enabled) {
      if (producer) {
        producer.resume();
        this.notify('resumeProducer', { producerID: producer.id });
      }
      if (track) {
        track.enabled = true;
      }
      if (source === 'audio') {
        store.setMic(Boolean(producer));
      } else if (source === 'video') {
        store.setCamera(Boolean(producer));
      } else {
        store.setScreen(Boolean(producer));
      }
      this.notifications.info(`the host enabled your ${source}`);
    } else {
      if (producer) {
        producer.pause();
      }
      if (track) {
        track.enabled = false;
      }
      if (source === 'audio') {
        store.setMic(false);
      } else if (source === 'video') {
        store.setCamera(false);
      } else {
        store.setScreen(false);
      }
      this.notifications.warn(`the host disabled your ${source}`);
    }
    store.bumpMedia();
  }

  private failAndLeave(error: Error): void {
    this.notifications.error(error.message);
    this.store.getState().doExitRoom();
    this.disconnect();
  }

  async toggleMic(): Promise<void> {
    await this.setLocalMediaEnabled('audio', !this.store.getState().mic);
  }

  async toggleCamera(): Promise<void> {
    await this.setLocalMediaEnabled('video', !this.store.getState().camera);
  }

  async toggleScreenShare(): Promise<void> {
    if (this.store.getState().screen) {
      this.stopScreenShare();
    } else {
      await this.startScreenShare();
    }
  }

  async setLocalMediaEnabled(source: 'audio' | 'video', enabled: boolean): Promise<void> {
    const store = this.store.getState();
    if (store.blocked[source]) {
      this.notifications.warn(`the room host has disabled your ${source}`);
      return;
    }
    let producer = this.producers.get(source);
    if (enabled) {
      if (!producer) {
        let stream: MediaStream | null = null;
        let addedTrack: MediaStreamTrack | null = null;
        try {
          stream = await this.getUserMedia(source === 'audio', source === 'video');
          const track =
            source === 'audio' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
          if (!track) {
            throw new Error(`no ${source} track was found`);
          }
          if (!this.localStream) {
            this.localStream = new MediaStream();
          }
          const localStreamTracks = [...this.localStream.getTracks()];
          for (const existing of localStreamTracks) {
            if (existing.kind === track.kind) {
              this.localStream.removeTrack(existing);
              existing.stop();
            }
          }
          addedTrack = track;
          this.localStream.addTrack(track);
          this.store.getState().setLocalStream(this.localStream);
          await this.produceTrack(track, source);
          producer = this.producers.get(source);
          if (!producer) {
            throw new Error(`the ${source} producer was not created`);
          }
        } catch (error) {
          if (addedTrack) {
            this.localStream?.removeTrack(addedTrack);
            addedTrack.stop();
          } else {
            stream?.getTracks().forEach((track) => track.stop());
          }
          this.notifications.error(`could not enable ${source}: ${errorMessage(error)}`);
          store.bumpMedia();
          return;
        }
      } else {
        producer.resume();
        this.notify('resumeProducer', { producerID: producer.id });
      }
      const track = this.getLocalTrack(source);
      if (track) {
        track.enabled = true;
      }
      if (source === 'audio') {
        store.setMic(true);
      } else {
        store.setCamera(true);
      }
    } else {
      if (producer) {
        producer.pause();
        this.notify('pauseProducer', { producerID: producer.id });
      }
      const track = this.getLocalTrack(source);
      if (track) {
        track.enabled = false;
      }
      if (source === 'audio') {
        store.setMic(false);
      } else {
        store.setCamera(false);
      }
    }
    store.bumpMedia();
  }

  async startScreenShare(): Promise<void> {
    if (!this.device || !this.sendTransport) {
      this.notifications.warn('media is not ready yet');
      return;
    }
    if (this.store.getState().blocked.screensharing) {
      this.notifications.warn('the room host has disabled screen sharing');
      return;
    }
    let stream: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error(
          !window.isSecureContext
            ? 'screen sharing requires HTTPS or localhost'
            : 'this browser does not support screen sharing',
        );
      }
      if (this.producers.has('screensharing')) {
        throw new Error('screen sharing is already active');
      }
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      if (!track) {
        throw new Error('no screen track was found');
      }
      this.localScreenStream = stream;
      this.store.getState().setLocalScreenStream(stream);
      await this.produceTrack(track, 'screensharing');
      if (!this.producers.has('screensharing')) {
        throw new Error('the screen producer was not created');
      }
      if (this.localScreenStream !== stream) {
        this.stopScreenShare();
        return;
      }
      track.addEventListener('ended', () => {
        this.stopScreenShare();
      });
      this.store.getState().setScreen(true);
      this.store.getState().bumpMedia();
    } catch (error) {
      if (!this.producers.has('screensharing')) {
        stream?.getTracks().forEach((track) => track.stop());
        if (this.localScreenStream === stream) {
          this.localScreenStream = null;
          this.store.getState().setLocalScreenStream(null);
        }
        this.store.getState().setScreen(false);
        this.store.getState().bumpMedia();
      }
      this.notifications.warn(`screen sharing was cancelled: ${errorMessage(error)}`);
    }
  }

  stopScreenShare(): void {
    const producer = this.producers.get('screensharing');
    if (producer) {
      this.notify('closeProducer', { producerID: producer.id });
      producer.close();
      this.producers.delete('screensharing');
    }
    this.localScreenStream?.getTracks().forEach((track) => track.stop());
    this.localScreenStream = null;
    this.store.getState().setLocalScreenStream(null);
    this.store.getState().setScreen(false);
    this.store.getState().bumpMedia();
  }

  private getLocalTrack(source: MediaSource): MediaStreamTrack | undefined {
    if (source === 'screensharing') {
      return this.localScreenStream?.getVideoTracks()[0];
    }
    const tracks =
      source === 'audio' ? this.localStream?.getAudioTracks() : this.localStream?.getVideoTracks();
    return tracks?.[0];
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  getLocalScreenStream(): MediaStream | null {
    return this.localScreenStream;
  }

  getPeerStream(peerID: string, source: 'camera' | 'screen' = 'camera'): MediaStream | null {
    return this.remoteStreams.get(peerID)?.[source] ?? null;
  }

  sendChat(text: string): void {
    const value = text.trim().slice(0, 2000);
    if (!value) {
      return;
    }
    if (!this.chatProducer || this.chatProducer.readyState !== 'open') {
      this.notifications.warn('chat is not connected yet');
      return;
    }
    const payload: ChatPayload = {
      type: 'chat',
      text: value,
      at: Date.now(),
    };
    try {
      this.chatProducer.send(JSON.stringify(payload));
      const state = this.store.getState();
      state.addMessage({
        id: randomString(),
        peerID: state.selfID ?? 'self',
        displayName: state.displayName || 'You',
        text: value,
        at: payload.at,
        self: true,
      });
    } catch (error) {
      this.notifications.error(`could not send message: ${errorMessage(error)}`);
    }
  }

  changeDisplayName(displayName: string): void {
    const value = displayName.trim().slice(0, 64);
    if (!value) {
      return;
    }
    this.notify('changeDisplayName', { displayName: value });
    this.store.getState().patch({ displayName: value });
  }

  async acceptUser(peerID: string): Promise<void> {
    await this.adminAction('accept-new-user', { status: 'accept', peerID });
    this.store.getState().removeJoiningPeer(peerID);
    this.notifications.success('user accepted');
  }

  async rejectUser(peerID: string): Promise<void> {
    await this.adminAction('accept-new-user', { status: 'reject', peerID });
    this.store.getState().removeJoiningPeer(peerID);
    this.notifications.info('user rejected');
  }

  async kickUser(peerID: string): Promise<void> {
    await this.adminAction('remove-user', { peerID });
    this.notifications.info('user removed');
  }

  async setUserMedia(peerID: string, source: MediaSource, enabled: boolean): Promise<void> {
    await this.adminAction('set-user-media', { peerID, source, enabled });
    this.notifications.success(`${source} ${enabled ? 'enabled' : 'disabled'} for the user`);
  }

  async endRoom(): Promise<void> {
    await this.adminAction('close-room', {});
    this.leave();
  }

  private async adminAction(event: string, data: Record<string, unknown>): Promise<void> {
    const roomID = this.store.getState().roomID;
    if (!roomID) {
      throw new Error('room is not ready');
    }
    try {
      const response = await this.emitWithAck<undefined>(event, { roomID, ...data });
      this.expectOk(response);
    } catch (error) {
      this.notifications.error(errorMessage(error));
      throw error;
    }
  }

  private applyPeers(peers: SerializedPeer[]): void {
    this.store.getState().setPeers(peers.map(toPeerInfo));
  }

  private cleanup(): void {
    for (const producer of this.producers.values()) {
      try {
        producer.close();
      } catch {
        // ignore
      }
    }
    this.producers.clear();

    for (const entry of this.consumers.values()) {
      try {
        entry.consumer.close();
      } catch {
        // ignore
      }
    }
    this.consumers.clear();

    for (const dataConsumer of this.dataConsumers.values()) {
      try {
        dataConsumer.close();
      } catch {
        // ignore
      }
    }
    this.dataConsumers.clear();

    if (this.chatProducer) {
      try {
        this.chatProducer.close();
      } catch {
        // ignore
      }
      this.chatProducer = null;
    }

    if (this.sendTransport) {
      try {
        this.sendTransport.close();
      } catch {
        // ignore
      }
      this.sendTransport = null;
    }
    if (this.recvTransport) {
      try {
        this.recvTransport.close();
      } catch {
        // ignore
      }
      this.recvTransport = null;
    }
    this.device = null;

    this.localStream?.getTracks().forEach((track) => track.stop());
    this.localStream = null;
    this.store.getState().setLocalStream(null);
    this.localScreenStream?.getTracks().forEach((track) => track.stop());
    this.localScreenStream = null;
    this.store.getState().setLocalScreenStream(null);

    for (const streams of this.remoteStreams.values()) {
      streams.camera.getTracks().forEach((track) => track.stop());
      streams.screen.getTracks().forEach((track) => track.stop());
    }
    this.remoteStreams.clear();
    for (const peerID of Object.keys(this.store.getState().peerStreams)) {
      this.store.getState().setPeerStreams(peerID, null);
    }

    if (this.joinWaiter) {
      clearTimeout(this.joinWaiter.timer);
      this.joinWaiter.reject(new Error('connection was closed'));
      this.joinWaiter = null;
    }

    this.cleanupSocket();
    this.requestChains.clear();
    this.store.getState().bumpMedia();
  }
}
