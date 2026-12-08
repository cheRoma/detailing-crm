import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { AbsencesService } from './absences.service';
import { CreateAbsenceDto } from './dto/create-absence.dto';
import { ListAbsencesDto } from './dto/list-absences.dto';

/**
 * ВЛАДЕЛЕЦ И АДМИНИСТРАТОР — и это единственная причина, по которой отсутствия живут отдельным
 * модулем, а не полем в карточке сотрудника.
 *
 * `UsersController` целиком под `@Roles('OWNER')`, потому что рядом с карточкой зарплаты всех. Но
 * отмечать «Антон сегодня не вышел» обязан администратор: он у стойки, он это и видит. Открыть ему
 * карточку целиком нельзя, а прятать деньги в интерфейсе, оставляя их в API, — не защита, а её
 * видимость. Значит: узкий маршрут под узкое право, как `PATCH /orders/:id/comment` для мастера.
 *
 * Мастер сюда не ходит вовсе — даже к себе. Отметка о прогуле это утверждение о человеке, и делать
 * его должен тот, кто отвечает за смену.
 */
@Controller('absences')
@Roles('OWNER', 'ADMIN')
export class AbsencesController {
  constructor(private readonly absences: AbsencesService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload, @Query() q: ListAbsencesDto) {
    return this.absences.list(user.orgId, q);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateAbsenceDto) {
    return this.absences.create(user.orgId, user.sub, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.absences.remove(user.orgId, id);
  }
}
