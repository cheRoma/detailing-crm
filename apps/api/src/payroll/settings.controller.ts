import { Body, Controller, Get, Patch } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';

@Controller('settings')
@Roles('OWNER')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /**
   * DECLARED BEFORE `@Get()` — it has to be, and the reason is a bug this project has already paid for
   * once (`/orders/summary` was being served as an order with the id «summary»). Nest matches in
   * declaration order.
   *
   * The five vehicle-class dials, and ONLY those, for OWNER **and ADMIN**. The admin runs the warehouse —
   * he enters the norms and needs to see what a hand-over will actually take off the shelf — but payout
   * cadence, split rules and the acceptance-act policy are none of his business, and `GET /settings`
   * hands over all of it. Widening that endpoint to fix a screen would have been the cheap move and the
   * wrong one; a screen that 403s for an entire role is precisely how the orders list died last week.
   */
  @Roles('OWNER', 'ADMIN')
  @Get('vehicle-factors')
  vehicleFactors(@CurrentUser() user: JwtPayload) {
    return this.settings.vehicleFactors(user.orgId);
  }

  // Реквизиты для печатной бумаги. Тоже ВЫШЕ `@Get()` и по той же причине, что `vehicle-factors`:
  // Nest матчит в порядке объявления. OWNER+ADMIN — печатает админ, а весь `GET /settings` ему
  // закрыт, потому что там деньги мастеров.
  @Roles('OWNER', 'ADMIN')
  @Get('requisites')
  requisites(@CurrentUser() user: JwtPayload) {
    return this.settings.requisites(user.orgId);
  }

  @Get() get(@CurrentUser() user: JwtPayload) { return this.settings.get(user.orgId); }
  @Patch() update(@CurrentUser() user: JwtPayload, @Body() dto: UpdateSettingsDto) { return this.settings.update(user.orgId, dto); }
}
