import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { PayoutService } from './payout.service';
import { CloseMonthDto, ClosePayoutDto, CloseWeekDto } from './dto/close-payout.dto';
import { PayPayoutDto } from './dto/pay-payout.dto';
import { ListPayoutsDto } from './dto/list-payouts.dto';
import { ReconcilePayrollDto } from './dto/reconcile-payroll.dto';
import { PayrollReviewService } from './payroll-review.service';
import { NoHttpAudit } from '../audit/activity-log.interceptor';

@Controller('payroll/payouts')
@Roles('OWNER')
export class PayoutController {
  constructor(private readonly payouts: PayoutService, private readonly reviews: PayrollReviewService) {}
  @NoHttpAudit()
  @Post('reconcile') reconcile(@CurrentUser() u: JwtPayload, @Body() dto: ReconcilePayrollDto) {
    return this.reviews.resolve(u.orgId, u.sub, dto);
  }
  @Post('close') close(@CurrentUser() u: JwtPayload, @Body() dto: ClosePayoutDto) { return this.payouts.close(u.orgId, dto); }
  @Post('close-week') closeWeek(@CurrentUser() u: JwtPayload, @Body() dto: CloseWeekDto) { return this.payouts.closeWeek(u.orgId, dto); }
  /** Закрыть календарный месяц — границы считает API, не веб. См. CloseMonthDto. */
  @Post('close-month') closeMonth(@CurrentUser() u: JwtPayload, @Body() dto: CloseMonthDto) { return this.payouts.closeMonth(u.orgId, dto); }
  @Post(':id/pay') pay(@CurrentUser() u: JwtPayload, @Param('id') id: string, @Body() dto: PayPayoutDto) { return this.payouts.pay(u.orgId, id, dto); }
  @Get() list(@CurrentUser() u: JwtPayload, @Query() q: ListPayoutsDto) { return this.payouts.list(u.orgId, q.userId); }
}
