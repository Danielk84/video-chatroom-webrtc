import { Module } from '@nestjs/common';

import HealthcheckModule from '@/healthcheck/module.js';
import SignalingModule from '@/signaling/module.js';

@Module({
  imports: [HealthcheckModule, SignalingModule],
})
export class AppModule {}
