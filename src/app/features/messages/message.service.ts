import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';

export interface Message {
  id: number;
  channel_id: string;
  author_id: string;
  content: string;
  created_at: string;
  edited_at: string | null;
}

@Injectable({ providedIn: 'root' })
export class MessageService {
  private readonly http = inject(HttpClient);

  listMessages(channelId: string, before?: number, limit?: number) {
    let params = new HttpParams();
    if (before !== undefined) params = params.set('before', before);
    if (limit !== undefined) params = params.set('limit', limit);

    return this.http.get<Message[]>(`${environment.apiUrl}/channels/${channelId}/messages`, { params });
  }

  sendMessage(channelId: string, content: string) {
    return this.http.post<Message>(`${environment.apiUrl}/channels/${channelId}/messages`, { content });
  }

  editMessage(id: number, content: string) {
    return this.http.patch<Message>(`${environment.apiUrl}/messages/${id}`, { content });
  }

  deleteMessage(id: number) {
    return this.http.delete<void>(`${environment.apiUrl}/messages/${id}`);
  }

  addReaction(messageId: number, emoji: string) {
    return this.http.post<void>(`${environment.apiUrl}/messages/${messageId}/reactions`, { emoji });
  }

  removeReaction(messageId: number, emoji: string) {
    return this.http.delete<void>(`${environment.apiUrl}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`);
  }
}
