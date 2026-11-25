import { Min, IsBoolean, IsUUID, IsIn } from 'class-validator';

import type * as signalingTypes from '@/signaling/types.js';

export class CreateRoomDto {
  @Min(0, {
    message: 'consumerReplicas must be equal or greater than zero',
  })
  consumerReplicas: number;

  @Min(0, {
    message: 'max room lifetime must be zero or greater than zero',
  })
  maxRoomDurationSec: number;

  @IsBoolean({
    message: 'invalid use pipe transports, must be true or false',
  })
  usePipeTransports: boolean;
}

export class JoinRoomDto {
  @IsUUID()
  roomID: signalingTypes.RoomID;
}

export class AcceptNewUserDto extends JoinRoomDto {
  @IsUUID()
  peerID: signalingTypes.PeerID;

  @IsIn(['reject', 'accept'])
  status: string;
}
