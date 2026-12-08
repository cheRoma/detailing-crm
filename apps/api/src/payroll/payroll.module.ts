import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PayrollReviewService } from './payroll-review.service';
import { ReportsModule } from '../reports/reports.module';
import { BranchesModule } from '../branches/branches.module';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { PayrollConfigService } from './payroll-config.service';
import { PayrollConfigController } from './payroll-config.controller';
import { PayoutService } from './payout.service';
import { PayoutController } from './payout.controller';
import { MyPayrollController } from './my-payroll.controller';
import { AdminShiftsController } from './admin-shifts.controller';

@Module({
  imports: [ReportsModule, BranchesModule, AuditModule],
  controllers: [SettingsController, PayrollConfigController, PayoutController, MyPayrollController, AdminShiftsController],
  providers: [SettingsService, PayrollConfigService, PayoutService, PayrollReviewService],
})
export class PayrollModule {}
