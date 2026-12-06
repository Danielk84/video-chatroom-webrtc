import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

import type * as signalingTypes from '@/signaling/types.js';

export class PeerDeviceDto implements signalingTypes.PeerDevice {
  @IsIn([
    'chrome',
    'firefox',
    'safari',
    'opera',
    'edge',
    'aiortc',
    'ffmpeg',
    'gstreamer',
    'unknown',
  ])
  flag: signalingTypes.PeerDevice['flag'];

  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  version?: string;
}

export class CreateRoomDto {
  @IsInt({ message: 'consumer replicas must be an integer' })
  @Min(0, {
    message: 'consumerReplicas must be equal or greater than zero',
  })
  @Max(5, { message: 'consumerReplicas must not be greater than five' })
  consumerReplicas: number;

  @IsInt({ message: 'max room lifetime must be an integer' })
  @Min(0, {
    message: 'max room lifetime must be zero or greater than zero',
  })
  @Max(24 * 60 * 60, { message: 'max room lifetime must not exceed 24 hours' })
  maxRoomDurationSec: number;

  @IsBoolean({
    message: 'invalid use pipe transports, must be true or false',
  })
  usePipeTransports: boolean;
}

export class JoinRoomDto {
  @IsUUID()
  roomID: signalingTypes.RoomID;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  displayName?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PeerDeviceDto)
  device?: PeerDeviceDto;
}

export class AcceptNewUserDto extends JoinRoomDto {
  @IsUUID()
  peerID: signalingTypes.PeerID;

  @IsIn(['reject', 'accept'])
  status: 'reject' | 'accept';
}

export class RemoveUserDto extends JoinRoomDto {
  @IsUUID()
  peerID: signalingTypes.PeerID;
}

export class SetUserMediaDto extends JoinRoomDto {
  @IsUUID()
  peerID: signalingTypes.PeerID;

  @IsIn(['audio', 'video', 'screensharing'])
  source: signalingTypes.MediaSource;

  @IsBoolean()
  enabled: boolean;
}
