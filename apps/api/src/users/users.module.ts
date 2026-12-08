import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { SkillsController } from './skills.controller';
import { SkillsService } from './skills.service';

@Module({
  // Порядок важен: `SkillsController` объявляет `users/:id/skills`, а `UsersController` — `users/:id`.
  // Nest сопоставляет маршруты по порядку регистрации, и более конкретный обязан идти первым.
  controllers: [SkillsController, UsersController],
  providers: [UsersService, SkillsService],
})
export class UsersModule {}
