import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { ReportsService } from './reports.service';
import { RangeQueryDto } from './dto/range-query.dto';
import { StatementRangeDto } from './dto/statement-range.dto';
import { StuckOrdersQueryDto } from './dto/stuck-orders-query.dto';
import { PatentRunwayQueryDto } from './dto/patent-runway-query.dto';
import { WeekQueryDto } from './dto/week-query.dto';
import { MonthQueryDto } from './dto/month-query.dto';
import { DiscountLogQueryDto } from './dto/discount-log-query.dto';

@Controller('reports')
@Roles('OWNER')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('discount-log')
  discountLog(@CurrentUser() user: JwtPayload, @Query() q: DiscountLogQueryDto) {
    return this.reports.discountLog(user.orgId, q);
  }

  @Get('dashboard')
  dashboard(@CurrentUser() user: JwtPayload, @Query() q: RangeQueryDto, @Query('branchId') branchId?: string) {
    return this.reports.dashboard(user.orgId, q.from, q.to, branchId);
  }

  /**
   * When does this tenant stop being on the patent. OWNER only, like the rest of /reports: this is
   * the owner's tax exposure, not something an admin needs to see.
   */
  @Get('tax/patent-runway')
  patentRunway(@CurrentUser() user: JwtPayload, @Query() q: PatentRunwayQueryDto) {
    return this.reports.patentRunway(user.orgId, q.growthPct ?? 0);
  }

  @Roles('OWNER', 'ADMIN')
  @Get('debtors')
  debtors(@CurrentUser() user: JwtPayload) {
    return this.reports.debtors(user.orgId);
  }

  @Roles('OWNER', 'ADMIN')
  @Get('stuck-orders')
  stuckOrders(@CurrentUser() user: JwtPayload, @Query() q: StuckOrdersQueryDto) {
    return this.reports.stuckOrders(user.orgId, q.days ?? 3);
  }

  @Get('payroll')
  payroll(@CurrentUser() user: JwtPayload, @Query() q: RangeQueryDto) {
    return this.reports.payroll(user.orgId, q.from, q.to);
  }

  @Get('payroll-statement')
  payrollStatement(@CurrentUser() user: JwtPayload, @Query() q: StatementRangeDto) {
    return this.reports.payrollStatement(user.orgId, q.from, q.to);
  }

  @Get('payroll-statement/:userId')
  payrollStatementDetail(@CurrentUser() user: JwtPayload, @Param('userId') userId: string, @Query() q: StatementRangeDto) {
    return this.reports.payrollStatementDetail(user.orgId, userId, q.from, q.to);
  }

  /**
   * One person's month, broken down. OWNER only — and deliberately not OWNER+ADMIN like `/debtors`:
   * an administrator running the counter has no business knowing what the master beside her earns.
   * She can record an advance (`POST /payroll/adjustments`) without seeing the total it comes off.
   */
  @Get('payroll/:userId')
  payrollForUser(@CurrentUser() user: JwtPayload, @Param('userId') userId: string, @Query() q: MonthQueryDto) {
    return this.reports.payrollForUser(user.orgId, userId, q.month, { viewerRole: user.role, shifts: q.shifts });
  }

  /** Та же неделя пн–вс, что режет «Свести неделю». OWNER — по той же причине, что месяц выше. */
  @Get('payroll/:userId/week')
  payrollForWeek(@CurrentUser() user: JwtPayload, @Param('userId') userId: string, @Query() q: WeekQueryDto) {
    return this.reports.ownerPayrollForWeek(user.orgId, userId, q.week, q.shifts);
  }
}
