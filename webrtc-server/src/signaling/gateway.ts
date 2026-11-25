import crypto from 'node:crypto';
import io from 'socket.io';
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
import { SignalingError } from '@/signaling/errors.js';
import { CreateRoomDto, JoinRoomDto, AcceptNewUserDto } from '@/signaling/validator.js';
import type * as signalingTypes from '@/signaling/types.js';
import type * as signalingRes from '@/signaling/res.js';

@WebSocketGateway({
  namespace: 'signaling',
  cors: config.cors,
})
@UsePipes(
  new ValidationPipe({
    transform: true,
    exceptionFactory: (errors) => new WsException(errors),
  }),
)
export class SignalingGateway {
  @WebSocketServer()
  server: io.Server;

  private readonly log = new Logger(SignalingGateway.name);

  constructor(private readonly sfuService: SFUService) {}

  @SubscribeMessage('get-or-create-room')
  async handleEvent(
    @MessageBody() data: CreateRoomDto,
    @ConnectedSocket() client: io.Socket,
    @Ack() ack: (
      response: signalingRes.SocketResponseDTO<{ roomID: signalingTypes.RoomID }>,
    ) => void,
  ) {
    try {
      const room = await this.sfuService.createRoom({
        roomID: crypto.randomUUIDv7(),
        consumerReplicas: data.consumerReplicas,
        maxRoomDurationSec: data.maxRoomDurationSec,
        usePipeTransports: data.usePipeTransports,
        socketServer: this.server,
        client,
      });
      ack({ status: 'OK', data: { roomID: room.id } });
      return;
    } catch (error) {
      if (error instanceof SignalingError) {
        client.emit(`${error.getStatusCode}`, error.message);
        return;
      }
      const msg = 'unexpected error happend';
      this.log.error(msg, { error });
      client.emit(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
        status: 'ERROR',
        data: undefined,
        error: msg,
      } as signalingRes.SocketResponseDTO<undefined>);
    }
    return;
  }

  @SubscribeMessage('join-room')
  async joinRoom(
    @MessageBody() data: JoinRoomDto,
    @ConnectedSocket() client: io.Socket,
    @Ack() ack: (response: string) => void,
  ) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      room.addJoiningPeer(client);
      ack('request sended');
    } catch (error) {
      if (error instanceof SignalingError) {
        client.emit(`${error.getStatusCode}`, error.message);
        return;
      }
      const msg = 'unexpected error happend';
      this.log.error(msg, { error });
      client.emit(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
        status: 'ERROR',
        data: undefined,
        error: msg,
      } as signalingRes.SocketResponseDTO<undefined>);
    }
  }

  @SubscribeMessage('accept-new-user')
  async acceptNewUser(@MessageBody() data: AcceptNewUserDto, @ConnectedSocket() client: io.Socket) {
    try {
      const room = await this.sfuService.getRoom(data.roomID);
      switch (data.status) {
        case 'accept': {
          room.acceptPeer(data.peerID, client);
        }
        case 'reject': {
          room.rejectPeer(data.peerID, client);
        }
        default: {
          throw new SignalingError('invalid user status', HttpStatus.BAD_REQUEST);
        }
      }
    } catch (error) {
      if (error instanceof SignalingError) {
        client.emit(`${error.getStatusCode}`, error.message);
        return;
      }
      const msg = 'unexpected error happend';
      this.log.error(msg, { error });
      client.emit(`${HttpStatus.INTERNAL_SERVER_ERROR}`, {
        status: 'ERROR',
        data: undefined,
        error: msg,
      } as signalingRes.SocketResponseDTO<undefined>);
    }
  }
}
