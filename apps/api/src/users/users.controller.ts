import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ListMastersDto } from './dto/list-masters.dto';

@Controller('users')
@Roles('OWNER')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  // ADMIN can build orders and assign masters, so ADMIN can list them here — the rest of /users
  // stays OWNER-only. Method-level @Roles overrides the class-level gate.
  @Roles('OWNER', 'ADMIN')
  @Get('masters')
  masters(@CurrentUser() user: JwtPayload, @Query() q: ListMastersDto) {
    return this.users.listMasters(user.orgId, q);
  }

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.users.list(user.orgId);
  }

  // ПОСЛЕ `@Get('masters')` — иначе `:id` съел бы слово «masters». Этот проект уже платил за такой
  // порядок маршрутов (`/orders/summary` до `/orders/:id`).
  @Get(':id')
  getOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.users.getOne(user.orgId, id);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateUserDto) {
    return this.users.create(user.orgId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    // Who is asking matters: an owner must not be able to deactivate himself — see UsersService.update.
    return this.users.update(user.orgId, id, dto, user.sub, user.sid);
  }
}
