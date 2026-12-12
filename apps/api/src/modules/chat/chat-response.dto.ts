import { ApiProperty } from '@nestjs/swagger';
export class ThreadId {
  @ApiProperty({ format: 'uuid' }) id!: string;
}
export class ThreadSummary extends ThreadId {
  @ApiProperty({ format: 'uuid' }) peerId!: string;
  @ApiProperty() peerName!: string;
  @ApiProperty() favorite!: boolean;
  @ApiProperty() unread!: number;
  @ApiProperty({ type: String, nullable: true }) preview!: string | null;
  @ApiProperty() hasImage!: boolean;
  @ApiProperty() lastSequence!: number;
  @ApiProperty() activity!: Date;
}
export class ThreadPage {
  @ApiProperty({ type: [ThreadSummary] }) items!: ThreadSummary[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class ChatMessage extends ThreadId {
  @ApiProperty({ format: 'uuid' }) conversationId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) clientMessageId!: string | null;
  @ApiProperty({ format: 'uuid' }) senderId!: string;
  @ApiProperty() sequence!: number;
  @ApiProperty({ type: String, nullable: true }) body!: string | null;
  @ApiProperty() hasImage!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) deliveredAt!: Date | null;
  @ApiProperty() isRead!: boolean;
  @ApiProperty({ type: Date, nullable: true }) readAt!: Date | null;
}
export class SendResult {
  @ApiProperty({ type: ChatMessage }) message!: ChatMessage;
  @ApiProperty() replay!: boolean;
}
export class MessagePage {
  @ApiProperty({ type: [ChatMessage] }) items!: ChatMessage[];
  @ApiProperty() hasMore!: boolean;
}
export class ReceiptResult {
  @ApiProperty() through!: number;
  @ApiProperty() changed!: number;
}
export class ImageDownload {
  @ApiProperty() url!: string;
  @ApiProperty() expiresInSec!: number;
}
