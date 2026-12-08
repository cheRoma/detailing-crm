import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { MaterialsService } from './materials.service';
import { ConsumptionService } from './consumption.service';
import { CreateMaterialDto, IntakeDto, UpdateMaterialDto } from './dto/material.dto';
import { AdjustDto, ConsumptionQueryDto, CorrectionDto, InventoryDto } from './dto/stock-ops.dto';
import { ShelfStateDto } from './dto/shelf.dto';

@Controller('materials')
@Roles('OWNER', 'ADMIN')
export class MaterialsController {
  constructor(
    private readonly materials: MaterialsService,
    private readonly consumption: ConsumptionService,
  ) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.materials.list(user.orgId);
  }

  /** The shelf for everyone, the master included. No money in the select — see `shelfList`. */
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('shelf')
  shelf(@CurrentUser() user: JwtPayload) {
    return this.materials.shelfList(user.orgId);
  }

  /**
   * «Что это за банка?» — the only question a scan can ask.
   *
   * Not a 404 for an unknown code: an unrecognised bottle is not an error, it is the ordinary first
   * meeting with a new one, and the screen answers it with «заведём её один раз». A 404 would have the
   * browser log an error for the most common event on the screen.
   *
   * WRAPPED in an object, and that is not decoration. A bare `null` returned from a Nest handler is
   * serialised as an EMPTY BODY — 200, zero bytes — and the caller's `res.json()` then dies on «Unexpected
   * end of JSON input». Which is exactly what happened: the scan worked, the code was read, and the
   * screen blew up on the way back. `{ material: null }` is a JSON answer to a JSON question.
   */
  @Get('by-barcode/:code')
  async byBarcode(@CurrentUser() user: JwtPayload, @Param('code') code: string) {
    return { material: await this.materials.byBarcode(user.orgId, code) };
  }

  /** Stock-take sessions, newest first — the list the «Расход» page navigates by. */
  @Get('counts')
  counts(@CurrentUser() user: JwtPayload) {
    return this.consumption.counts(user.orgId);
  }

  /** Between the previous stock-take and this one (`?count=`; the latest by default). */
  @Get('consumption')
  consumptionReport(@CurrentUser() user: JwtPayload, @Query() q: ConsumptionQueryDto) {
    return this.consumption.consumption(user.orgId, q.count || undefined);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateMaterialDto) {
    return this.materials.create(user.orgId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateMaterialDto) {
    return this.materials.update(user.orgId, id, dto, user.sub);
  }

  /** The master's narrow door: the state and nothing else. */
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Patch(':id/shelf-state')
  setShelfState(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: ShelfStateDto) {
    return this.materials.setShelfState(user.orgId, id, dto.state, user.sub);
  }

  @Post(':id/ordered')
  markOrdered(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.materials.markOrdered(user.orgId, id, user.sub);
  }

  @Delete(':id/ordered')
  unmarkOrdered(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.materials.unmarkOrdered(user.orgId, id);
  }

  @Post(':id/intake')
  intake(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: IntakeDto) {
    return this.materials.intake(user.orgId, id, dto, user.sub);
  }

  @Get(':id/moves')
  moves(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.materials.moves(user.orgId, id);
  }

  @Get('low-stock')
  lowStock(@CurrentUser() user: JwtPayload) {
    return this.materials.lowStock(user.orgId);
  }

  @Get('negative-stock')
  negativeStock(@CurrentUser() user: JwtPayload) {
    return this.materials.negativeStock(user.orgId);
  }

  @Get('reconcile')
  reconcile(@CurrentUser() user: JwtPayload) {
    return this.materials.reconcile(user.orgId);
  }

  @Post(':id/adjust')
  adjust(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: AdjustDto) {
    return this.materials.adjust(user.orgId, id, dto.qtyDelta, dto.reason, user.sub);
  }

  @Post(':id/corrections')
  correct(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: CorrectionDto) {
    return this.materials.correctIntake(user.orgId, id, dto.correctsMoveId, dto.qtyDelta, dto.reason);
  }

  @Post('inventory')
  inventory(@CurrentUser() user: JwtPayload, @Body() dto: InventoryDto) {
    return this.materials.inventory(user.orgId, dto.counts, user.sub);
  }
}
