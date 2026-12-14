import { EventEmitter } from 'node:events';
import type { Server, Socket } from 'socket.io';
import { HttpStatus, Logger } from '@nestjs/common';
import type { types as mediasoupTypes } from 'mediasoup';
import { AwaitQueue } from 'awaitqueue';

import config from '@/config.js';
import Peer from '@/signaling/peer.js';
import { SignalingError } from '@/signaling/errors.js';
import { normalizeDisplayName } from '@/signaling/utils.js';
import type * as signalingTypes from '@/signaling/types.js';

const MAX_ROOM_PEERS = 100;
const MAX_JOINING_PEERS = 50;

type RoomCreateOptions = {
  roomID: signalingTypes.RoomID;
  socketServer: Server;
  admin: Peer;
  consumerReplicas: number;
  usePipeTransports: boolean;
  maxRoomDurationSec: number;
  producerRouter: mediasoupTypes.Router;
  consumerRouter: mediasoupTypes.Router;
  producerWebRtcServer: mediasoupTypes.WebRtcServer;
  consumerWebRtcServer: mediasoupTypes.WebRtcServer;
};

type RoomConstructorOptions = {
  audioLevelObserver: mediasoupTypes.AudioLevelObserver;
  activeSpeakerObserver: mediasoupTypes.ActiveSpeakerObserver;
} & RoomCreateOptions;

type RoomEvents = {
  closed: [];
};

export default class Room extends EventEmitter<RoomEvents> {
  private readonly joiningPeers: Map<signalingTypes.PeerID, Peer> = new Map();
  private readonly peers: Map<signalingTypes.PeerID, Peer> = new Map();
  private readonly queueTasks: AwaitQueue = new AwaitQueue();
  private roomLimiterTimer: ReturnType<typeof setTimeout>;
  private closed: boolean = false;

  private roomID: signalingTypes.RoomID;
  private socketServer: Server;
  public admin: Peer;
  private consumerReplicas: number;
  private usePipeTransports: boolean;
  private producerRouter: mediasoupTypes.Router;
  private consumerRouter: mediasoupTypes.Router;
  private consumerRouterRtpCapabilities: mediasoupTypes.RouterRtpCapabilities;
  private producerWebRtcServer: mediasoupTypes.WebRtcServer;
  private consumerWebRtcServer: mediasoupTypes.WebRtcServer;
  private audioLevelObserver: mediasoupTypes.AudioLevelObserver;
  private activeSpeakerObserver: mediasoupTypes.ActiveSpeakerObserver;
  private createdAt: Date;

  private readonly log = new Logger(Room.name);

  public static async create({
    roomID,
    socketServer,
    admin,
    consumerReplicas,
    usePipeTransports,
    maxRoomDurationSec,
    producerRouter,
    consumerRouter,
    producerWebRtcServer,
    consumerWebRtcServer,
  }: RoomCreateOptions): Promise<Room> {
    const audioLevelObserver = await producerRouter.createAudioLevelObserver(
      config.sfuSettings.audioLevelObserver,
    );
    const activeSpeakerObserver = await producerRouter.createActiveSpeakerObserver();
    const room = new Room({
      roomID,
      socketServer,
      admin,
      consumerReplicas,
      usePipeTransports,
      maxRoomDurationSec,
      producerRouter,
      consumerRouter,
      producerWebRtcServer,
      consumerWebRtcServer,
      audioLevelObserver,
      activeSpeakerObserver,
    });
    return room;
  }

  private constructor({
    roomID,
    socketServer,
    admin,
    consumerReplicas,
    usePipeTransports,
    maxRoomDurationSec,
    producerRouter,
    consumerRouter,
    producerWebRtcServer,
    consumerWebRtcServer,
    audioLevelObserver,
    activeSpeakerObserver,
  }: RoomConstructorOptions) {
    super();
    this.roomID = roomID;
    this.socketServer = socketServer;
    this.admin = admin;
    this.consumerReplicas = consumerReplicas;
    this.usePipeTransports = usePipeTransports;
    this.producerRouter = producerRouter;
    this.consumerRouter = consumerRouter;
    this.consumerRouterRtpCapabilities = this.consumerRouter.rtpCapabilities;
    this.producerWebRtcServer = producerWebRtcServer;
    this.consumerWebRtcServer = consumerWebRtcServer;
    this.audioLevelObserver = audioLevelObserver;
    this.activeSpeakerObserver = activeSpeakerObserver;
    this.createdAt = new Date();
    this.admin.markAsAdmin();
    if (maxRoomDurationSec > 0) {
      this.roomLimiterTimer = setTimeout(() => {
        this.log.debug('closing time limited room', { roomID });
        this.broadcastMsg('notification', {
          method: 'msg',
          data: 'the room maximum duration has been exceeded',
        });
        this.close();
      }, maxRoomDurationSec * 1000);
    } else {
      this.log.debug('creating unlimited room', { roomID });
    }
    this.handleProducerRouter();
    this.handleConsumerRouter();
    this.handleProducerWebRtcServer();
    this.handleConsumerWebRtcServer();
    this.handleAudioLevelObserver();
    this.handleActiveSpeakerObserver();
    this.handlePeer(this.admin);
    this.addPeer(this.admin).catch((error: unknown) => {
      this.log.error('failed to add the room admin', { roomID: this.roomID, error });
      this.close();
    });
  }

