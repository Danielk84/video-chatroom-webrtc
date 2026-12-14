import type { Server, Socket } from 'socket.io';
import {
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
  HttpStatus,
} from '@nestjs/common';
import { AwaitQueue } from 'awaitqueue';
import * as mediasoup from 'mediasoup';
import type { types as mediasoupTypes } from 'mediasoup';

import config from '@/config.js';
import Room from '@/signaling/room.js';
import Peer from '@/signaling/peer.js';
import { SignalingError } from './errors.js';
import type * as signalingTypes from '@/signaling/types.js';
import type { WorkersAndWebRTCServers, WorkerAppData, RoomID } from '@/signaling/types.js';

@Injectable()
export default class SFUService implements OnModuleInit, OnModuleDestroy {
  private workersAndWebRtcServers: WorkersAndWebRTCServers = new Map();
  private nextWorkerIdx: number = 0;
  private readonly clientRooms: WeakMap<Socket, RoomID> = new WeakMap();
  private readonly roomQueues: Map<
    RoomID,
    {
      queue: AwaitQueue;
      room?: Room;
    }
  > = new Map();
  private closed = false;

  private readonly log = new Logger(SFUService.name);

  async onModuleInit() {
    try {
      this.workersAndWebRtcServers = await SFUService.createWorkersAndWebRTCServers();
    } catch (error) {
      this.log.error('createWorkers()', { error: error });
      throw error;
    }
    for (const { worker } of this.workersAndWebRtcServers.values()) {
      if (worker.closed) {
        const errorMsg = 'closed mediasoup worker';
        this.log.error(errorMsg, { pid: worker.pid, died: worker.died });
        throw new Error();
      }
      this.handlerWorker(worker);
    }
  }

  async onModuleDestroy() {
    this.close();
  }

  private static async createWorkersAndWebRTCServers(): Promise<WorkersAndWebRTCServers> {
    if (config.sfuSettings.workerPool < 1) {
      throw new Error('config.sfuSettings.workerPool must be greater than zero');
    }
    const maxPortShift = config.sfuSettings.workerPool - 1;
    for (const listenInfo of config.sfuSettings.webRtcServerOptions.listenInfos) {
      if (listenInfo.port !== undefined && listenInfo.port + maxPortShift > 65_535) {
        throw new Error('WEBRTC_SERVER_UDP_PORT/TCP_PORT leaves no room for the worker pool');
      }
    }
    const servers: WorkersAndWebRTCServers = new Map();
    for (let idx = 0; idx < config.sfuSettings.workerPool; idx++) {
      const worker = await mediasoup.createWorker<WorkerAppData>({
        ...config.sfuSettings.workerSettings,
        appData: {
          idx,
        },
      });
      const ClonnedWebRtcServerOptions = structuredClone(config.sfuSettings.webRtcServerOptions);
      for (const listenInfos of ClonnedWebRtcServerOptions.listenInfos) {
        listenInfos.port! += idx;
      }
      const webRtcServer = await worker.createWebRtcServer(ClonnedWebRtcServerOptions);
      servers.set(idx, { worker, webRtcServer });
    }
    return servers;
  }

  private handlerWorker(worker: mediasoupTypes.Worker<WorkerAppData>): void {
    worker.on('died', (error) => {
      this.log.error('mediasoup worker died', { pid: worker.pid, error: error });
      this.close();
    });
    worker.observer.on('close', () => {
      this.workersAndWebRtcServers.delete(worker.appData.idx);
      if (this.closed || worker.died) {
        return;
      }
      this.log.warn('mediasoup worker unexpectedly closed', { pid: worker.pid });
      this.close();
    });
  }

