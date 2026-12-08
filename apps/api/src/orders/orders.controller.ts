import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseEnumPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { IncludedWashStage } from '@prisma/client';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { CreateWalkInDto } from './dto/create-walk-in.dto';
import { AppendItemsDto } from './dto/append-items.dto';
import { DeliveredDiscountDto, UpdateOrderDto } from './dto/update-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { DeliverOrderDto } from './dto/deliver-order.dto';
import { SetOrderExpensesDto } from './dto/order-expenses.dto';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { VoidPaymentDto } from './dto/void-payment.dto';
import { CheckoutOrderDto } from './dto/checkout-order.dto';
import { badRequestWithCode } from '../common/coded-exception';
import { COMMON_CODES } from '../common/common-error-codes';
import { AssignItemMasterDto } from './dto/assign-item-master.dto';
import { MarkIncludedWashDto } from './dto/mark-included-wash.dto';
import { SetItemMastersDto } from './dto/set-item-masters.dto';
import { OpenOrderDto } from './dto/open-order.dto';
import { UpdateNoteDto } from '../common/update-note.dto';
import { ChangeVehicleClassDto } from './dto/change-vehicle-class.dto';
import { idempotencyRequest } from '../common/idempotency';
import { ConfirmMasterCorrectionDto, PreviewMasterCorrectionDto } from './dto/master-correction.dto';
import { MasterCorrectionService } from './master-correction.service';
import { NoHttpAudit } from '../audit/activity-log.interceptor';
import { SelectAdminDto } from '../payroll/dto/select-admin.dto';

@Controller('orders')
@Roles('OWNER', 'ADMIN', 'MASTER')
export class OrdersController {
  constructor(private readonly orders: OrdersService, private readonly corrections: MasterCorrectionService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload, @Query() q: ListOrdersQueryDto) {
    return this.orders.list(user.orgId, { role: user.role, userId: user.sub }, q);
  }

  /**
   * The counts the chips and the banner need — true across the WHOLE list, not the page in front of you.
   *
   * DECLARED BEFORE `@Get(':id')`, and it has to be. Nest matches routes in declaration order, so with
   * these two swapped every request for `/orders/summary` would be handled by `getOne` with `id =
   * "summary"`, and answer 404 for an order nobody ever created. The bug is silent, obvious in
   * hindsight, and costs an afternoon.
   */
  @Get('summary')
  summary(
    @CurrentUser() user: JwtPayload,
    @Query('branchId') branchId?: string,
    @Query('vehicleId') vehicleId?: string,
    @Query('clientId') clientId?: string,
  ) {
    // The summary takes the SAME narrowing the list does, and it has to: the chips count the bucket
    // you are looking at. Narrow the list to one client and leave the summary counting the whole shop,
    // and «Готов 4» sits above a single row — a count that disagrees with the thing it is counting.
    return this.orders.summary(user.orgId, { role: user.role, userId: user.sub }, { branchId, vehicleId, clientId });
  }

