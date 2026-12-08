import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { BranchesService } from './branches.service';
import { CreateBranchDto, UpdateBranchDto } from './dto/branch.dto';

@Controller('branches')
@Roles('OWNER', 'ADMIN')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.branches.list(user.orgId);
  }

  @Post()
  @Roles('OWNER')
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateBranchDto) {
    return this.branches.create(user.orgId, dto);
  }

  @Patch(':id')
  @Roles('OWNER')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateBranchDto) {
    return this.branches.update(user.orgId, id, dto);
  }
}
