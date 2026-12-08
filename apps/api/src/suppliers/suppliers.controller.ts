import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { SuppliersService } from './suppliers.service';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';
import { CreateLegalEntityDto, UpdateLegalEntityDto } from './dto/legal-entity.dto';
import { CreateSupplierPaymentDto } from './dto/supplier-payment.dto';

@Controller('suppliers')
@Roles('OWNER', 'ADMIN')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload, @Query('q') q?: string) {
    return this.suppliers.list(user.orgId, q);
  }

  @Get(':id')
  getOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.suppliers.getDetail(user.orgId, id);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateSupplierDto) {
    return this.suppliers.create(user.orgId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.suppliers.update(user.orgId, id, dto);
  }

  @Post(':id/legal-entities')
  addLegalEntity(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: CreateLegalEntityDto) {
    return this.suppliers.addLegalEntity(user.orgId, id, dto);
  }

  @Patch(':id/legal-entities/:leId')
  updateLegalEntity(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('leId') leId: string,
    @Body() dto: UpdateLegalEntityDto,
  ) {
    return this.suppliers.updateLegalEntity(user.orgId, id, leId, dto);
  }

  @Post(':id/payments')
  addPayment(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: CreateSupplierPaymentDto) {
    return this.suppliers.addPayment(user.orgId, id, dto);
  }
}