  addJoiningPeer(
    client: Socket,
    info?: { displayName?: string; device?: signalingTypes.PeerDevice },
  ): Peer {
    if (
      this.getPeerIDFromJoiningPeer(client) !== undefined ||
      this.getPeerIDFromPeer(client) !== undefined
    ) {
      throw new SignalingError(
        'peerID already exists in room and joining queue',
        HttpStatus.CONFLICT,
      );
    }
    if (this.closed) {
      throw new SignalingError('room is closed', HttpStatus.GONE);
    }
    if (this.peers.size >= MAX_ROOM_PEERS) {
      throw new SignalingError('the room is full', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (this.joiningPeers.size >= MAX_JOINING_PEERS) {
      throw new SignalingError(
        'too many pending join requests, please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const peer = new Peer(client);
    this.log.debug('addJoiningPeer()', { peerID: peer.id });
    this.joiningPeers.set(peer.id, peer);
    this.handlePeer(peer);
    this.enqueue(async () => {
      this.admin.acceptDTO('new-user', {
        status: 'OK',
        data: {
          peerID: peer.id,
          displayName: normalizeDisplayName(info?.displayName) || undefined,
          device: info?.device,
        },
      });
    });
    return peer;
  }

  acceptPeer(peerID: signalingTypes.PeerID, client: Socket): Promise<void> {
    if (!this.isAdmin(client)) {
      return Promise.reject(new SignalingError('not permitted operation', HttpStatus.FORBIDDEN));
    }
    if (!this.joiningPeers.has(peerID)) {
      return Promise.reject(new SignalingError('PeerID not found', HttpStatus.NOT_FOUND));
    }
    return this.queueTasks.push(async () => {
      this.log.debug('acceptPeer()', { accepted_peerID: peerID, client_peerID: this.admin.id });
      if (this.closed) {
        throw new SignalingError('room is closed', HttpStatus.GONE);
      }
      const peer = this.joiningPeers.get(peerID);
      if (!peer) {
        throw new SignalingError('PeerID not found', HttpStatus.NOT_FOUND);
      }
      await this.addPeer(peer);
      this.joiningPeers.delete(peerID);
      peer.notify('accept-join', 'accepted joining');
    });
  }

  rejectPeer(peerID: signalingTypes.PeerID, client: Socket): Promise<void> {
    if (!this.isAdmin(client)) {
      return Promise.reject(new SignalingError('not permitted operation', HttpStatus.FORBIDDEN));
    }
    if (!this.joiningPeers.has(peerID)) {
      return Promise.reject(new SignalingError('PeerID not found', HttpStatus.NOT_FOUND));
    }
    return this.queueTasks.push(async () => {
      const peer = this.joiningPeers.get(peerID);
      if (!peer) {
        return;
      }
      this.joiningPeers.delete(peerID);
      peer.notify('not-joined', { msg: 'joining request rejected' });
      peer.close();
    });
  }

  private async addPeer(peer: Peer): Promise<void> {
    if (this.peers.has(peer.id)) {
      throw new SignalingError('peerID already exists in room', HttpStatus.NOT_ACCEPTABLE);
    }
    this.peers.set(peer.id, peer);
    peer.markAsAccepted();
    try {
      await peer.client.join(this.roomID);
    } catch (error) {
      this.peers.delete(peer.id);
      peer.close();
      throw error;
    }
  }

  removePeer(peerID: signalingTypes.PeerID, client: Socket, reason?: string): Promise<void> {
    const issuerID = this.getPeerIDFromPeer(client);
    if (issuerID === undefined) {
      return Promise.reject(
        new SignalingError('user not registered in room', HttpStatus.FORBIDDEN),
      );
    }
    if (!this.isAdmin(issuerID) && peerID !== issuerID) {
      this.log.warn('non-admin user tried to remove another peer', {
        ip: client.handshake.address,
      });
      return Promise.reject(new SignalingError('not permitted operation', HttpStatus.FORBIDDEN));
    }
    const peer = this.peers.get(peerID);
    if (peer === undefined) {
      return Promise.reject(new SignalingError('peerID does not exist', HttpStatus.NOT_FOUND));
    }
    this.peers.delete(peerID);
    peer.notify('removed-from-room', { msg: reason ?? 'you were removed from the room' });
    return this.queueTasks.push(async () => {
      this.log.debug('removePeer()', { removedPeerID: peerID, clientPeerID: issuerID });
      await peer.client.leave(this.roomID);
      peer.close();
    });
  }

  async setPeerMedia(
    peerID: signalingTypes.PeerID,
    source: signalingTypes.MediaSource,
    enabled: boolean,
    client: Socket,
  ): Promise<void> {
    if (!this.isAdmin(client)) {
      throw new SignalingError('not permitted operation', HttpStatus.FORBIDDEN);
    }
    const peer = this.peers.get(peerID);
    if (peer === undefined) {
      throw new SignalingError('peerID does not exist', HttpStatus.NOT_FOUND);
    }
    await peer.setMediaEnabled(source, enabled);
  }

  broadcastMsg<T>(ev: string, msg: T): void {
    this.enqueue(() => {
      this.log.debug('broadcastMsg()', { ev });
      this.socketServer.to(this.roomID).emit(ev, msg);
    });
  }

  private enqueue(task: () => Promise<void> | void): void {
    void this.queueTasks.push(task).catch((error: unknown) => {
      if (error instanceof SignalingError) {
        this.log.warn('room task failed', { roomID: this.roomID, error: error.message });
        return;
      }
      this.log.error('room task failed', { roomID: this.roomID, error });
    });
  }

  private isAdmin(issue: signalingTypes.PeerID | Socket): boolean {
    if (typeof issue === 'string') {
      return this.admin.id === issue;
    }
    return this.admin.client === issue;
  }

  private handleProducerRouter(): void {
    this.producerRouter.observer.on('close', () => {
      this.log.debug('producerRouter.observer.on::close');
      this.close();
    });
  }

  private handleConsumerRouter(): void {
    this.consumerRouter.observer.on('close', () => {
      this.log.debug('consumerRouter.observer.on::close');
      this.close();
    });
  }

  private handleProducerWebRtcServer(): void {
    this.producerWebRtcServer.observer.on('close', () => {
      this.log.debug('producerWebRtcServer.observer.on::close');
      this.close();
    });
  }

  private handleConsumerWebRtcServer(): void {
    this.consumerWebRtcServer.observer.on('close', () => {
      this.log.debug('consumerWebRtcServer.observer.on::close');
      this.close();
    });
  }

  private handleAudioLevelObserver(): void {
    this.audioLevelObserver.on('volumes', (volumes) => {
      const peerVolumes = volumes.map(({ producer, volume }) => {
        const { peerID } = producer.appData as signalingTypes.RelationAppData;
        return {
          peerID,
          volume,
        };
      });
      this.broadcastMsg('notification', {
        method: 'speakingPeers',
        data: { peerVolumes },
      });
    });
    this.audioLevelObserver.on('silence', () => {
      this.broadcastMsg('notification', {
        method: 'speakingPeers',
        data: { peerVolumes: [] },
      });
      this.broadcastMsg('notification', {
        method: 'activeSpeaker',
        data: { peerID: undefined },
      });
    });
  }

  private handleActiveSpeakerObserver(): void {
    this.activeSpeakerObserver.on('dominantspeaker', ({ producer }) => {
      const { peerID } = producer.appData as signalingTypes.RelationAppData;
      this.broadcastMsg('notification', {
        method: 'activeSpeaker',
        data: { peerID },
      });
    });
  }

  mayCloseExistingPeer(peerID: signalingTypes.PeerID): void {
    const existingPeer = this.peers.get(peerID);
    if (existingPeer) {
      this.log.warn('there is already a Peer with same peerID, closing it', { peerID });
      existingPeer.close();
    }
    const existingJoiningPeer = this.joiningPeers.get(peerID);
    if (existingJoiningPeer) {
      this.log.warn('there is already a joining Peer with same peerId, closing it', { peerID });
      existingJoiningPeer.close();
    }
  }

  private handlePeer(peer: Peer): void {
    peer.on('closed', () => {
      this.enqueue(() => {
        this.log.debug('peer.on::close', { peerID: peer.id });
        const wasJoining = this.joiningPeers.delete(peer.id);
        this.peers.delete(peer.id);
        if (wasJoining && this.admin.id !== peer.id) {
          this.admin.notify('peerClosed', { peerID: peer.id });
        }
        if (this.admin.id === peer.id) {
          this.log.debug('room admin left, closing room', { roomID: this.roomID });
          this.broadcastMsg('notification', {
            method: 'msg',
            data: 'the room host left, closing the room',
          });
          this.close();
          return;
        }
        this.mayClose();
      });
    });
    peer.on('joined', (callback) => {
      this.enqueue(() => {
        this.log.debug('peer.on::joined', { peerID: peer.id });
        const otherPeers = this.getOtherPeers(peer);
        callback(
          otherPeers.map((otherPeer) => {
            return otherPeer.getSerialize;
          }),
        );
        for (const otherPeer of otherPeers) {
          otherPeer.notify('newPeer', { peer: peer.getSerialize });
          for (const producer of otherPeer.getProducers) {
            void peer.consume({
              producer,
              consumerReplicas: this.consumerReplicas,
            });
          }
          for (const chatDataProducer of otherPeer.getChatDataProducers) {
            void peer.consumeData({ dataProducer: chatDataProducer });
          }
        }
      });
    });
    peer.on('disconnected', () => {
      this.log.debug('peer.on::disconnected', { peerID: peer.id });
      const otherPeers = this.getOtherPeers(peer);
      for (const otherPeer of otherPeers) {
        otherPeer.notify('peerClosed', { peerID: peer.id });
      }
    });
    peer.on('sctp-connected', (direction) => {
      this.log.debug('peer.on::sctp-connected', { peerID: peer.id });
      if (direction == 'consumer') {
        peer.notify('msg', `Welcome ${peer.getDisplayName}!`);
      }
    });
    peer.on('get-router-rtp-capabilities', (callback) => {
      callback(this.consumerRouterRtpCapabilities);
    });
    peer.on(
      'create-webrtc-transport',
      async ({ direction, forceTcp, disableBwe }, resolve, reject) => {
        this.log.debug('peer.on::create-webrtc-transport', { peerID: peer.id, direction });
        try {
          let mediasoupRouter: mediasoupTypes.Router;
          let mediasoupWebRtcServer: mediasoupTypes.WebRtcServer;
          switch (direction) {
            case 'producer': {
              mediasoupRouter = this.producerRouter;
              mediasoupWebRtcServer = this.producerWebRtcServer;
              break;
            }
            case 'consumer': {
              mediasoupRouter = this.consumerRouter;
              mediasoupWebRtcServer = this.consumerWebRtcServer;
              break;
            }
            default: {
              throw new SignalingError(`invalid transport direction`, HttpStatus.NOT_FOUND);
            }
          }
          const transport =
            await mediasoupRouter.createWebRtcTransport<signalingTypes.TransportAppData>(
              config.sfuSettings.webRtcTransportOptions(
                forceTcp as boolean,
                disableBwe as boolean,
                { direction },
                mediasoupWebRtcServer,
              ),
            );
          const { maxIncomingBitrate } = config.sfuSettings.additionalWebRtcTransportOptions ?? {};
          if (maxIncomingBitrate) {
            transport.setMaxIncomingBitrate(maxIncomingBitrate).catch((error) => {
              this.log.warn('transport.setMaxIncomingBitrate()', {
                error,
              });
            });
          }
          resolve(transport);
        } catch (error) {
          reject(error as Error);
        }
      },
    );
    peer.on('new-producer', async ({ producer }) => {
      this.log.debug('peer.on::new-producer', { peerID: peer.id, producerID: producer.id });
      try {
        if (this.usePipeTransports) {
          await this.producerRouter.pipeToRouter({
            producerId: producer.id,
            router: this.consumerRouter,
          });
        }
        const otherPeers = this.getOtherPeers(peer);
        for (const otherPeer of otherPeers) {
          void otherPeer.consume({
            producer,
            consumerReplicas: this.consumerReplicas,
          });
        }
        if (producer.kind === 'audio') {
          this.audioLevelObserver.addProducer({ producerId: producer.id }).catch(() => {});
          this.activeSpeakerObserver.addProducer({ producerId: producer.id }).catch(() => {});
        }
      } catch (error) {
        this.log.error('failed to handle new producer', { error });
        peer.acceptDTO<undefined>(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
          status: 'ERROR',
          data: undefined,
          error: `internal error`,
        });
      }
    });
    peer.on('new-data-producer', async ({ dataProducer }) => {
      this.log.debug('peer.on:new-data-producer', {
        peerID: peer.id,
        dataProducerID: dataProducer.id,
      });
      const { channel } = dataProducer.appData;
      try {
        switch (channel) {
          case 'chat': {
            if (this.usePipeTransports) {
              await this.producerRouter.pipeToRouter({
                dataProducerId: dataProducer.id,
                router: this.consumerRouter,
              });
            }
            const otherPeers = this.getOtherPeers(peer);
            for (const otherPeer of otherPeers) {
              void otherPeer.consumeData({
                dataProducer,
              });
            }
            break;
          }
          case 'bot': {
            break;
          }
        }
      } catch (error) {
        this.log.error('failed to handle new data producer', { error });
        peer.acceptDTO<undefined>(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
          status: 'ERROR',
          data: undefined,
          error: `internal error`,
        });
      }
    });
    peer.on('get-can-consume', ({ producerID, rtpCapabilities }, callback) => {
      this.log.debug('peer.on:get-can-consume', { peerID: peer.id, producerID, rtpCapabilities });
      if (rtpCapabilities) {
        callback(
          this.consumerRouter.canConsume({
            producerId: producerID,
            rtpCapabilities,
          }),
        );
      } else {
        callback(false);
      }
    });
    peer.on('display-name-changed', ({ displayName, oldDisplayName }) => {
      this.log.debug('peer.on::display-name-changed', {
        peerID: peer.id,
        displayName,
        oldDisplayName,
      });
      const otherPeers = this.getOtherPeers(peer);
      for (const otherPeer of otherPeers) {
        otherPeer.notify('peerDisplayNameChanged', {
          peerId: peer.id,
          displayName,
          oldDisplayName,
        });
      }
    });
    peer.on('media-state-changed', () => {
      this.broadcastMsg('notification', {
        method: 'peerMediaChanged',
        data: { peerID: peer.id, media: peer.getMediaState() },
      });
    });
  }

  private getOtherPeers(excludedPeer: Peer): Peer[] {
    return Array.from(this.peers.values()).filter((peer) => peer !== excludedPeer && peer.isJoined);
  }

  getPeerIDFromPeer(client: Socket): signalingTypes.PeerID | undefined {
    for (const [peerID, peer] of this.peers) {
      if (client === peer.client) {
        return peerID;
      }
    }
    return undefined;
  }

  getPeerIDFromJoiningPeer(client: Socket): signalingTypes.PeerID | undefined {
    for (const [peerID, peer] of this.joiningPeers) {
      if (client === peer.client) {
        return peerID;
      }
    }
    return undefined;
  }

  get id(): string {
    return this.roomID;
  }

  get getSerialize(): signalingTypes.SerializedRoom {
    return {
      roomID: this.roomID,
      createdAt: this.createdAt,
      numPeers: this.peers.size,
      numJoiningPeers: this.joiningPeers.size,
      peers: this.allPeers.map((peer) => peer.getSerialize),
    };
  }

  private get allPeers(): Peer[] {
    return Array.from(this.peers.values()).filter((peer) => peer.isJoined);
  }

  private mayClose(): void {
    setImmediate(() => {
      if (!this.closed && this.peers.size === 0 && this.joiningPeers.size === 0) {
        this.log.debug('last Peer in the Room left, closing the Room', { roomID: this.id });
        this.close();
      }
    });
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.enqueue(async () => {
      const msg = 'room is closing';
      this.log.debug('closing room', { roomID: this.id });
      for (const peer of this.joiningPeers.values()) {
        peer.notify('msg', msg);
        peer.close();
      }
      this.socketServer.to(this.roomID).emit('notification', {
        method: 'msg',
        data: msg,
      });
      for (const peer of this.peers.values()) {
        peer.close();
      }
      this.socketServer.to(this.roomID).disconnectSockets(true);
      setTimeout(() => {
        this.producerRouter.close();
        this.consumerRouter.close();
      }, 1000);
      clearTimeout(this.roomLimiterTimer);
      this.emit('closed');
    });
  }
}
