import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER } from '@nestjs/core';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { PrismaExceptionFilter } from './prisma/prisma-exception.filter';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { AbsencesModule } from './absences/absences.module';
import { ClientsModule } from './clients/clients.module';
import { VehiclesModule } from './vehicles/vehicles.module';
import { PostsModule } from './posts/posts.module';
import { ServicesModule } from './services/services.module';
import { BundlesModule } from './bundles/bundles.module';
import { MaterialsModule } from './materials/materials.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { BookingsModule } from './bookings/bookings.module';
import { OnlineBookingModule } from './bookings/online-booking.module';
import { OrdersModule } from './orders/orders.module';
import { InvoicesModule } from './invoices/invoices.module';
import { ReportsModule } from './reports/reports.module';
import { AuditModule } from './audit/audit.module';
import { PayrollModule } from './payroll/payroll.module';
import { BranchesModule } from './branches/branches.module';
import { StorageModule } from './storage/storage.module';
import { PhotosModule } from './photos/photos.module';
import { ActsModule } from './acts/acts.module';
import { TelegramModule } from './telegram/telegram.module';
import { SmartgateModule } from './smartgate/smartgate.module';
import { installedModules } from './installed-modules';
import { AppThrottleModule } from './throttle/throttle.module';
import { ClientIpMiddleware } from './common/client-ip';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AppThrottleModule,
    ...(installedModules().telegram ? [TelegramModule] : []),
    AuthModule,
    UsersModule,
    AbsencesModule,
    ClientsModule,
    VehiclesModule,
    PostsModule,
    ServicesModule,
    ...(installedModules().bundles ? [BundlesModule] : []),
    ...(installedModules().stock ? [MaterialsModule.register(installedModules().telegram), SuppliersModule] : []),
    BookingsModule,
    ...(installedModules().onlineBooking ? [OnlineBookingModule.register(installedModules().telegram)] : []),
    OrdersModule,
    InvoicesModule,
    ReportsModule,
    AuditModule,
    PayrollModule,
    BranchesModule,
    StorageModule,
    PhotosModule,
    ActsModule,
    ...(installedModules().smartgate ? [SmartgateModule] : []),
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: PrismaExceptionFilter }],
})
export class AppModule implements NestModule {
  // Every route, so `clientIpOf` means the same thing wherever it is read — limits and evidence alike.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(ClientIpMiddleware).forRoutes('*');
  }
}
