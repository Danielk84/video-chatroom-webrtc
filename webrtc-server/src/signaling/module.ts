import { Module } from '@nestjs/common';

import SFUService from '@/signaling/provider.js';
import { SignalingGateway } from '@/signaling/gateway.js';

@Module({
  providers: [SFUService, SignalingGateway],
  controllers: [],
})
export default class SignalingModule {}
