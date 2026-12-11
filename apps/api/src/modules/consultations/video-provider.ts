import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  TwirpError,
  WebhookReceiver,
} from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import type { EnvConfig } from '../../common/config/env.validation';
export type Participant = 'patient' | 'doctor';
export interface RoomEvent {
  id: string;
  event: string;
  name: string;
  sid: string;
  identity?: string;
  at: number;
}
export abstract class VideoProviderPort {
  abstract ensure(name: string, ttl: number): Promise<string>;
  abstract issue(
    name: string,
    identity: Participant,
    ttl: number,
  ): Promise<{ url: string; token: string }>;
  abstract close(name: string): Promise<void>;
  abstract verify(raw: Buffer, auth: string): Promise<RoomEvent>;
}
@Injectable()
export class LiveKitProvider extends VideoProviderPort {
  constructor(private readonly config: ConfigService<EnvConfig, true>) {
    super();
  }
  private settings(): { key: string; secret: string; url: string; api: string } {
    const key = this.config.get('LIVEKIT_API_KEY', { infer: true }),
      secret = this.config.get('LIVEKIT_API_SECRET', { infer: true }),
      url = this.config.get('LIVEKIT_WS_URL', { infer: true }),
      api = this.config.get('LIVEKIT_API_URL', { infer: true });
    if (
      this.config.get('VIDEO_PROVIDER', { infer: true }) !== 'livekit' ||
      !key ||
      !secret ||
      !url ||
      !api
    )
      throw new ServiceUnavailableException('Video provider pending configuration');
    return { key, secret, url, api };
  }
  private client(): RoomServiceClient {
    const { key, secret, api } = this.settings();
    return new RoomServiceClient(api, key, secret, { requestTimeout: 2 });
  }
  async ensure(name: string, ttl: number): Promise<string> {
    const client = this.client();
    try {
      const room = await client.createRoom({
        name,
        maxParticipants: 2,
        emptyTimeout: Math.max(1, ttl),
        departureTimeout: 10,
      });
      if (room.name !== name || !room.sid) throw Error();
      return room.sid;
    } catch {
      throw new ServiceUnavailableException('Video provider unavailable');
    }
  }
  async issue(
    name: string,
    identity: Participant,
    ttl: number,
  ): Promise<{ url: string; token: string }> {
    const { key, secret, url } = this.settings();
    const token = new AccessToken(key, secret, {
      identity,
      ttl,
      attributes: { admission: randomUUID() },
    });
    token.addGrant({
      roomJoin: true,
      room: name,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
      canUpdateOwnMetadata: false,
    });
    return { url, token: await token.toJwt() };
  }
  async close(name: string): Promise<void> {
    const client = this.client();
    try {
      await client.deleteRoom(name);
    } catch (e) {
      if (e instanceof TwirpError && e.code === 'not_found') return;
      throw new ServiceUnavailableException('Video provider unavailable');
    }
  }
  async verify(raw: Buffer, auth: string): Promise<RoomEvent> {
    const { key, secret } = this.settings();
    try {
      const e = await new WebhookReceiver(key, secret).receive(
        raw.toString('utf8'),
        auth,
        false,
        0,
      );
      if (!e.id || !e.room?.sid || !e.room.name || !e.createdAt) throw Error();
      return {
        id: e.id,
        event: e.event,
        name: e.room.name,
        sid: e.room.sid,
        identity: e.participant?.identity,
        at: Number(e.createdAt),
      };
    } catch {
      throw new UnauthorizedException('Invalid provider event');
    }
  }
}
