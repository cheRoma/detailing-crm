import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { SkillsService } from './skills.service';
import { SetSkillsDto } from './dto/set-skills.dto';

/**
 * Навыки живут внутри карточки сотрудника, поэтому права те же — владельца. Администратор в карточку
 * не ходит: рядом с ней зарплаты. Отсутствия, которые админ отмечать ДОЛЖЕН, вынесены в собственный
 * модуль со своими правами — узкий маршрут под узкое право.
 */
@Controller('users/:id/skills')
@Roles('OWNER')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get()
  get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.skills.get(user.orgId, id);
  }

  @Put()
  set(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SetSkillsDto) {
    return this.skills.set(user.orgId, id, dto.serviceIds);
  }
}
