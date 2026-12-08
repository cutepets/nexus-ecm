import { type Mock, vi } from 'vitest';
import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as net from 'node:net';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AuditService } from '../../core/audit/audit.service';
import { CryptoService } from '../../core/crypto/crypto.service';
import { NotificationChannelsService } from '../../core/notification/notification-channels.service';
import { DEFAULT_NOTIFICATION_TEMPLATES } from '../../core/notification/notification-template.util';
import { NotificationService } from '../../core/notification/notification.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  TestNotificationSmtpDto,
  UpdateNotificationChannelSettingsDto,
  UpdateNotificationTemplateDto,
} from './dto/notification-channels.dto';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

interface MockSmtpCapture {
  commands: string[];
  authUser: string | null;
  authPass: string | null;
  mailFrom: string | null;
  rcptTo: string | null;
  dataText: string;
}

function startLocalMockSmtpServer(options?: { rejectAuth535?: boolean }): Promise<{
  port: number;
  capture: MockSmtpCapture;
  close: () => Promise<void>;
}> {
  const capture: MockSmtpCapture = {
    commands: [],
    authUser: null,
    authPass: null,
    mailFrom: null,
    rcptTo: null,
    dataText: '',
  };

  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      let state: 'CMD' | 'AUTH_USER' | 'AUTH_PASS' | 'DATA' = 'CMD';
      let buffer = '';
      let dataBuf = '';

      socket.write('220 mock-smtp.local ESMTP Ready\r\n');

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (buffer.length > 0) {
          if (state === 'DATA') {
            const endIdx = buffer.indexOf('\r\n.\r\n');
            if (endIdx === -1) {
              return;
            }
            dataBuf += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            capture.dataText = dataBuf;
            state = 'CMD';
            socket.write('250 2.0.0 OK queued\r\n');
            continue;
          }

          const lineEnd = buffer.indexOf('\n');
          if (lineEnd === -1) return;
          const line = buffer.slice(0, lineEnd).replace(/\r$/, '');
          buffer = buffer.slice(lineEnd + 1);

          if (state === 'AUTH_USER') {
            capture.authUser = Buffer.from(line, 'base64').toString('utf8');
            state = 'AUTH_PASS';
            socket.write('334 UGFzc3dvcmQ6\r\n');
            continue;
          }
          if (state === 'AUTH_PASS') {
            capture.authPass = Buffer.from(line, 'base64').toString('utf8');
            state = 'CMD';
            if (options?.rejectAuth535) {
              socket.write('535 5.7.8 Authentication credentials invalid\r\n');
            } else {
              socket.write('235 2.7.0 Authentication successful\r\n');
            }
            continue;
          }

          capture.commands.push(line);
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-mock-smtp.local Hello\r\n250 AUTH LOGIN PLAIN\r\n');
          } else if (upper === 'AUTH LOGIN') {
            state = 'AUTH_USER';
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (upper.startsWith('MAIL FROM:')) {
            capture.mailFrom = line.slice(10).trim();
            socket.write('250 2.1.0 OK\r\n');
          } else if (upper.startsWith('RCPT TO:')) {
            capture.rcptTo = line.slice(8).trim();
            socket.write('250 2.1.5 OK\r\n');
          } else if (upper === 'DATA') {
            state = 'DATA';
            dataBuf = '';
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('500 Unrecognized command\r\n');
          }
        }
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind mock SMTP port'));
        return;
      }
      resolve({
        port: addr.port,
        capture,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

function makeHarness() {
  const now = new Date('2026-12-05T07:00:00.000Z');
  let channelRow = {
    id: 'default',
    inAppEnabled: true,
    emailEnabled: false,
    smtpHost: null as string | null,
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: null as string | null,
    smtpPasswordEnc: null as string | null,
    fromName: null as string | null,
    fromEmail: null as string | null,
    replyToEmail: null as string | null,
    lastTestedAt: null as Date | null,
    lastTestSuccess: null as boolean | null,
    lastTestMessage: null as string | null,
    updatedById: null as string | null,
    createdAt: now,
    updatedAt: now,
  };

  const templateMap = new Map<
    string,
    {
      id: string;
      eventKey: string;
      category: string;
      name: string;
      description: string;
      inAppEnabled: boolean;
      emailEnabled: boolean;
      titleTemplate: string;
      bodyTemplate: string;
      defaultTitleTemplate: string;
      defaultBodyTemplate: string;
      availableVariables: string[];
      sortOrder: number;
      updatedById: string | null;
      createdAt: Date;
      updatedAt: Date;
    }
  >(
    DEFAULT_NOTIFICATION_TEMPLATES.map((seed) => [
      seed.eventKey,
      {
        id: `ntpl_${seed.eventKey.toLowerCase()}`,
        eventKey: seed.eventKey,
        category: seed.category,
        name: seed.name,
        description: seed.description,
        inAppEnabled: true,
        emailEnabled: false,
        titleTemplate: seed.titleTemplate,
        bodyTemplate: seed.bodyTemplate,
        defaultTitleTemplate: seed.titleTemplate,
        defaultBodyTemplate: seed.bodyTemplate,
        availableVariables: [...seed.availableVariables],
        sortOrder: seed.sortOrder,
        updatedById: null as string | null,
        createdAt: now,
        updatedAt: now,
      },
    ]),
  );

  const notificationsCreated: Array<Record<string, unknown>> = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  const prisma = {
    companySetting: {
      findUnique: vi.fn().mockResolvedValue({ companyName: 'Cửa hàng Minh Phát' }),
    },
    notificationChannelSettings: {
      upsert: vi.fn(async () => ({ ...channelRow })),
      findUnique: vi.fn(async () => ({ ...channelRow })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        channelRow = {
          ...channelRow,
          ...data,
          updatedAt: new Date(),
        };
        return { ...channelRow };
      }),
    },
    notificationTemplate: {
      findMany: vi.fn(async () =>
        Array.from(templateMap.values()).sort((a, b) => a.sortOrder - b.sortOrder),
      ),
      findUnique: vi.fn(async ({ where }: { where: { eventKey: string } }) => {
        const found = templateMap.get(where.eventKey);
        return found ? { ...found } : null;
      }),
      createMany: vi.fn(async () => ({ count: 0 })),
      update: vi.fn(
        async ({ where, data }: { where: { eventKey: string }; data: Record<string, unknown> }) => {
          const existing = templateMap.get(where.eventKey);
          if (!existing) throw new Error('Not found');
          const next = { ...existing, ...data, updatedAt: new Date() };
          templateMap.set(where.eventKey, next);
          return { ...next };
        },
      ),
    },
    notification: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        notificationsCreated.push(data);
        return { id: `notif_${notificationsCreated.length}`, ...data };
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        email: `${where.id}@company.test`,
        isActive: true,
      })),
    },
  };

  const audit = {
    record: vi.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push(entry);
    }),
  };

  const crypto = new CryptoService();
  const channelsService = new NotificationChannelsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    crypto,
  );
  const notificationService = new NotificationService(
    prisma as unknown as PrismaService,
    channelsService,
  );

  return {
    prisma,
    audit,
    auditLogs,
    crypto,
    channelsService,
    notificationService,
    notificationsCreated,
    getChannelRow: () => channelRow,
    templateMap,
  };
}

