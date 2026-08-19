import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

export type ChannelKind = 'text' | 'voice';

export interface Channel {
  id: string;
  guild_id: string;
  name: string;
  kind: ChannelKind;
  created_at: string;
}

@Injectable({ providedIn: 'root' })
export class ChannelService {
  private readonly http = inject(HttpClient);

  listChannels(guildId: string) {
    return this.http.get<Channel[]>(`${environment.apiUrl}/guilds/${guildId}/channels`);
  }

  createChannel(guildId: string, name: string, kind: ChannelKind) {
    return this.http.post<Channel>(`${environment.apiUrl}/guilds/${guildId}/channels`, { name, kind });
  }

  deleteChannel(guildId: string, channelId: string) {
    return this.http.delete<void>(`${environment.apiUrl}/guilds/${guildId}/channels/${channelId}`);
  }
}