  @Get(':id')
  getOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.getOne(user.orgId, id, { role: user.role, userId: user.sub });
  }

  @Roles('OWNER', 'ADMIN')
  @Put(':id/included-washes/:stage')
  @NoHttpAudit()
  markIncludedWash(
    @CurrentUser() user: JwtPayload, @Param('id') id: string,
    @Param('stage', new ParseEnumPipe(IncludedWashStage)) stage: IncludedWashStage,
    @Body() dto: MarkIncludedWashDto,
  ) {
    return this.orders.markIncludedWash(user.orgId, id, stage, dto, user.sub);
  }

  @Roles('OWNER', 'ADMIN')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateOrderDto) {
    return this.orders.createWalkIn(user.orgId, dto);
  }

  /** Create an order and, in the same transaction, a new client and/or car if they don't exist yet. */
  @Roles('OWNER', 'ADMIN')
  @Post('walk-in')
  createWalkIn(@CurrentUser() user: JwtPayload, @Body() dto: CreateWalkInDto) {
    return this.orders.createWalkInInline(user.orgId, dto);
  }

  /**
   * Additive scope change: survives a prepayment because it can only grow the bill.
   *
   * Additive also means a blind retry is NEW work, so both append routes honour `Idempotency-Key`
   * (see `common/idempotency.ts`): the same key with the same body answers again without appending.
   * No header — the old behaviour, so a tab opened before the deploy keeps working.
   */
  @Roles('OWNER', 'ADMIN')
  @Post(':id/items')
  appendItems(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AppendItemsDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const idem = idempotencyRequest({ orgId: user.orgId, userId: user.sub, scope: 'orders.appendItems', target: id }, key, dto);
    return this.orders.appendItems(user.orgId, id, dto.items, { role: user.role, userId: user.sub }, idem, dto.discountReason);
  }

  /** `dto.openPrices` supplies the amount for any booked open-price service not already priced at booking time. */
  @Roles('OWNER', 'ADMIN')
  @Post('from-booking/:bookingId')
  fromBooking(@CurrentUser() user: JwtPayload, @Param('bookingId') bookingId: string, @Body() dto: OpenOrderDto) {
    return this.orders.createFromBooking(user.orgId, bookingId, dto, user.sub);
  }


  @Roles('OWNER', 'ADMIN')
  @Delete(':id')
  remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.remove(user.orgId, id, user.sub);
  }

  @Roles('OWNER', 'ADMIN')
  @Patch(':id/responsible-admin')
  setResponsibleAdmin(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SelectAdminDto) {
    return this.orders.setResponsibleAdmin(user.orgId, id, dto);
  }

  @Roles('OWNER', 'ADMIN')
  @Put(':id/delivered-discount')
  setDeliveredDiscount(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: DeliveredDiscountDto) {
    return this.orders.setDeliveredDiscount(user.orgId, id, dto, { role: user.role, userId: user.sub });
  }

  @Roles('OWNER', 'ADMIN')
  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateOrderDto) {
    return this.orders.update(user.orgId, id, dto, { role: user.role, userId: user.sub });
  }

  // Заметка визита — единственная правка заказа, доступная мастеру, и единственная, не замороженная
  // выдачей: «вернётся в четверг за полировкой» пишут ровно в тот момент, когда машину отдают.
  // Всё остальное в PATCH :id (скидка, состав, мастер) остаётся OWNER/ADMIN.
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Patch(':id/comment')
  setComment(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateNoteDto) {
    return this.orders.setComment(user.orgId, id, dto.comment ?? null, { role: user.role, userId: user.sub });
  }

  @Patch(':id/status')
  changeStatus(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateOrderStatusDto) {
    return this.orders.changeStatus(user.orgId, id, dto.status, { role: user.role, userId: user.sub });
  }

  @Post(':id/deliver')
  deliver(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: DeliverOrderDto) {
    return this.orders.deliver(user.orgId, id, dto, { role: user.role, userId: user.sub });
  }

  @Roles('OWNER')
  @Get(':id/margin')
  margin(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.margin(user.orgId, id);
  }

  /** «Расходы» заказа — зарплаты по заказу, плёнка, прочее. Только владелец: это деньги людей. */
  @Roles('OWNER')
  @Get(':id/expenses')
  expenses(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.getExpenses(user.orgId, id);
  }

  @Roles('OWNER')
  @Put(':id/expenses')
  setExpenses(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SetOrderExpensesDto) {
    return this.orders.setExpenses(user.orgId, id, user.sub, dto);
  }

  @Roles('OWNER')
  @Post(':orderId/payments/:paymentId/void')
  @HttpCode(200)
  voidPayment(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: VoidPaymentDto,
  ) {
    return this.orders.voidPayment(user.orgId, orderId, paymentId, dto.reason, user.sub);
  }

  @Roles('OWNER', 'ADMIN')
  @Post(':id/payments')
  addPayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const idem = idempotencyRequest({ orgId: user.orgId, userId: user.sub, scope: 'orders.addPayment', target: id }, key, dto);
    return this.orders.addPayment(user.orgId, id, dto, user.sub, idem);
  }

  /**
   * The booking sheet's cash + card (+ hand-back) press. The key is REQUIRED here, unlike the append
   * routes: this route is new, there is no old tab to keep working, and it writes money.
   */
  @Roles('OWNER', 'ADMIN')
  @Post(':id/checkout')
  checkout(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CheckoutOrderDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const idem = idempotencyRequest({ orgId: user.orgId, userId: user.sub, scope: 'orders.checkout', target: id }, key, dto);
    if (!idem) throw badRequestWithCode('Idempotency-Key header is required', COMMON_CODES.IDEMPOTENCY_KEY_REQUIRED);
    return this.orders.checkout(user.orgId, id, dto, { role: user.role, userId: user.sub }, idem);
  }

  @Roles('OWNER', 'ADMIN')
  @Patch(':id/items/:itemId/master')
  assignItemMaster(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: AssignItemMasterDto,
  ) {
    return this.orders.assignItemMaster(user.orgId, id, itemId, dto.masterId, { role: user.role, userId: user.sub });
  }

  @Roles('OWNER')
  @Post(':id/items/:itemId/master-correction/preview')
  @HttpCode(200)
  @NoHttpAudit()
  previewMasterCorrection(
    @CurrentUser() user: JwtPayload, @Param('id') id: string, @Param('itemId') itemId: string,
    @Body() dto: PreviewMasterCorrectionDto,
  ) {
    return this.corrections.preview(user.orgId, id, itemId, dto);
  }

  @Roles('OWNER')
  @Post(':id/items/:itemId/master-correction')
  @HttpCode(200)
  @NoHttpAudit()
  confirmMasterCorrection(
    @CurrentUser() user: JwtPayload, @Param('id') id: string, @Param('itemId') itemId: string,
    @Body() dto: ConfirmMasterCorrectionDto, @Headers('idempotency-key') key?: string,
  ) {
    const idem = idempotencyRequest({ orgId: user.orgId, userId: user.sub, scope: 'orders.masterCorrection', target: `${id}/${itemId}` }, key, dto);
    if (!idem) throw badRequestWithCode('Idempotency-Key header is required', COMMON_CODES.IDEMPOTENCY_KEY_REQUIRED);
    return this.corrections.confirm(user.orgId, id, itemId, dto, idem);
  }

  @Roles('OWNER', 'ADMIN')
  @Put(':id/items/:itemId/masters')
  setItemMasters(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: SetItemMastersDto,
  ) {
    return this.orders.setItemMasters(user.orgId, id, itemId, dto.masters, { role: user.role, userId: user.sub });
  }

  /**
   * Что будет, если сменить класс. ДЕКЛАРИРОВАН ПОСЛЕ `@Get('summary')` и рядом с прочими
   * `:id`-маршрутами: Nest сопоставляет маршруты в порядке объявления, и этот файл уже платил за
   * то, что `summary` однажды перехватывался `getOne`.
   */
  @Roles('OWNER', 'ADMIN')
  @Get(':id/reprice-preview')
  repricePreview(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Query() q: ChangeVehicleClassDto) {
    return this.orders.repricePreview(user.orgId, id, q.vehicleClass);
  }

  @Roles('OWNER', 'ADMIN')
  @Patch(':id/vehicle-class')
  changeVehicleClass(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: ChangeVehicleClassDto) {
    return this.orders.changeVehicleClass(user.orgId, id, dto.vehicleClass, { userId: user.sub, role: user.role }, dto.discountReason);
  }
}
