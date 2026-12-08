import { Body, Controller, Get, Headers, Param, Patch, Post } from '@nestjs/common';
import { JwtPayload } from '../auth/auth.service';
import { CurrentUser, Roles } from '../auth/decorators';
import { AdjustLoyaltyDto, LoyaltyTermsDto } from './loyalty.dto';
import { LoyaltyService } from './loyalty.service';

@Controller('clients/:id/loyalty')
@Roles('OWNER', 'ADMIN')
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get()
  get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.loyalty.get(user.orgId, id);
  }

  @Patch()
  @Roles('OWNER')
  setTerms(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: LoyaltyTermsDto) {
    return this.loyalty.setTerms(user.orgId, id, dto);
  }

  @Post('adjustments')
  @Roles('OWNER')
  adjust(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: AdjustLoyaltyDto, @Headers('idempotency-key') key?: string) {
    return this.loyalty.adjust(user.orgId, id, user.sub, dto, key);
  }
}
