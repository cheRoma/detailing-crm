import { Module } from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';

@Module({
  imports: [BranchesModule],
  controllers: [PostsController],
  providers: [PostsService],
})
export class PostsModule {}
