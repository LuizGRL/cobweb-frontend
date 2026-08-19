import { Component, DestroyRef, ElementRef, OnInit, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { combineLatest } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { WsService } from '../../../core/websocket/ws.service';
import { ChannelService } from '../../channels/channel.service';
import { Message, MessageService } from '../message.service';

const PAGE_SIZE = 30;
const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉'];
const TYPING_EXPIRY_MS = 4000;
const TYPING_THROTTLE_MS = 3000;

interface TypingPayload {
  channel_id: string;
  user_id: string;
}

interface PresencePayload {
  channel_id: string;
  user_id: string;
  status: 'online' | 'offline';
}

interface ReadPayload {
  channel_id: string;
  user_id: string;
  message_id: number;
}

interface ReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

@Component({
  selector: 'app-message-channel',
  standalone: true,
  imports: [FormsModule, DatePipe],
  host: { class: 'flex flex-1 min-h-0 flex-col' },
  templateUrl: './message-channel.component.html',
})
export class MessageChannelComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly messageService = inject(MessageService);
  private readonly channelService = inject(ChannelService);
  private readonly auth = inject(AuthService);
  private readonly ws = inject(WsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly scrollContainer = viewChild<ElementRef<HTMLDivElement>>('scrollContainer');

  readonly quickEmojis = QUICK_EMOJIS;

  readonly channelName = signal('...');
  readonly messages = signal<Message[]>([]);
  readonly loadingInitial = signal(true);
  readonly loadingMore = signal(false);
  readonly hasMore = signal(true);
  readonly errorMessage = signal<string | null>(null);

  readonly editingId = signal<number | null>(null);
  editValue = '';

  readonly emojiPickerFor = signal<number | null>(null);
  private readonly reactionsSignal = signal<Map<number, Map<string, Set<string>>>>(new Map());

  readonly connectionState = this.ws.connectionState;
  readonly typingUserIds = signal<string[]>([]);
  readonly onlineUserIds = signal<string[]>([]);
  private readonly lastReadSignal = signal<Map<string, number>>(new Map());
  private readonly typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastTypingSentAt = 0;

  newMessageContent = '';

  private channelId = '';

  ngOnInit(): void {
    combineLatest([this.route.paramMap, this.route.parent!.paramMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([params, parentParams]) => {
        const channelId = params.get('channelId');
        const guildId = parentParams.get('id');
        if (channelId && guildId) {
          this.openChannel(guildId, channelId);
        }
      });

    this.ws
      .on<Message>('message.new')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((message) => this.onMessageNew(message));

    this.ws
      .on<TypingPayload>('typing')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.onTypingEvent(event));

    this.ws
      .on<PresencePayload>('presence')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.onPresenceEvent(event));

    this.ws
      .on<ReadPayload>('channel.read')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.onReadEvent(event));

    this.destroyRef.onDestroy(() => {
      if (this.channelId) this.ws.leaveChannel(this.channelId);
      this.clearTypingTimers();
    });
  }

  private openChannel(guildId: string, channelId: string): void {
    if (this.channelId && this.channelId !== channelId) {
      this.ws.leaveChannel(this.channelId);
    }
    this.resetRealtimeState();
    this.load(guildId, channelId);
    this.ws.joinChannel(channelId);
  }

  private resetRealtimeState(): void {
    this.clearTypingTimers();
    this.typingUserIds.set([]);
    this.onlineUserIds.set([]);
    this.lastReadSignal.set(new Map());
    this.lastTypingSentAt = 0;
  }

  private clearTypingTimers(): void {
    for (const timer of this.typingTimers.values()) clearTimeout(timer);
    this.typingTimers.clear();
  }

  // Self-filtering happens here (display time) rather than when the WS event
  // is ingested: auth.currentUser() resolves asynchronously via GET /me, so
  // an event that arrives before that resolves would otherwise slip past an
  // ingestion-time check and leak our own id into these lists.
  readersOf(messageId: number): string[] {
    const me = this.auth.currentUser()?.id;
    return Array.from(this.lastReadSignal().entries())
      .filter(([userId, mid]) => mid === messageId && userId !== me)
      .map(([userId]) => userId);
  }

  readersLabel(messageId: number): string {
    return this.readersOf(messageId)
      .map((id) => this.authorLabel(id))
      .join(', ');
  }

  otherOnlineCount(): number {
    const me = this.auth.currentUser()?.id;
    return this.onlineUserIds().filter((id) => id !== me).length;
  }

  typingLabel(): string {
    const me = this.auth.currentUser()?.id;
    const names = this.typingUserIds()
      .filter((id) => id !== me)
      .map((id) => this.authorLabel(id));
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} está digitando...`;
    return `${names.join(', ')} estão digitando...`;
  }

  onInputActivity(): void {
    if (!this.channelId || !this.newMessageContent.trim()) return;
    const now = Date.now();
    if (now - this.lastTypingSentAt < TYPING_THROTTLE_MS) return;
    this.lastTypingSentAt = now;
    this.ws.sendTyping(this.channelId);
  }

  private onMessageNew(message: Message): void {
    if (message.channel_id !== this.channelId) return;

    const exists = this.messages().some((m) => m.id === message.id);
    if (!exists) {
      this.messages.update((list) => [...list, message]);
    }

    this.stopTyping(message.author_id);
    this.markRead(message.id);
  }

  private onTypingEvent(event: TypingPayload): void {
    if (event.channel_id !== this.channelId) return;

    const existing = this.typingTimers.get(event.user_id);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => this.stopTyping(event.user_id), TYPING_EXPIRY_MS);
    this.typingTimers.set(event.user_id, timer);

    this.typingUserIds.update((ids) => (ids.includes(event.user_id) ? ids : [...ids, event.user_id]));
  }

  private stopTyping(userId: string): void {
    const timer = this.typingTimers.get(userId);
    if (timer) {
      clearTimeout(timer);
      this.typingTimers.delete(userId);
    }
    this.typingUserIds.update((ids) => ids.filter((id) => id !== userId));
  }

  private onPresenceEvent(event: PresencePayload): void {
    if (event.channel_id !== this.channelId) return;

    this.onlineUserIds.update((ids) => {
      const has = ids.includes(event.user_id);
      if (event.status === 'online' && !has) return [...ids, event.user_id];
      if (event.status === 'offline' && has) return ids.filter((id) => id !== event.user_id);
      return ids;
    });
  }

  private onReadEvent(event: ReadPayload): void {
    if (event.channel_id !== this.channelId) return;

    this.lastReadSignal.update((map) => {
      const next = new Map(map);
      next.set(event.user_id, event.message_id);
      return next;
    });
  }

  private markRead(messageId: number): void {
    if (!this.channelId) return;
    this.ws.sendRead(this.channelId, messageId);
  }

  currentUserId(): string | null {
    return this.auth.currentUser()?.id ?? null;
  }

  authorLabel(authorId: string): string {
    const me = this.auth.currentUser();
    if (me && me.id === authorId) return 'Você';
    return `Usuário ${authorId.slice(0, 8)}`;
  }

  reactionsFor(messageId: number): ReactionSummary[] {
    const map = this.reactionsSignal().get(messageId);
    if (!map) return [];

    const me = this.auth.currentUser()?.id;
    return Array.from(map.entries())
      .map(([emoji, users]) => ({ emoji, count: users.size, reactedByMe: !!me && users.has(me) }))
      .filter((r) => r.count > 0);
  }

  private load(guildId: string, channelId: string): void {
    this.channelId = channelId;
    this.channelName.set('...');
    this.messages.set([]);
    this.reactionsSignal.set(new Map());
    this.hasMore.set(true);
    this.loadingInitial.set(true);
    this.loadingMore.set(false);
    this.errorMessage.set(null);
    this.editingId.set(null);
    this.emojiPickerFor.set(null);

    this.channelService.listChannels(guildId).subscribe({
      next: (channels) => {
        const channel = (channels ?? []).find((c) => c.id === channelId);
        this.channelName.set(channel?.name ?? '');
      },
    });

    this.messageService.listMessages(channelId, undefined, PAGE_SIZE).subscribe({
      next: (page) => {
        const ordered = [...(page ?? [])].reverse();
        this.messages.set(ordered);
        this.hasMore.set((page?.length ?? 0) === PAGE_SIZE);
        this.loadingInitial.set(false);

        const newest = ordered[ordered.length - 1];
        if (newest) this.markRead(newest.id);
      },
      error: () => {
        this.loadingInitial.set(false);
        this.errorMessage.set('Não foi possível carregar as mensagens.');
      },
    });
  }

  onScroll(): void {
    const el = this.scrollContainer()?.nativeElement;
    if (!el) return;
    if (el.scrollTop < 100) {
      this.loadMore();
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 50) {
      const last = this.messages()[this.messages().length - 1];
      if (last) this.markRead(last.id);
    }
  }

  private loadMore(): void {
    if (this.loadingMore() || this.loadingInitial() || !this.hasMore()) return;

    const oldest = this.messages()[0];
    if (!oldest) return;

    this.loadingMore.set(true);

    this.messageService.listMessages(this.channelId, oldest.id, PAGE_SIZE).subscribe({
      next: (page) => {
        const arr = page ?? [];
        if (arr.length === 0) {
          this.hasMore.set(false);
          this.loadingMore.set(false);
          return;
        }

        const ordered = [...arr].reverse();
        const existingIds = new Set(this.messages().map((m) => m.id));
        const newOnes = ordered.filter((m) => !existingIds.has(m.id));

        const el = this.scrollContainer()?.nativeElement;
        const prevHeight = el?.scrollHeight ?? 0;
        const prevScrollTop = el?.scrollTop ?? 0;

        this.messages.update((list) => [...newOnes, ...list]);
        this.hasMore.set(arr.length === PAGE_SIZE);
        this.loadingMore.set(false);

        if (el) {
          requestAnimationFrame(() => {
            const newHeight = el.scrollHeight;
            el.scrollTop = prevScrollTop + (newHeight - prevHeight);
          });
        }
      },
      error: () => this.loadingMore.set(false),
    });
  }

  submitSend(): void {
    const content = this.newMessageContent.trim();
    if (!content) return;

    this.messageService.sendMessage(this.channelId, content).subscribe({
      next: (message) => {
        this.messages.update((list) => [...list, message]);
        this.markRead(message.id);
        this.newMessageContent = '';
      },
      error: () => this.errorMessage.set('Não foi possível enviar a mensagem.'),
    });
  }

  startEdit(message: Message): void {
    this.editingId.set(message.id);
    this.editValue = message.content;
  }

  cancelEdit(): void {
    this.editingId.set(null);
  }

  submitEdit(message: Message): void {
    const content = this.editValue.trim();
    if (!content) return;

    this.messageService.editMessage(message.id, content).subscribe({
      next: (updated) => {
        this.messages.update((list) => list.map((m) => (m.id === updated.id ? updated : m)));
        this.editingId.set(null);
      },
      error: () => this.errorMessage.set('Não foi possível editar a mensagem.'),
    });
  }

  deleteMessage(message: Message): void {
    if (!confirm('Excluir esta mensagem?')) return;

    this.messageService.deleteMessage(message.id).subscribe({
      next: () => {
        this.messages.update((list) => list.filter((m) => m.id !== message.id));
        this.reactionsSignal.update((map) => {
          const next = new Map(map);
          next.delete(message.id);
          return next;
        });
      },
      error: () => this.errorMessage.set('Não foi possível excluir a mensagem.'),
    });
  }

  toggleEmojiPicker(messageId: number): void {
    this.emojiPickerFor.update((id) => (id === messageId ? null : messageId));
  }

  toggleReaction(message: Message, emoji: string): void {
    const me = this.auth.currentUser()?.id;
    if (!me) return;

    const reacted = this.reactionsSignal().get(message.id)?.get(emoji)?.has(me);
    if (reacted) {
      this.removeReaction(message, emoji);
    } else {
      this.addReaction(message, emoji);
    }
  }

  addReaction(message: Message, emoji: string): void {
    const me = this.auth.currentUser()?.id;
    if (!me) return;

    this.messageService.addReaction(message.id, emoji).subscribe({
      next: () => {
        this.reactionsSignal.update((map) => {
          const next = new Map(map);
          const emojis = new Map(next.get(message.id) ?? []);
          const users = new Set(emojis.get(emoji) ?? []);
          users.add(me);
          emojis.set(emoji, users);
          next.set(message.id, emojis);
          return next;
        });
        this.emojiPickerFor.set(null);
      },
      error: () => this.errorMessage.set('Não foi possível reagir à mensagem.'),
    });
  }

  private removeReaction(message: Message, emoji: string): void {
    const me = this.auth.currentUser()?.id;
    if (!me) return;

    this.messageService.removeReaction(message.id, emoji).subscribe({
      next: () => {
        this.reactionsSignal.update((map) => {
          const next = new Map(map);
          const emojis = new Map(next.get(message.id) ?? []);
          const users = new Set(emojis.get(emoji) ?? []);
          users.delete(me);
          if (users.size === 0) {
            emojis.delete(emoji);
          } else {
            emojis.set(emoji, users);
          }
          next.set(message.id, emojis);
          return next;
        });
      },
      error: () => this.errorMessage.set('Não foi possível remover a reação.'),
    });
  }
}
