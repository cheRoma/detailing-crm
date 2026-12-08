import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { AuditService } from './audit.service';
import { QueryLogDto } from './dto/query-log.dto';

@Controller('activity-log')
@Roles('OWNER', 'ADMIN')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload, @Query() q: QueryLogDto) {
    return this.audit.list(user.orgId, q, user.role);
  }
}
