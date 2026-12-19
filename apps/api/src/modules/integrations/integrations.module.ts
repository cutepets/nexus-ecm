import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { UsersModule } from '../users/users.module';
import { IntegrationAdminController, IntegrationDataController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { EffectiveAttendanceResolver } from '../attendance/effective-attendance.resolver';

@Module({
  imports: [SecurityModule, UsersModule],
  controllers: [IntegrationAdminController, IntegrationDataController],
  providers: [IntegrationsService, EffectiveAttendanceResolver],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
