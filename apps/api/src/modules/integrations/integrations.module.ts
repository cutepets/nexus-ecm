import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { UsersModule } from '../users/users.module';
import { IntegrationAdminController, IntegrationDataController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';

@Module({
  imports: [SecurityModule, UsersModule],
  controllers: [IntegrationAdminController, IntegrationDataController],
  providers: [IntegrationsService],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