  private close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const { worker } of this.workersAndWebRtcServers.values()) {
      worker.close();
    }
  }

  async createRoom({
    roomID,
    consumerReplicas,
    usePipeTransports,
    maxRoomDurationSec,
    client,
    socketServer,
  }: {
    roomID: RoomID;
    consumerReplicas: number;
    usePipeTransports: boolean;
    maxRoomDurationSec: number;
    client: Socket;
    socketServer: Server;
  }): Promise<Room> {
    if (usePipeTransports && config.sfuSettings.workerPool < 2) {
      throw new Error(
        'at least 2 mediasoup Workers are needed to create a Room with usePipeTransports option',
      );
    }
    if (this.roomQueues.size >= config.sfuSettings.maxRooms) {
      throw new SignalingError(
        'the server is at room capacity, try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.claimClient(client, roomID);
    let roomData = this.roomQueues.get(roomID);
    try {
      if (roomData !== undefined) {
        throw new Error('roomID already exists');
      }
      roomData = {
        queue: new AwaitQueue(),
        room: undefined,
      };
      this.roomQueues.set(roomID, roomData);
      const created = roomData.queue.push(async () => {
        if (roomData === undefined) {
          throw new Error('roomData is undefined');
        }
        if (this.roomQueues.get(roomID) === undefined) {
          this.log.debug('createOrGetRoom()', {
            msg: 'rejecting new room that is bloked due to recent time limit expiration',
            roomID,
          });
          throw new SignalingError(`room with id=${roomID} has been closed`, HttpStatus.FORBIDDEN);
        }
        this.log.debug('createOrGetRoom()', {
          msg: 'creating a new room',
          roomID,
          usePipeTransports,
        });
        const producerWW = this.nextWorkerOrWebRtcServer();
        if (producerWW === undefined) {
          throw new Error(`failed to get next producer Worker And WebRtcServer`);
        }
        const consumerWW = usePipeTransports ? this.nextWorkerOrWebRtcServer() : producerWW;
        if (consumerWW === undefined) {
          throw new Error('failed to get next consumer Worker And WebRtcServer');
        }
        const { mediaCodecs } = config.sfuSettings.routerOptions;
        const producerRouter = await producerWW.worker.createRouter({
          mediaCodecs,
        });
        const consumerRouter = usePipeTransports
          ? await consumerWW.worker.createRouter({
              mediaCodecs,
            })
          : producerRouter;
        const room = await Room.create({
          roomID,
          socketServer,
          usePipeTransports,
          admin: new Peer(client),
          consumerReplicas,
          maxRoomDurationSec,
          producerRouter,
          consumerRouter,
          producerWebRtcServer: producerWW.webRtcServer,
          consumerWebRtcServer: consumerWW.webRtcServer,
        });
        this.handleRoom(room);
        roomData.room = room;
        return room;
      });
      return await created;
    } catch (error) {
      if (roomData !== undefined && this.roomQueues.get(roomID) === roomData) {
        this.roomQueues.delete(roomID);
      }
      this.releaseClient(client, roomID);
      throw error;
    }
  }

  claimClient(client: Socket, roomID: RoomID): void {
    const currentRoomID = this.clientRooms.get(client);
    if (currentRoomID !== undefined) {
      if (this.roomQueues.has(currentRoomID)) {
        throw new SignalingError(
          currentRoomID === roomID
            ? 'you already joined this room'
            : 'you are already connected to another room',
          HttpStatus.CONFLICT,
        );
      }
      this.clientRooms.delete(client);
    }
    this.clientRooms.set(client, roomID);
  }

  releaseClient(client: Socket, roomID: RoomID): void {
    if (this.clientRooms.get(client) === roomID) {
      this.clientRooms.delete(client);
    }
  }

  async getRoom(roomID: signalingTypes.RoomID): Promise<Room> {
    let roomData = this.roomQueues.get(roomID);
    if (roomData === undefined) {
      throw new SignalingError('room not found', HttpStatus.NOT_FOUND);
    }
    if (roomData.room === undefined) {
      throw new Error(`invalid room state, roomID=${roomID}`);
    }
    return roomData.room;
  }

  private nextWorkerOrWebRtcServer():
    | {
        worker: mediasoupTypes.Worker<WorkerAppData>;
        webRtcServer: mediasoupTypes.WebRtcServer;
      }
    | undefined {
    const ww = this.workersAndWebRtcServers.get(this.nextWorkerIdx);
    if (
      config.sfuSettings.workerPool > 0 &&
      ++this.nextWorkerIdx === this.workersAndWebRtcServers.size
    ) {
      this.nextWorkerIdx = 0;
    }
    return ww;
  }

  private handleRoom(room: Room): void {
    room.on('closed', () => {
      const roomData = this.roomQueues.get(room.id);
      if (roomData) {
        roomData.room = undefined;
      }
      this.roomQueues.delete(room.id);
    });
  }
}
