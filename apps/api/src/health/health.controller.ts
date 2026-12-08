import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { installedModules } from '../installed-modules';

@Controller('health')
export class HealthController {
  @Public()
  @Get('modules')
  modules() {
    return installedModules();
  }

  @Public()
  @Get()
  check() {
    return { status: 'ok' };
  }
}
