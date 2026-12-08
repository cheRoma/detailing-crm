import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { BundlesService } from './bundles.service';
import { CreateBundleDto, UpdateBundleDto } from './dto/bundle.dto';

@Controller('bundles')
@Roles('OWNER', 'ADMIN')
export class BundlesController {
  constructor(private readonly bundles: BundlesService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.bundles.list(user.orgId);
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateBundleDto) {
    return this.bundles.create(user.orgId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateBundleDto) {
    return this.bundles.update(user.orgId, id, dto);
  }
}
