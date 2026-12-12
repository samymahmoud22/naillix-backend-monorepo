import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { VerifiedDoctorGuard } from '../../common/guards/verified-doctor.guard';
import { ActiveSubscriptionGuard } from '../../common/guards/active-subscription.guard';
import { ChatController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatEvents } from './chat-events';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import { ChatAttachments } from './chat-attachments.service';
import { ChatTransport, ChatWriteLimit } from './chat-transport';
@Module({
  imports: [AuthModule],
  controllers: [ChatController],
  providers: [
    ChatTransport,
    ChatWriteLimit,
    ChatGateway,
    ChatEvents,
    ConversationService,
    MessageService,
    ChatAttachments,
    JwtAuthGuard,
    RolesGuard,
    VerifiedDoctorGuard,
    ActiveSubscriptionGuard,
  ],
  exports: [ChatTransport],
})
export class ChatModule {}
