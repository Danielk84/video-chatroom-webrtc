import { Module } from '@nestjs/common';

import * as provider from '@/signaling/provider.js';
import * as gateway from '@/signaling/gateway.js';

@Module({
  providers: [provider.SFUService, gateway.SignalingGateway],
  controllers: [],
})
export default class SignalingModule {}
