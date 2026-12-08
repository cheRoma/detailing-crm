import { Controller, Delete, Param, Post } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { GatePassService } from './gate-pass.service';

@Controller('bookings')
@Roles('OWNER', 'ADMIN')
export class GatePassController {
  constructor(private readonly passes: GatePassService) {}

  @Post(':id/gate-pass')
  issue(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.passes.issue(user.orgId, id, { userId: user.sub });
  }

  @Delete(':id/gate-pass')
  revoke(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.passes.revoke(user.orgId, id, { userId: user.sub });
  }
}
