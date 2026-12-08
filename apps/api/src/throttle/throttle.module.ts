import { Global, Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { MemoryThrottlerStorage } from './memory-throttler.storage';
import { isLoginRoute, LoginAttempts, loginThrottleConfig, loginThrottleMessage, loginThrottlers } from './login-throttle';

/**
 * Rate limits, app-wide: the storefront, the public booking form, the public act page and the login.
 *
 * Nothing is limited by default — there is no APP_GUARD here. A route is limited only where a controller
 * says `@UseGuards(ClientThrottlerGuard)` or `@LoginThrottle()`; `/auth/refresh` and the whole CRM behind
 * a token are untouched.
 *
 * `default` is the storefront's bucket (60 s, overridden per route with `@Throttle`); the two login
 * throttlers sit beside it and stay asleep outside the login handler.
 */
@Global()
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      // A factory, so each app reads env at creation — the e2e specs boot apps with their own windows.
      useFactory: () => ({
        storage: new MemoryThrottlerStorage(),
        throttlers: [{ name: 'default', ttl: 60_000, limit: 5 }, ...loginThrottlers(loginThrottleConfig())],
        errorMessage: (ctx, detail) =>
          isLoginRoute(ctx) ? loginThrottleMessage(detail.timeToBlockExpire) : 'ThrottlerException: Too Many Requests',
      }),
    }),
  ],
  providers: [LoginAttempts],
  exports: [LoginAttempts],
})
export class AppThrottleModule {}
