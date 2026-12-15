import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { HttpStatus, Logger, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  WebSocketServer,
  WsException,
  Ack,
} from '@nestjs/websockets';

import config from '@/config.js';
import SFUService from '@/signaling/provider.js';
import type Peer from '@/signaling/peer.js';
import { SignalingError } from '@/signaling/errors.js';
import {
  CreateRoomDto,
  JoinRoomDto,
  AcceptNewUserDto,
  RemoveUserDto,
  SetUserMediaDto,
} from '@/signaling/validator.js';
import type * as signalingTypes from '@/signaling/types.js';
import type * as signalingRes from '@/signaling/res.js';

type AckFn<T> = (response: signalingRes.SocketResponseDTO<T>) => void;

@WebSocketGateway({
  namespace: 'signaling',
  path: '/webrtc-server/socket.io/',
  cors: config.cors,
})
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
    exceptionFactory: (errors) => new WsException(errors),
  }),
)
export class SignalingGateway {
  @WebSocketServer()
  server: Server;

  private readonly log = new Logger(SignalingGateway.name);
  private readonly lastRoomCreation = new WeakMap<Socket, number>();

  constructor(private readonly sfuService: SFUService) {}

  @SubscribeMessage('get-or-create-room')
  async handleEvent(
    @MessageBody() data: CreateRoomDto,
    @ConnectedSocket() client: Socket,
    @Ack()
    ack?: AckFn<{ roomID: signalingTypes.RoomID; peerID: signalingTypes.PeerID }>,
  ) {
    try {
      const now = Date.now();
      const last = this.lastRoomCreation.get(client) ?? 0;
      if (now - last < 10_000) {
        throw new SignalingError(
          'too many room creation attempts, please wait',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const room = await this.sfuService.createRoom({
        roomID: crypto.randomUUIDv7(),
        consumerReplicas: data.consumerReplicas,
        maxRoomDurationSec: data.maxRoomDurationSec,
        usePipeTransports: data.usePipeTransports,
        socketServer: this.server,
        client,
      });
      this.lastRoomCreation.set(client, now);
      ack?.({ status: 'OK', data: { roomID: room.id, peerID: room.admin.id } });
    } catch (error) {
      this.handleError(client, error, ack);
    }
  }

  @SubscribeMessage('join-room')
  async joinRoom(
    @MessageBody() data: JoinRoomDto,
    @ConnectedSocket() client: Socket,
    @Ack() ack?: AckFn<{ peerID: signalingTypes.PeerID }>,
  ) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      this.sfuService.claimClient(client, data.roomID);
      let peer: Peer;
      try {
        peer = room.addJoiningPeer(client, {
          displayName: data.displayName,
          device: data.device,
        });
      } catch (error) {
        this.sfuService.releaseClient(client, data.roomID);
        throw error;
      }
      ack?.({ status: 'OK', data: { peerID: peer.id } });
    } catch (error) {
      this.handleError(client, error, ack);
    }
  }

  @SubscribeMessage('accept-new-user')
  async acceptNewUser(
    @MessageBody() data: AcceptNewUserDto,
    @ConnectedSocket() client: Socket,
    @Ack() ack?: AckFn<undefined>,
  ) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      switch (data.status) {
        case 'accept': {
          await room.acceptPeer(data.peerID, client);
          break;
        }
        case 'reject': {
          await room.rejectPeer(data.peerID, client);
          break;
        }
        default: {
          throw new SignalingError('invalid user status', HttpStatus.BAD_REQUEST);
        }
      }
      ack?.({ status: 'OK', data: undefined });
    } catch (error) {
      this.handleError(client, error, ack);
    }
  }

  @SubscribeMessage('remove-user')
  async removeUser(
    @MessageBody() data: RemoveUserDto,
    @ConnectedSocket() client: Socket,
    @Ack() ack?: AckFn<undefined>,
  ) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      await room.removePeer(data.peerID, client, 'you were removed from the room by the host');
      ack?.({ status: 'OK', data: undefined });
    } catch (error) {
      this.handleError(client, error, ack);
    }
  }

  @SubscribeMessage('set-user-media')
  async setUserMedia(
    @MessageBody() data: SetUserMediaDto,
    @ConnectedSocket() client: Socket,
    @Ack() ack?: AckFn<undefined>,
  ) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      await room.setPeerMedia(data.peerID, data.source, data.enabled, client);
      ack?.({ status: 'OK', data: undefined });
    } catch (error) {
      this.handleError(client, error, ack);
    }
  }

  @SubscribeMessage('close-room')
  async closeRoom(
    @MessageBody() data: JoinRoomDto,
    @ConnectedSocket() client: Socket,
    @Ack() ack?: AckFn<undefined>,
  ) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      if (room.admin.client !== client) {
        throw new SignalingError('not permitted operation', HttpStatus.FORBIDDEN);
      }
      ack?.({ status: 'OK', data: undefined });
      setImmediate(() => room.close());
    } catch (error) {
      this.handleError(client, error, ack);
    }
  }

  private handleError<T>(client: Socket, error: unknown, ack?: AckFn<T>): void {
    if (error instanceof SignalingError) {
      if (ack) {
        ack?.({
          status: 'ERROR',
          data: undefined as T,
          error: error.message,
        });
      } else {
        client.emit(`${error.getStatusCode}`, error.message);
      }
      return;
    }
    const msg = 'unexpected error happened';
    this.log.error(msg, { error });
    if (ack) {
      ack?.({
        status: 'ERROR',
        data: undefined as T,
        error: msg,
      });
      return;
    }
    client.emit(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
      status: 'ERROR',
      data: undefined,
      error: msg,
    } as signalingRes.SocketResponseDTO<undefined>);
  }
}
