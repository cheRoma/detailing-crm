import { Body, Controller, Get, Param, ParseEnumPipe, Patch, Post, Put } from '@nestjs/common';
import { IncludedWashStage } from '@prisma/client';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { ServicesService } from './services.service';
import { CreateServiceDto, SetWashTariffDto, SetWrapEligibilityDto, UpdateServiceDto } from './dto/service.dto';

@Controller('services')
@Roles('OWNER', 'ADMIN')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.services.list(user.orgId);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateServiceDto) {
    return this.services.create(user.orgId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateServiceDto) {
    return this.services.update(user.orgId, id, dto);
  }

  @Put('included-washes/:stage')
  @Roles('OWNER')
  setWashTariff(
    @CurrentUser() user: JwtPayload,
    @Param('stage', new ParseEnumPipe(IncludedWashStage)) stage: IncludedWashStage,
    @Body() dto: SetWashTariffDto,
  ) {
    return this.services.setWashTariff(user.orgId, stage, dto.serviceId);
  }

  @Put(':id/wrap-eligibility')
  @Roles('OWNER')
  setWrapEligibility(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SetWrapEligibilityDto) {
    return this.services.setWrapEligibility(user.orgId, id, dto.eligible);
  }
}
