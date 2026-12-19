import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@nexus/database';
import { isPrismaWriteAction, notifyPrismaModelWrite } from './prisma-write-hooks';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super();
    if (typeof this.$use === 'function') {
      this.$use(async (params, next) => {
        const result = await next(params);
        if (isPrismaWriteAction(params.action)) {
          notifyPrismaModelWrite(params.model);
        }
        return result;
      });
    }
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
