import { EventEmitter } from 'node:events';
import io from 'socket.io';
import { HttpStatus, Logger } from '@nestjs/common';
import type { types as mediasoupTypes } from 'mediasoup';
import { AwaitQueue } from 'awaitqueue';

import config from '@/config.js';
import Peer from '@/signaling/peer.js';
import { SignalingError } from '@/signaling/errors.js';
import type * as signalingTypes from '@/signaling/types.js';

type RoomCreateOptions = {
  roomID: signalingTypes.RoomID;
  socketServer: io.Server;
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
  private socketServer: io.Server;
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
    if (maxRoomDurationSec > 0) {
      this.log.debug('creating unlimited room', { roomID });
    } else {
      this.roomLimiterTimer = setTimeout(() => {
        this.log.debug('closing time limited room', { roomID });
        this.broadcastMsg('notification', {
          method: 'msg',
          data: 'the room`s maximum time has been exeeded',
        });
        this.close();
      }, maxRoomDurationSec * 1000);
    }
    this.handleProducerRouter();
    this.handleConsumerRouter();
    this.handleProducerWebRtcServer();
    this.handleConsumerWebRtcServer();
    this.handleAudioLevelObserver();
    this.handleActiveSpeakerObserver();
    this.handlePeer(this.admin);
    this.addPeer(this.admin).catch((error) => {
      throw error;
    });
  }

  addJoiningPeer(client: io.Socket): void {
    if (
      this.getPeerIDFromJoiningPeer(client) !== undefined ||
      this.getPeerIDFromPeer(client) !== undefined
    ) {
      throw new SignalingError(
        'peerID already exists in room and joining queue',
        HttpStatus.NOT_FOUND,
      );
    }
    const peer = new Peer(client);
    this.log.debug('addJoiningPeer()', { peerID: peer.id });
    this.handlePeer(peer);
    void this.queueTasks.push(async () => {
      this.joiningPeers.set(peer.id, peer);
      this.admin.acceptDTO('new-user', {
        status: 'OK',
        data: {
          peerID: peer.id,
        },
      });
    });
  }

  acceptPeer(peerID: signalingTypes.PeerID, client: io.Socket): void {
    if (!this.isAdmin(client)) {
      throw new SignalingError('not permitted operation', HttpStatus.FORBIDDEN);
    }
    if (!this.joiningPeers.has(peerID)) {
      throw new SignalingError('PeerID not found', HttpStatus.NOT_FOUND);
    }
    void this.queueTasks.push(async () => {
      this.log.debug('acceptPeer()', { accpeted_peerID: peerID, client_peerID: this.admin.id });
      const peer = this.joiningPeers.get(peerID) as Peer;
      peer.notify('accept-join', 'accepted joining');
      this.joiningPeers.delete(peerID);
      await this.addPeer(peer);
    });
  }

  rejectPeer(peerID: signalingTypes.PeerID, client: io.Socket): void {
    if (!this.isAdmin(client)) {
      throw new SignalingError('not permitted operation', HttpStatus.FORBIDDEN);
    }
    if (!this.joiningPeers.has(peerID)) {
      throw new SignalingError('PeerID not found', HttpStatus.NOT_FOUND);
    }
    const peer = this.joiningPeers.get(peerID);
    peer?.notify('not-joined', { msg: 'joining request rejected' });
    this.joiningPeers.delete(peerID);
    peer?.close();
  }

  private async addPeer(peer: Peer): Promise<void> {
    if (this.peers.has(peer.id)) {
      throw new SignalingError('peerID already exists in room', HttpStatus.NOT_ACCEPTABLE);
    }
    this.peers.set(peer.id, peer);
    await peer.client.join(this.roomID);
  }

  removePeer(peerID: signalingTypes.PeerID, client: io.Socket): void {
    void this.queueTasks.push(async () => {
      const issuerID = this.getPeerIDFromPeer(client);
      if (issuerID === undefined) {
        throw new SignalingError('user not registerd in room', HttpStatus.FORBIDDEN);
      }
      this.log.debug('removePeer()', { accpeted_peerID: peerID, client_peerID: issuerID });
      if (!this.isAdmin(issuerID) && peerID !== issuerID) {
        this.log.warn('not admin user try to remove other pairs', {
          ip: client.handshake.address,
        });
        return;
      }
      let peer = this.peers.get(peerID);
      if (peer === undefined) {
        throw new SignalingError('peerID does not exists', HttpStatus.NOT_FOUND);
      }
      this.peers.delete(peerID);
      await peer.client.leave(this.roomID);
      peer.client.disconnect(true);
    });
  }

  broadcastMsg<T>(ev: string, msg: T): void {
    void this.queueTasks.push(async () => {
      this.log.debug('broadcastMsg()', { ev });
      this.socketServer.to(this.roomID).emit(ev, msg);
    });
  }

  private isAdmin(issue: signalingTypes.PeerID | io.Socket): boolean {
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
    this.producerWebRtcServer.observer.on('close', () => {
      this.log.debug('producerWebRtcServer.observer.on::close');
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
        mwthod: 'activeSpeaker',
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
      void this.queueTasks.push(() => {
        this.log.debug('peer.on::close', { peerID: peer.id });
        this.joiningPeers.delete(peer.id);
        this.peers.delete(peer.id);
        this.mayClose();
      });
    });
    peer.on('joined', (callback) => {
      void this.queueTasks.push(() => {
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
  }

  private getOtherPeers(excludedPeer: Peer): Peer[] {
    return Array.from(this.peers.values()).filter((peer) => peer !== excludedPeer);
  }

  getPeerIDFromPeer(client: io.Socket): signalingTypes.PeerID | undefined {
    for (const [peerID, peer] of this.peers) {
      if (client === peer.client) {
        return peerID;
      }
    }
    return undefined;
  }

  getPeerIDFromJoiningPeer(client: io.Socket): signalingTypes.PeerID | undefined {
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
    return Array.from(this.peers.values());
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
    void this.queueTasks.push(async () => {
      const msg = 'room is closing';
      for (const peer of this.joiningPeers.values()) {
        peer.notify('msg', msg);
      }
      this.broadcastMsg('notification', {
        method: 'msg',
        data: msg,
      });
    });
    void this.queueTasks.push(async () => {
      this.log.debug('closing room', { roomID: this.id });
      for (const peer of this.joiningPeers.values()) {
        peer.close();
      }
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
