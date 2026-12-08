import { Body, Controller, Headers, Param, Post } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { idempotencyRequest } from '../common/idempotency';
import { AppendComplexDto } from '../orders/dto/append-items.dto';
import { OrdersService } from '../orders/orders.service';

@Controller('orders')
export class BundleOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Roles('OWNER', 'ADMIN')
  @Post(':id/complex')
  appendComplex(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AppendComplexDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const idem = idempotencyRequest({ orgId: user.orgId, userId: user.sub, scope: 'orders.appendComplex', target: id }, key, dto);
    return this.orders.appendComplex(user.orgId, id, dto.bundleId, { role: user.role, userId: user.sub }, idem, dto.discountReason);
  }
}
