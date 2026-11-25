import { loadEnvFile } from 'node:process';
import { NestFactory } from '@nestjs/core';
import { ConsoleLogger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { IoAdapter } from '@nestjs/platform-socket.io';

import config from '@/config.js';
import { AppModule } from '@/app.module.js';

// Main class
class M {
  private static app: NestNodeApplication;

  static async bootstrap() {
    await M.init();
    await M.app.listen(config.port);
  }

  private static async init() {
    loadEnvFile();
    const app = await NestFactory.create<NestNodeApplication>(AppModule, new NodeAdapter(), {
      logger: new ConsoleLogger(),
      routeConflictPolicy: {
        duplicate: 'error',
        shadow: 'error',
      },
      httpsOptions: config.httpsOptions,
    });
    app.useWebSocketAdapter(
      new IoAdapter(M.app, {
        maxConcurrentMessages: 100,
        maxWaitingMessages: 1000,
      }),
    );
    M.app = app;
    await M.setMiddlewares();
  }

  private static async setMiddlewares() {
    M.app.enableCors(config.cors);
    M.app.enableCsrfProtection(config.csrf);
    M.app.useSecurityHeaders();
    M.app.enableShutdownHooks();
  }
}
await M.bootstrap();
