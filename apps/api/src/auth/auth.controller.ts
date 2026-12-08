import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { Public } from './decorators';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { LoginAttempts, LoginThrottle } from '../throttle/login-throttle';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly attempts: LoginAttempts,
  ) {}

  // Limited by address and by phone — see `throttle/login-throttle.ts` for the numbers and why.
  @Public()
  @LoginThrottle()
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const tokens = await this.auth.login(dto.phone, dto.password);
    this.attempts.succeeded(req, dto.phone);
    return tokens;
  }

  // Deliberately unlimited: it needs a valid refresh token, and it is what keeps existing sessions alive
  // while a phone is locked out of `login`.
  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  // Public for the same reason as refresh: the refresh token IS the credential. Signs out this device only.
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }
}
