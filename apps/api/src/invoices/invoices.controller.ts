import { Body, Controller, Get, Headers, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { InvoicesService } from './invoices.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { InvoiceStatusDto } from './dto/invoice-status.dto';
import { CreatePaymentDto } from '../orders/dto/create-payment.dto';
import { idempotencyRequest } from '../common/idempotency';
import { ListInvoicesQueryDto } from './dto/list-invoices-query.dto';

@Controller('invoices')
@Roles('OWNER', 'ADMIN')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload, @Query() query: ListInvoicesQueryDto) {
    return this.invoices.list(user.orgId, query);
  }

  @Get(':id')
  getOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.invoices.getOne(user.orgId, id);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateInvoiceDto) {
    return this.invoices.create(user.orgId, dto);
  }

  /** Re-price a draft after work was appended to one of its orders. */
  @Post(':id/rebuild')
  rebuild(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.invoices.rebuild(user.orgId, id);
  }

  /** Withdraw an unpaid invoice so a corrected one can be issued. */
  @Post(':id/cancel')
  cancel(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.invoices.cancel(user.orgId, id);
  }

  /** «Исправить»: withdraw a sent invoice and get back a fresh draft for the same period, in one move. */
  @Post(':id/revise')
  revise(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.invoices.revise(user.orgId, id);
  }

  @Patch(':id/status')
  changeStatus(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: InvoiceStatusDto) {
    return this.invoices.changeStatus(user.orgId, id, dto.status);
  }

  @Post(':id/payments')
  addPayment(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: CreatePaymentDto, @Headers('idempotency-key') key?: string) {
    const idem = idempotencyRequest({ orgId: user.orgId, userId: user.sub, scope: 'invoices.addPayment', target: id }, key, dto);
    return this.invoices.addPayment(user.orgId, id, dto, idem);
  }
}
