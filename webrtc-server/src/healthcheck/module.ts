import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

import * as c from '@/healthcheck/controller.js';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [
        {
          ttl: 3600,
          limit: 20,
        },
      ],
    }),
  ],
  controllers: [c.HealthcheckController],
})
export default class HealthcheckModule {}
