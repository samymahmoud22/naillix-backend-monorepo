import {
  ThreadId,
  ThreadPage,
  ThreadSummary,
  MessagePage,
  SendResult,
  ReceiptResult,
  ImageDownload,
} from './chat-response.dto';
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ChatWriteLimit } from './chat-transport';
import { ChatAttachments, MAX_IMAGE_BYTES } from './chat-attachments.service';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import {
  cursorInput,
  favoriteInput,
  historyInput,
  listInput,
  openInput,
  parse,
  textInput,
  uploadInput,
} from './chat.contract';
const identifier = { type: 'string', format: 'uuid' };
@ApiTags('Conversations')
@ApiBearerAuth('jwt-access')
@Roles('patient', 'doctor')
@Controller({ path: 'conversations', version: '1' })
export class ChatController {
  constructor(
    private conversations: ConversationService,
    private messages: MessageService,
    private images: ChatAttachments,
  ) {}
  @Post()
  @ApiOperation({ summary: 'Open the private thread for an eligible consultation' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['consultationId'],
      properties: { consultationId: identifier },
    },
  })
  @ApiResponse({ status: 201, type: ThreadId })
  open(@CurrentUser() actor: AuthenticatedUser, @Body() input: unknown): Promise<ThreadId> {
    return this.conversations.open(actor, parse(openInput, input).consultationId);
  }
  @Get()
  @ApiOperation({ summary: 'Search eligible threads, newest activity first' })
  @ApiQuery({ name: 'filter', required: false, enum: ['all', 'unread', 'favorites'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'q', required: false })
  @ApiResponse({ status: 200, type: ThreadPage })
  list(@CurrentUser() actor: AuthenticatedUser, @Query() q: unknown): Promise<ThreadPage> {
    return this.conversations.list(actor, parse(listInput, q));
  }
  @Get(':id')
  @ApiResponse({ status: 200, type: ThreadSummary })
  detail(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ThreadSummary> {
    return this.conversations.detail(a, id);
  }
  @Patch(':id/favorite')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['favorite'],
      properties: { favorite: { type: 'boolean' } },
    },
  })
  @ApiResponse({ status: 200, type: ThreadId })
  favorite(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ): Promise<ThreadId> {
    return this.conversations.favorite(a, id, parse(favoriteInput, b).favorite);
  }
  @Get(':id/messages')
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'before', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({ status: 200, type: MessagePage })
  history(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: unknown,
  ): Promise<MessagePage> {
    return this.messages.history(a, id, parse(historyInput, q));
  }
  @Post(':id/messages')
  @UseGuards(ChatWriteLimit)
  @ApiConsumes('application/json', 'multipart/form-data')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { files: 1, fileSize: MAX_IMAGE_BYTES, fields: 2, parts: 4, fieldSize: 16000 },
    }),
  )
  @ApiBody({
    schema: {
      type: 'object',
      required: ['clientMessageId'],
      properties: {
        clientMessageId: identifier,
        body: { type: 'string', maxLength: 4000 },
        image: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 201, type: SendResult })
  send(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<SendResult> {
    return this.messages.send(a, id, parse(file ? uploadInput : textInput, b), file);
  }
  @Post(':id/read')
  @UseGuards(ChatWriteLimit)
  @ApiBody({
    schema: { type: 'object', required: ['messageId'], properties: { messageId: identifier } },
  })
  @ApiResponse({ status: 201, type: ReceiptResult })
  read(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ): Promise<ReceiptResult> {
    return this.messages.receipt(a, id, parse(cursorInput, b).messageId, true);
  }
  @Get(':id/messages/:messageId/attachment')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Issue a short-lived private image download' })
  @ApiResponse({ status: 200, type: ImageDownload })
  download(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) m: string,
  ): Promise<ImageDownload> {
    return this.images.download(a, id, m);
  }
}
