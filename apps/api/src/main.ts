import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

// Fail fast on missing or weak JWT secrets before anything else starts.
function assertEnv(name: string) {
  const v = process.env[name];
  if (!v || v.length < 32) {
    throw new Error(`${name} must be set and at least 32 characters long`);
  }
}

async function bootstrap() {
  assertEnv('JWT_SECRET');
  assertEnv('JWT_REFRESH_SECRET');
  if (process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must differ (token-confusion risk)');
  }
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  if (process.env.API_BIND_HOST) await app.listen(process.env.PORT ?? 3001, process.env.API_BIND_HOST);
  else await app.listen(process.env.PORT ?? 3001);
}
// Nothing awaits the entrypoint itself; a bare `bootstrap()` left a startup failure as an
// unhandled rejection with no context about which check failed. Same fail-fast crash, clearer log.
bootstrap().catch((err) => {
  console.error('Bootstrap failed:', err);
  process.exit(1);
});
