import { Controller, Get } from '@nestjs/common';

@Controller('healthz')
export class HealthcheckController {
  @Get()
  public async healthz() {
    return { message: 'OK' };
  }
}
