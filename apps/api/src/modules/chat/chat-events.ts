import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { Change } from './chat.contract';
@Injectable()
export class ChatEvents {
  readonly committed = new Subject<Change>();
}
