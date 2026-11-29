import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { StorageController } from './storage.controller';
import { GoogleDriveStorageProvider } from './google-drive-storage.provider';
import { StorageCleanupService } from './storage-cleanup.service';

@Global()
@Module({
  controllers: [StorageController],
  providers: [StorageService, GoogleDriveStorageProvider, StorageCleanupService],
  exports: [StorageService, GoogleDriveStorageProvider, StorageCleanupService],
})
export class StorageModule {}
