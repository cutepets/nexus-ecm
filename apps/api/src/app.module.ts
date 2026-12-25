import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import {
  AppThrottlerGuard,
  isLoginPostRequest,
  resolveNormalizedClientIp,
} from './core/guards/app-throttler.guard';
import { PrismaModule } from './core/prisma/prisma.module';
import { StorageModule } from './core/storage/storage.module';
import { AuditModule } from './core/audit/audit.module';
import { CryptoModule } from './core/crypto/crypto.module';
import { NotificationModule } from './core/notification/notification.module';
import { PayslipSyncModule } from './modules/payroll/payslips/payslip-sync.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { RbacModule } from './modules/rbac/rbac.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { LeaveModule } from './modules/leave/leave.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { SettingsModule } from './modules/settings/settings.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { CandidatesModule } from './modules/candidates/candidates.module';
import { SecurityModule } from './modules/security/security.module';
import { PushModule } from './modules/push/push.module';
import { AppVersionModule } from './modules/app-version/app-version.module';
import { ErrorLogModule } from './modules/error-log/error-log.module';
import { IpSecurityGuard } from './modules/security/ip-security.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolePreviewGuard } from './modules/rbac/role-preview.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: Number(process.env.THROTTLE_TTL ?? 60) * 1000,
        limit: Number(process.env.THROTTLE_LIMIT ?? 100),
      },
      {
        name: 'ipBurst',
        ttl: 60_000,
        // High IP-level ceiling only stops wide spray attacks without blocking coworkers on shared store NAT.
        limit: () => (process.env.NODE_ENV === 'production' ? 150 : 300),
        skipIf: (context) => !isLoginPostRequest(context),
        getTracker: (req) => resolveNormalizedClientIp(req),
      },
    ]),
    PrismaModule,
    StorageModule,
    AuditModule,
    CryptoModule,
    NotificationModule,
    PayslipSyncModule,
    HealthModule,
    AuthModule,
    UsersModule,
    RbacModule,
    EmployeesModule,
    AttendanceModule,
    LeaveModule,
    ProjectsModule,
    DocumentsModule,
    DashboardModule,
    SettingsModule,
    IntegrationsModule,
    PayrollModule,
    CandidatesModule,
    SecurityModule,
    PushModule,
    AppVersionModule,
    ErrorLogModule,
  ],
  providers: [
    // Order matters: throttle → authenticate → role-preview (downgrade-only) → authorize.
    { provide: APP_GUARD, useClass: IpSecurityGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolePreviewGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
