import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { ReportsService } from '../reports/reports.service';
import { MonthQueryDto } from '../reports/dto/month-query.dto';
import { WeekQueryDto } from '../reports/dto/week-query.dto';

/**
 * «Мои деньги» — единственный зарплатный маршрут, открытый мастеру.
 *
 * `userId` берётся из токена И ТОЛЬКО ИЗ НЕГО. `userId` в запросе игнорируется молча, а не
 * отвергается ошибкой: отказ подтвердил бы, что такой id существует, — то есть превратил бы дверь в
 * справочник сотрудников. Проверять тут нечего, потому что подставлять некуда.
 *
 * `shifts` сюда тоже не передаётся, хотя DTO его принимает: число смен — то, что владелец вводит при
 * сведении месяца, и сотрудник не должен рисовать себе оклад, которого ему не начислили.
 */
@Controller('me')
@Roles('OWNER', 'ADMIN', 'MASTER')
export class MyPayrollController {
  constructor(private readonly reports: ReportsService) {}

  @Get('payroll')
  myPayroll(@CurrentUser() user: JwtPayload, @Query() q: MonthQueryDto) {
    return this.reports.payrollForUser(user.orgId, user.sub, q.month, { viewerRole: user.role });
  }


  @Get('payroll/week')
  myPayrollWeek(@CurrentUser() user: JwtPayload, @Query() q: WeekQueryDto) {
    return this.reports.payrollForWeek(user.orgId, user.sub, q.week, { viewerRole: user.role });
  }
}
