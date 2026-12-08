import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { PayrollConfigService } from './payroll-config.service';
import { UpsertProfileDto } from './dto/upsert-profile.dto';
import { CreateAdjustmentDto } from './dto/create-adjustment.dto';
import { ListAdjustmentsDto } from './dto/list-adjustments.dto';
import { MasterRateDto } from './dto/master-rate.dto';

@Controller('payroll')
@Roles('OWNER')
export class PayrollConfigController {
  constructor(private readonly config: PayrollConfigService) {}
  @Get('config/:userId/master-rates')
  masterRates(@CurrentUser() u: JwtPayload, @Param('userId') userId: string) {
    return this.config.masterRates(u.orgId, userId);
  }

  @Put('config/:userId/master-rates')
  putMasterRate(@CurrentUser() u: JwtPayload, @Param('userId') userId: string, @Body() dto: MasterRateDto) {
    return this.config.putMasterRate(u.orgId, userId, dto);
  }

  @Get('profiles/:userId') getProfile(@CurrentUser() u: JwtPayload, @Param('userId') userId: string, @Query('month') month?: string) { return this.config.getProfile(u.orgId, userId, month); }
  @Put('profiles/:userId') upsertProfile(@CurrentUser() u: JwtPayload, @Param('userId') userId: string, @Body() dto: UpsertProfileDto) { return this.config.upsertProfile(u.orgId, userId, dto); }

  @Roles('OWNER', 'ADMIN')
  @Post('adjustments')
  createAdjustment(@CurrentUser() u: JwtPayload, @Body() dto: CreateAdjustmentDto) { return this.config.createAdjustment(u.orgId, dto); }

  @Roles('OWNER', 'ADMIN')
  @Get('adjustments')
  listAdjustments(@CurrentUser() u: JwtPayload, @Query() q: ListAdjustmentsDto) { return this.config.listAdjustments(u.orgId, q); }
}
