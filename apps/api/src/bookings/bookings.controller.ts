import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { BookingsService } from './bookings.service';
import { CalendarQueryDto } from './dto/calendar-query.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { UpdateNoteDto } from '../common/update-note.dto';

@Controller('bookings')
@Roles('OWNER', 'ADMIN')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateBookingDto) {
    return this.bookings.createByAdmin(user.orgId, dto);
  }

  @Patch(':id/status')
  changeStatus(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateStatusDto) {
    return this.bookings.changeStatus(user.orgId, id, dto.status, { actorId: user.sub, responsibleAdminId: dto.responsibleAdminId });
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.bookings.restoreCancelled(user.orgId, id);
  }

  // Confirm an incoming site request into a scheduled booking. Same body as create — an incoming
  // request has no client/car/slot yet, so the admin assigns them all here, atomically.
  @Post(':id/confirm')
  confirm(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: CreateBookingDto) {
    return this.bookings.confirmRequest(user.orgId, id, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateBookingDto) {
    return this.bookings.update(user.orgId, id, dto);
  }

  // Заметка — единственное, что мастер вправе писать в строке календаря: он у машины и слышит просьбу
  // клиента раньше всех. Method-level @Roles перекрывает class-level, как и на `calendar` ниже.
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Patch(':id/comment')
  setComment(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateNoteDto) {
    return this.bookings.setComment(user.orgId, id, dto.comment ?? null, { role: user.role, userId: user.sub });
  }

  // Just the count, for the calendar's «Заявки» badge — the notes (names/phones) are only fetched
  // when an admin actually opens the panel, not on every calendar render.
  @Get('requests/count')
  requestsCount(@CurrentUser() user: JwtPayload) {
    return this.bookings.countRequests(user.orgId);
  }

  @Get('requests')
  listRequests(@CurrentUser() user: JwtPayload) {
    return this.bookings.listRequests(user.orgId);
  }

  @Get('day-summary')
  daySummary(@CurrentUser() user: JwtPayload, @Query() q: CalendarQueryDto) {
    return this.bookings.daySummary(user.orgId, q.date);
  }

  // Masters may read the calendar (their own bookings only); method-level @Roles
  // overrides the class-level @Roles('OWNER', 'ADMIN') via getAllAndOverride in RolesGuard.
  @Roles('OWNER', 'ADMIN', 'MASTER')
  @Get('calendar')
  calendar(@CurrentUser() user: JwtPayload, @Query() q: CalendarQueryDto) {
    return this.bookings.calendar(user.orgId, q.date, q.days ?? 1, { role: user.role, userId: user.sub });
  }
}
