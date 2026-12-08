import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BookingsModule } from '../bookings/bookings.module';
import { botProvider } from './bot.provider';
import { DialogService } from './dialog.service';
import { TelegramBotGateway } from './telegram-bot.gateway';
import { TelegramController } from './telegram.controller';
import { TelegramRemindersService } from './reminders.service';
import { TelegramService } from './telegram.service';
import { TelegramInitDataGuard } from './telegram-initdata.guard';
import { StudioNotifications } from '../common/studio-notifications';

// Publish the optional delivery channel once for all domains.
@Global()
@Module({
  imports: [PrismaModule, BookingsModule],
  controllers: [TelegramController],
  providers: [
    botProvider,
    TelegramService,
    { provide: StudioNotifications, useExisting: TelegramService },
    TelegramBotGateway,
    TelegramRemindersService,
    DialogService,
    TelegramInitDataGuard,
  ],
  exports: [StudioNotifications, TelegramService, TelegramRemindersService, DialogService, TelegramInitDataGuard],
})
export class TelegramModule {}
