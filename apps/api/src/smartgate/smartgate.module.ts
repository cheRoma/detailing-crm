import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { GatePassController } from './gate-pass.controller';
import { GatePassCron } from './gate-pass.cron';
import { GatePassService } from './gate-pass.service';
import { SmartgateService } from './smartgate.service';

@Module({
  imports: [AuditModule],
  controllers: [GatePassController],
  providers: [SmartgateService, GatePassService, GatePassCron],
  exports: [SmartgateService],
})
export class SmartgateModule {}
