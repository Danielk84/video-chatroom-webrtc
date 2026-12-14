import { loadEnvFile } from 'node:process';
import { NestFactory } from '@nestjs/core';
import { ConsoleLogger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { IoAdapter } from '@nestjs/platform-socket.io';

try {
  loadEnvFile();
} catch {
  throw new Error('failed to read config file');
}
const { default: config } = await import('@/config.js');
const { AppModule } = await import('@/app.module.js');

// Main class
class M {
  private static app: NestNodeApplication;

  static async bootstrap() {
    await M.init();
    await M.app.listen(config.port, config.addr);
    console.log(M.app.getHttpServer().address());
  }

  private static async init() {
    const app = await NestFactory.create<NestNodeApplication>(AppModule, new NodeAdapter(), {
      logger: new ConsoleLogger(config.logger),
      routeConflictPolicy: {
        duplicate: 'error',
        shadow: 'error',
      },
      httpsOptions: config.httpsOptions,
    });
    app.setGlobalPrefix('webrtc-server');
    app.useWebSocketAdapter(
      new IoAdapter(app, {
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