describe('Settings Phase 3 Stage 3 — Notification Channels & Templates', () => {
  describe('GET/PUT /settings/notification-channels & SMTP encryption', () => {
    it('returns safe defaults (inApp=true, email=false) and 6 standard templates without exposing secrets', async () => {
      const { channelsService } = makeHarness();

      const res = await channelsService.getSettingsAndTemplates();

      expect(res.settings.inAppEnabled).toBe(true);
      expect(res.settings.emailEnabled).toBe(false);
      expect(res.settings.smtpPort).toBe(587);
      expect(res.settings.smtpSecure).toBe(false);
      expect(res.settings.hasSmtpPassword).toBe(false);
      expect(res.settings.smtpConfigured).toBe(false);
      expect((res.settings as unknown as Record<string, unknown>).smtpPassword).toBeUndefined();
      expect((res.settings as unknown as Record<string, unknown>).smtpPasswordEnc).toBeUndefined();
      expect(res.templates).toHaveLength(6);
      expect(res.templates.map((t) => t.eventKey)).toEqual([
        'APPROVAL_DECISION',
        'WORK_ROSTER_PUBLISHED',
        'REWARD_PENALTY_APPROVED',
        'PAYSLIP_PUBLISHED',
        'CUTOFF_REMINDER',
        'ACCOUNT_PASSWORD_RESET',
      ]);
      expect(res.templates.every((t) => t.inAppEnabled && !t.emailEnabled && !t.isCustomized)).toBe(
        true,
      );
    });

    it('rejects enabling email when smtpHost or fromEmail is missing (400)', async () => {
      const { channelsService } = makeHarness();

      await expect(
        channelsService.updateChannelSettings({ emailEnabled: true }, { actorId: 'admin-1' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        channelsService.updateChannelSettings(
          { emailEnabled: true, smtpHost: 'smtp.example.com' },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('encrypts smtpPassword with CryptoService, preserves it when omitted/empty, clears it on clearSmtpPassword=true, and never leaks it in response or AuditLog', async () => {
      const { channelsService, crypto, getChannelRow, auditLogs } = makeHarness();
      const secret = 'SuperSecret-SMTP-Pass!2026';

      const saved = await channelsService.updateChannelSettings(
        {
          emailEnabled: true,
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'mailer@example.com',
          smtpPassword: secret,
          fromName: 'Nexus HR',
          fromEmail: 'no-reply@example.com',
          replyToEmail: 'hr@example.com',
        },
        { actorId: 'admin-1' },
      );

      expect(saved.emailEnabled).toBe(true);
      expect(saved.hasSmtpPassword).toBe(true);
      expect(saved.smtpConfigured).toBe(true);
      expect((saved as unknown as Record<string, unknown>).smtpPassword).toBeUndefined();
      expect((saved as unknown as Record<string, unknown>).smtpPasswordEnc).toBeUndefined();

      // Stored ciphertext is encrypted, NOT plaintext, and decrypts back cleanly
      const rawEnc = getChannelRow().smtpPasswordEnc;
      expect(rawEnc).toBeTruthy();
      expect(rawEnc).not.toContain(secret);
      expect(crypto.decrypt(Buffer.from(rawEnc!, 'base64')).toString('utf8')).toBe(secret);

      // Audit log never contains raw or encrypted password
      const auditJson = JSON.stringify(auditLogs[0]);
      expect(auditJson).not.toContain(secret);
      expect(auditJson).not.toContain(rawEnc!);
      expect((auditLogs[0].after as Record<string, unknown>).hasSmtpPassword).toBe(true);
      expect((auditLogs[0].after as Record<string, unknown>).smtpPasswordChanged).toBe(true);

      // Sending empty smtpPassword without clearSmtpPassword keeps the stored password
      const preserved = await channelsService.updateChannelSettings(
        { fromName: 'Nexus Payroll', smtpPassword: '' },
        { actorId: 'admin-1' },
      );
      expect(preserved.hasSmtpPassword).toBe(true);
      expect(getChannelRow().smtpPasswordEnc).toBe(rawEnc);
      expect((auditLogs[1].after as Record<string, unknown>).smtpPasswordChanged).toBe(false);

      // clearSmtpPassword=true removes stored password
      const cleared = await channelsService.updateChannelSettings(
        { clearSmtpPassword: true },
        { actorId: 'admin-1' },
      );
      expect(cleared.hasSmtpPassword).toBe(false);
      expect(getChannelRow().smtpPasswordEnc).toBeNull();
      expect((auditLogs[2].after as Record<string, unknown>).smtpPasswordChanged).toBe(true);
    });

    it('validates DTO bounds for smtpPort and emails', async () => {
      const badPort = plainToInstance(UpdateNotificationChannelSettingsDto, { smtpPort: 70000 });
      expect((await validate(badPort)).length).toBeGreaterThan(0);

      const badEmail = plainToInstance(UpdateNotificationChannelSettingsDto, {
        fromEmail: 'not-an-email',
      });
      expect((await validate(badEmail)).length).toBeGreaterThan(0);

      const badTestEmail = plainToInstance(TestNotificationSmtpDto, { toEmail: 'invalid' });
      expect((await validate(badTestEmail)).length).toBeGreaterThan(0);

      const badTemplate = plainToInstance(UpdateNotificationTemplateDto, { titleTemplate: '' });
      expect((await validate(badTemplate)).length).toBeGreaterThan(0);
    });
  });

  describe('POST /settings/notification-channels/test-smtp (Real Local TCP Mock SMTP)', () => {
    it('completes 220 -> EHLO -> AUTH LOGIN -> MAIL FROM -> RCPT TO -> DATA -> 250 -> QUIT and records lastTestSuccess=true', async () => {
      const mockServer = await startLocalMockSmtpServer();
      try {
        const { channelsService, getChannelRow, auditLogs } = makeHarness();

        await channelsService.updateChannelSettings(
          {
            smtpHost: '127.0.0.1',
            smtpPort: mockServer.port,
            smtpSecure: false,
            smtpUser: 'smtp-tester',
            smtpPassword: 'smtp-password-123',
            fromName: 'Cửa hàng Minh Phát',
            fromEmail: 'noreply@minhphat.vn',
            replyToEmail: 'hr@minhphat.vn',
          },
          { actorId: 'admin-1' },
        );

        const result = await channelsService.testSmtp(
          { toEmail: 'owner@minhphat.vn' },
          { actorId: 'admin-1' },
        );

        expect(result.success).toBe(true);
        expect(result.message).toContain('thành công');
        expect(result.testedAt).toBeTruthy();

        // Protocol verification on mock TCP SMTP server
        expect(mockServer.capture.authUser).toBe('smtp-tester');
        expect(mockServer.capture.authPass).toBe('smtp-password-123');
        expect(mockServer.capture.mailFrom).toBe('<noreply@minhphat.vn>');
        expect(mockServer.capture.rcptTo).toBe('<owner@minhphat.vn>');
        expect(mockServer.capture.commands).toEqual(
          expect.arrayContaining(['AUTH LOGIN', 'DATA', 'QUIT']),
        );
        expect(mockServer.capture.dataText).toContain('Subject: =?UTF-8?B?');
        expect(mockServer.capture.dataText).toContain('Reply-To: <hr@minhphat.vn>');

        // DB state & audit verification
        expect(getChannelRow().lastTestSuccess).toBe(true);
        expect(getChannelRow().lastTestedAt).toBeInstanceOf(Date);
        const testAudit = auditLogs.find((e) => e.entity === 'NotificationSmtpTest');
        expect(testAudit).toBeDefined();
        expect(JSON.stringify(testAudit)).not.toContain('smtp-password-123');
      } finally {
        await mockServer.close();
      }
    });

    it('records lastTestSuccess=false when SMTP server rejects credentials with 535', async () => {
      const mockServer = await startLocalMockSmtpServer({ rejectAuth535: true });
      try {
        const { channelsService, getChannelRow } = makeHarness();

        await channelsService.updateChannelSettings(
          {
            smtpHost: '127.0.0.1',
            smtpPort: mockServer.port,
            smtpSecure: false,
            smtpUser: 'wrong-user',
            smtpPassword: 'wrong-password',
            fromEmail: 'noreply@minhphat.vn',
          },
          { actorId: 'admin-1' },
        );

        const result = await channelsService.testSmtp(
          { toEmail: 'owner@minhphat.vn' },
          { actorId: 'admin-1' },
        );

        expect(result.success).toBe(false);
        expect(result.message).toContain('535');
        expect(getChannelRow().lastTestSuccess).toBe(false);
        expect(getChannelRow().lastTestMessage).toContain('535');
      } finally {
        await mockServer.close();
      }
    });

    it('throws 400 when testSmtp is called before configuring smtpHost/fromEmail', async () => {
      const { channelsService } = makeHarness();
      await expect(
        channelsService.testSmtp({ toEmail: 'owner@minhphat.vn' }, { actorId: 'admin-1' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Templates CRUD, variable validation, reset & preview', () => {
    it('updates valid template, rejects unknown {{unknownVar}} (400), resets to default, and renders preview', async () => {
      const { channelsService, auditLogs } = makeHarness();

      // Reject unknown placeholder
      await expect(
        channelsService.updateTemplate(
          'PAYSLIP_PUBLISHED',
          {
            titleTemplate: 'Phiếu lương {{month}} cho {{unknownVar}}',
            bodyTemplate: 'Nội dung {{employeeName}}',
          },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(/unknownVar/);

      // Reject unknown eventKey
      await expect(
        channelsService.updateTemplate(
          'NON_EXISTENT_EVENT',
          { inAppEnabled: false },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(NotFoundException);

      // Valid update using allowed vars + common companyName
      const updated = await channelsService.updateTemplate(
        'PAYSLIP_PUBLISHED',
        {
          inAppEnabled: true,
          emailEnabled: true,
          titleTemplate: '[{{companyName}}] Phiếu lương {{month}}',
          bodyTemplate:
            'Chào {{employeeName}}, thực nhận {{netPay}} (xác nhận trong {{confirmDays}} ngày).',
        },
        { actorId: 'admin-1' },
      );
      expect(updated.isCustomized).toBe(true);
      expect(updated.emailEnabled).toBe(true);
      expect(auditLogs.some((e) => e.entity === 'NotificationTemplate')).toBe(true);

      // Preview renders Vietnamese sample values + companyName + custom override
      const preview = await channelsService.previewTemplate({
        eventKey: 'PAYSLIP_PUBLISHED',
        titleTemplate: '[{{companyName}}] Phiếu lương {{month}}',
        bodyTemplate: 'Chào {{employeeName}}, thực nhận {{netPay}}.',
        sampleVariables: { employeeName: 'Trần Thị Bình' },
      });
      expect(preview.renderedTitle).toBe('[Cửa hàng Minh Phát] Phiếu lương 12/2026');
      expect(preview.renderedBody).toBe('Chào Trần Thị Bình, thực nhận 12.500.000 đ.');
      expect(preview.variablesUsed).toEqual(
        expect.arrayContaining(['companyName', 'month', 'employeeName', 'netPay']),
      );

      // Reset restores default templates and channel flags
      const reset = await channelsService.resetTemplate('PAYSLIP_PUBLISHED', {
        actorId: 'admin-1',
      });
      expect(reset.isCustomized).toBe(false);
      expect(reset.inAppEnabled).toBe(true);
      expect(reset.emailEnabled).toBe(false);
      expect(reset.titleTemplate).toBe(reset.defaultTitleTemplate);
      expect(reset.bodyTemplate).toBe(reset.defaultBodyTemplate);
    });
  });

  describe('NotificationService runtime gating, templates & fail-safe email', () => {
    it('respects global inAppEnabled toggle and preserves legacy wording until template is customized', async () => {
      const { channelsService, notificationService, notificationsCreated } = makeHarness();

      // Default template untouched + preserveCallerWhenDefault=true -> keeps exact caller wording
      await notificationService.notifyUser('u-1', {
        type: 'TIMESHEET_UPCOMING',
        title: 'Nhắc hạn chốt công tháng 11/2026 (còn 2 ngày)',
        body: 'Nội dung cũ nguyên vẹn.',
        eventKey: 'CUTOFF_REMINDER',
        templateVars: {
          kindLabel: 'chốt công',
          targetMonth: '11/2026',
          cutoffDate: '02/12/2026',
        },
        preserveCallerWhenDefault: true,
      });
      expect(notificationsCreated).toHaveLength(1);
      expect(notificationsCreated[0].title).toBe('Nhắc hạn chốt công tháng 11/2026 (còn 2 ngày)');

      // Customize CUTOFF_REMINDER -> renders custom template
      await channelsService.updateTemplate(
        'CUTOFF_REMINDER',
        {
          titleTemplate: '[{{companyName}}] Khẩn: {{kindLabel}} {{targetMonth}}',
          bodyTemplate: 'Vui lòng hoàn tất {{kindLabel}} trước {{cutoffDate}}.',
        },
        { actorId: 'admin-1' },
      );

      await notificationService.notifyUser('u-1', {
        type: 'TIMESHEET_UPCOMING',
        title: 'Fallback',
        body: 'Fallback body',
        eventKey: 'CUTOFF_REMINDER',
        templateVars: {
          kindLabel: 'chốt công',
          targetMonth: '11/2026',
          cutoffDate: '02/12/2026',
        },
        preserveCallerWhenDefault: true,
      });
      expect(notificationsCreated).toHaveLength(2);
      expect(notificationsCreated[1].title).toBe('[Cửa hàng Minh Phát] Khẩn: chốt công 11/2026');
      expect(notificationsCreated[1].body).toBe('Vui lòng hoàn tất chốt công trước 02/12/2026.');

      // Disable In-App globally -> skips creating notifications
      await channelsService.updateChannelSettings({ inAppEnabled: false }, { actorId: 'admin-1' });
      await notificationService.notifyUser('u-1', {
        type: 'TEST',
        title: 'Should be skipped',
      });
      expect(notificationsCreated).toHaveLength(2);
    });

    it('sends email asynchronously without ever throwing when SMTP fails', async () => {
      const mockServer = await startLocalMockSmtpServer({ rejectAuth535: true });
      try {
        const { channelsService, notificationService, notificationsCreated } = makeHarness();

        await channelsService.updateChannelSettings(
          {
            inAppEnabled: true,
            emailEnabled: true,
            smtpHost: '127.0.0.1',
            smtpPort: mockServer.port,
            smtpSecure: false,
            smtpUser: 'bad-user',
            smtpPassword: 'bad-password',
            fromEmail: 'noreply@minhphat.vn',
          },
          { actorId: 'admin-1' },
        );
        await channelsService.updateTemplate(
          'CUTOFF_REMINDER',
          { inAppEnabled: true, emailEnabled: true },
          { actorId: 'admin-1' },
        );

        // Must NOT throw even though SMTP rejects with 535
        await expect(
          notificationService.notifyUser('u-fail', {
            type: 'TIMESHEET_UPCOMING',
            title: 'Nhắc chốt công',
            body: 'Kiểm tra bảng công',
            eventKey: 'CUTOFF_REMINDER',
            templateVars: {
              kindLabel: 'chốt công',
              targetMonth: '12/2026',
              cutoffDate: '02/01/2027',
            },
          }),
        ).resolves.toBeUndefined();

        // Allow fire-and-forget email attempt to settle cleanly before closing server
        await new Promise((res) => setTimeout(res, 150));

        // In-App notification still succeeded
        expect(notificationsCreated).toHaveLength(1);
        expect(mockServer.capture.authUser).toBe('bad-user');
      } finally {
        await mockServer.close();
      }
    });
  });

  describe('RBAC scope=ALL & AuditLog redaction', () => {
    const reflector = new Reflector();
    const guard = new PermissionsGuard(reflector);

    const makeExecCtx = (handler: (...args: unknown[]) => unknown, user?: RequestUser) =>
      ({
        getHandler: () => handler,
        getClass: () => SettingsController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;

    const adminUser: RequestUser = {
      id: 'admin-1',
      email: 'admin@demo.local',
      roles: ['admin'],
      permissions: ['company:read', 'company:update'],
      permissionScopes: { 'company:read': 'ALL', 'company:update': 'ALL' },
      isSuperAdmin: true,
    };

    const managerUser: RequestUser = {
      id: 'mgr-1',
      email: 'mgr@demo.local',
      roles: ['manager'],
      permissions: ['company:read'],
      permissionScopes: { 'company:read': 'ALL' },
      isSuperAdmin: false,
    };

    const branchScopedUser: RequestUser = {
      id: 'branch-1',
      email: 'branch@demo.local',
      roles: ['branch_manager'],
      permissions: ['company:read', 'company:update'],
      permissionScopes: { 'company:read': 'BRANCH', 'company:update': 'BRANCH' },
      isSuperAdmin: false,
    };

    const hrUser: RequestUser = {
      id: 'hr-1',
      email: 'hr@demo.local',
      roles: ['hr'],
      permissions: ['payroll:read', 'payroll:update'],
      permissionScopes: { 'payroll:read': 'ALL', 'payroll:update': 'ALL' },
      isSuperAdmin: false,
    };

    it('enforces Admin=R/W, Manager=R only, HR & branch_scoped=403 across all 6 routes', async () => {
      const mockChannels = {
        getSettingsAndTemplates: vi.fn().mockResolvedValue({ settings: {}, templates: [] }),
        updateChannelSettings: vi.fn().mockResolvedValue({}),
        testSmtp: vi.fn().mockResolvedValue({ success: true }),
        previewTemplate: vi
          .fn()
          .mockResolvedValue({ renderedTitle: '', renderedBody: '', variablesUsed: [] }),
        updateTemplate: vi.fn().mockResolvedValue({}),
        resetTemplate: vi.fn().mockResolvedValue({}),
      };
      const controller = new SettingsController(
        {} as unknown as SettingsService,
        undefined,
        mockChannels as unknown as NotificationChannelsService,
      );

      // Admin passes all
      await controller.getNotificationChannels(adminUser);
      await controller.updateNotificationChannels({}, adminUser);
      await controller.testNotificationSmtp({ toEmail: 'a@b.co' }, adminUser);
      await controller.previewNotificationTemplate(
        { titleTemplate: 'A', bodyTemplate: 'B' },
        adminUser,
      );
      await controller.updateNotificationTemplate('CUTOFF_REMINDER', {}, adminUser);
      await controller.resetNotificationTemplate('CUTOFF_REMINDER', adminUser);
      expect(mockChannels.getSettingsAndTemplates).toHaveBeenCalledTimes(1);
      expect(mockChannels.resetTemplate).toHaveBeenCalledTimes(1);

      // Manager: read & preview allowed; mutations blocked by guard AND assertAllScope
      await controller.getNotificationChannels(managerUser);
      await controller.previewNotificationTemplate(
        { titleTemplate: 'A', bodyTemplate: 'B' },
        managerUser,
      );
      expect(() =>
        guard.canActivate(
          makeExecCtx(
            SettingsController.prototype.updateNotificationChannels as never,
            managerUser,
          ),
        ),
      ).toThrow(ForbiddenException);
      expect(() => controller.updateNotificationChannels({}, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.testNotificationSmtp({ toEmail: 'a@b.co' }, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() =>
        controller.updateNotificationTemplate('CUTOFF_REMINDER', {}, managerUser),
      ).toThrow(ForbiddenException);
      expect(() => controller.resetNotificationTemplate('CUTOFF_REMINDER', managerUser)).toThrow(
        ForbiddenException,
      );

      // HR & branch_scoped blocked everywhere
      for (const user of [hrUser, branchScopedUser]) {
        expect(() => controller.getNotificationChannels(user)).toThrow(ForbiddenException);
        expect(() => controller.updateNotificationChannels({}, user)).toThrow(ForbiddenException);
        expect(() => controller.testNotificationSmtp({ toEmail: 'a@b.co' }, user)).toThrow(
          ForbiddenException,
        );
        expect(() =>
          controller.previewNotificationTemplate({ titleTemplate: 'A', bodyTemplate: 'B' }, user),
        ).toThrow(ForbiddenException);
        expect(() => controller.updateNotificationTemplate('CUTOFF_REMINDER', {}, user)).toThrow(
          ForbiddenException,
        );
        expect(() => controller.resetNotificationTemplate('CUTOFF_REMINDER', user)).toThrow(
          ForbiddenException,
        );
      }
    });

    it('preserves hasSmtpPassword/smtpPasswordChanged in audit logs while redacting raw/encrypted smtpPassword fields', async () => {
      const prismaMock = {
        auditLog: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'log-1',
              entity: 'NotificationChannelSettings',
              action: 'UPDATE',
              before: { hasSmtpPassword: false, smtpPassword: 'leaked-raw-password' },
              after: {
                hasSmtpPassword: true,
                smtpPasswordChanged: true,
                smtpPasswordEnc: 'base64-cipher',
              },
              createdAt: new Date(),
              actor: null,
            },
          ]),
        },
      };
      const dashboard = new DashboardService(prismaMock as unknown as PrismaService);
      const logs = await dashboard.auditLogs({
        entity: 'NotificationChannelSettings,NotificationSmtpTest,NotificationTemplate',
      });

      expect(logs).toHaveLength(1);
      expect(logs[0].before).toEqual({
        hasSmtpPassword: false,
        smtpPassword: '[REDACTED]',
      });
      expect(logs[0].after).toEqual({
        hasSmtpPassword: true,
        smtpPasswordChanged: true,
        smtpPasswordEnc: '[REDACTED]',
      });
    });
  });
});
