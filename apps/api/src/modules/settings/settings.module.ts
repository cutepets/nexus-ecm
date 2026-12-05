import { Module } from '@nestjs/common';
import { AuditModule } from '../../core/audit/audit.module';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { LeaveModule } from '../leave/leave.module';
import { ConfigBackupService } from './config-backup.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [PrismaModule, AuditModule, LeaveModule],
  controllers: [SettingsController],
  providers: [SettingsService, ConfigBackupService],
})
export class SettingsModule {}
