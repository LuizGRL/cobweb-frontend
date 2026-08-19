import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { Channel, ChannelKind, ChannelService } from '../../channels/channel.service';
import { Guild, GuildService } from '../guild.service';

@Component({
  selector: 'app-guild-detail',
  standalone: true,
  imports: [FormsModule, RouterLink, RouterLinkActive, RouterOutlet],
  host: { class: 'flex flex-1 min-h-0 flex-col' },
  templateUrl: './guild-detail.component.html',
})
export class GuildDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly guildService = inject(GuildService);
  private readonly channelService = inject(ChannelService);
  private readonly auth = inject(AuthService);

  readonly guild = signal<Guild | null>(null);
  readonly channels = signal<Channel[]>([]);
  readonly loading = signal(true);
  readonly errorMessage = signal<string | null>(null);

  readonly isOwner = computed(() => {
    const g = this.guild();
    const user = this.auth.currentUser();
    return !!g && !!user && g.owner_id === user.id;
  });

  readonly renaming = signal(false);
  renameValue = '';

  readonly showCreateChannel = signal(false);
  readonly channelSidebarOpen = signal(false);
  newChannelName = '';
  newChannelKind: ChannelKind = 'text';

  ngOnInit(): void {
    this.route.paramMap.subscribe((params) => {
      const id = params.get('id');
      if (id) {
        this.load(id);
      }
    });
  }

  private load(guildId: string): void {
    this.loading.set(true);
    this.errorMessage.set(null);
    this.renaming.set(false);
    this.showCreateChannel.set(false);
    this.channelSidebarOpen.set(false);

    this.guildService.getGuild(guildId).subscribe({
      next: (g) => {
        this.guild.set(g);
        this.renameValue = g.name;
      },
      error: () => this.errorMessage.set('Guild não encontrada.'),
    });

    this.channelService.listChannels(guildId).subscribe({
      next: (channels) => {
        this.channels.set(channels ?? []);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  submitRename(): void {
    const g = this.guild();
    const name = this.renameValue.trim();
    if (!g || !name) return;

    this.guildService.renameGuild(g.id, name).subscribe({
      next: () => {
        this.guild.set({ ...g, name });
        this.renaming.set(false);
      },
      error: () => this.errorMessage.set('Não foi possível renomear a guild.'),
    });
  }

  deleteGuild(): void {
    const g = this.guild();
    if (!g) return;
    if (!confirm(`Excluir a guild "${g.name}"? Essa ação não pode ser desfeita.`)) return;

    this.guildService.deleteGuild(g.id).subscribe(() => this.router.navigateByUrl('/'));
  }

  leaveGuild(): void {
    const g = this.guild();
    if (!g) return;

    this.guildService.leaveGuild(g.id).subscribe(() => this.router.navigateByUrl('/'));
  }

  createChannel(): void {
    const g = this.guild();
    const name = this.newChannelName.trim();
    if (!g || !name) return;

    this.channelService.createChannel(g.id, name, this.newChannelKind).subscribe({
      next: (channel) => {
        this.channels.update((cs) => [...cs, channel]);
        this.newChannelName = '';
        this.showCreateChannel.set(false);
      },
      error: () => this.errorMessage.set('Não foi possível criar o canal.'),
    });
  }

  deleteChannel(channel: Channel): void {
    const g = this.guild();
    if (!g) return;
    if (!confirm(`Excluir o canal #${channel.name}?`)) return;

    this.channelService.deleteChannel(g.id, channel.id).subscribe(() => {
      this.channels.update((cs) => cs.filter((c) => c.id !== channel.id));
    });
  }
}
