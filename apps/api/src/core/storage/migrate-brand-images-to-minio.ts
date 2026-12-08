import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

async function main() {
  const execute = process.argv.includes('--execute');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const storage = app.get(StorageService);
    const [users, employees, settings] = await Promise.all([
      prisma.user.findMany({
        select: { avatarUrl: true, avatarPortraitUrl: true, avatarCropUrl: true },
      }),
      prisma.employee.findMany({ select: { photoUrl: true } }),
      prisma.companySetting.findMany({ select: { logoKey: true } }),
    ]);
    const keys = new Set<string>();
    const add = (key: string | null | undefined) => {
      if (key?.startsWith('avatars/') || key?.startsWith('company/brand/')) keys.add(key);
    };
    users.forEach((user) => {
      add(user.avatarUrl);
      add(user.avatarPortraitUrl);
      add(user.avatarCropUrl);
    });
    employees.forEach((employee) => add(employee.photoUrl));
    settings.forEach((setting) => add(setting.logoKey));

    const report = {
      mode: execute ? 'execute' : 'dry-run',
      referencedKeys: keys.size,
      migrated: 0,
      alreadyPresent: 0,
      failures: [] as Array<{ key: string; message: string }>,
      ...(execute ? {} : { keys: [...keys] }),
    };

    if (execute) {
      for (const key of keys) {
        try {
          const result = await storage.migrateGoogleDriveObjectToMinio(key);
          if (result === 'migrated') report.migrated += 1;
          else report.alreadyPresent += 1;
        } catch (error) {
          report.failures.push({ key, message: (error as Error).message });
        }
      }
    }

    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (report.failures.length) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
