import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { VehiclesService } from './vehicles.service';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';

@Controller('vehicles')
@Roles('OWNER', 'ADMIN')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  /** `?plate=о123вс` finds the car whichever alphabet it was typed in, on a full or partial number. */
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query('clientId') clientId?: string,
    @Query('plate') plate?: string,
  ) {
    return this.vehicles.list(user.orgId, clientId, plate);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateVehicleDto) {
    return this.vehicles.create(user.orgId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateVehicleDto) {
    return this.vehicles.update(user.orgId, id, dto);
  }
}
