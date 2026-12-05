import { Global, Module } from '@nestjs/common';
import { PayslipSyncService } from './payslip-sync.service';

@Global()
@Module({
  providers: [PayslipSyncService],
  exports: [PayslipSyncService],
})
export class PayslipSyncModule {}
