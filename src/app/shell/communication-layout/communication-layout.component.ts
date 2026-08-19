import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { WsService } from '../../core/websocket/ws.service';
import { GuildService } from '../../features/guilds/guild.service';

@Component({
  selector: 'app-communication-layout',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule],
  templateUrl: './communication-layout.component.html',
})
export class CommunicationLayoutComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly guildService = inject(GuildService);
  private readonly router = inject(Router);
  private readonly ws = inject(WsService);

  readonly currentUser = this.auth.currentUser;
  readonly guilds = this.guildService.guilds;
  readonly loading = signal(true);
  readonly errorMessage = signal<string | null>(null);

  readonly showCreateForm = signal(false);
  readonly showJoinForm = signal(false);
  readonly sidebarOpen = signal(false);
  newGuildName = '';
  joinGuildId = '';

  ngOnInit(): void {
    this.guildService.refreshGuilds().subscribe({
      complete: () => this.loading.set(false),
      error: () => this.loading.set(false),
    });

    this.ws.connect();
  }

  ngOnDestroy(): void {
    this.ws.disconnect();
  }

  createGuild(): void {
    const name = this.newGuildName.trim();
    if (!name) return;

    this.errorMessage.set(null);
    this.guildService.createGuild(name).subscribe({
      next: (guild) => {
        this.newGuildName = '';
        this.showCreateForm.set(false);
        this.sidebarOpen.set(false);
        this.router.navigate(['/guilds', guild.id]);
      },
      error: () => this.errorMessage.set('Não foi possível criar a guild.'),
    });
  }

  joinGuild(): void {
    const id = this.joinGuildId.trim();
    if (!id) return;

    this.errorMessage.set(null);
    this.guildService.joinGuild(id).subscribe({
      next: (guild) => {
        this.joinGuildId = '';
        this.showJoinForm.set(false);
        this.sidebarOpen.set(false);
        this.router.navigate(['/guilds', guild.id]);
      },
      error: () => this.errorMessage.set('Não foi possível entrar na guild. Verifique o ID.'),
    });
  }

  logout(): void {
    this.auth.logout().subscribe(() => {
      this.ws.disconnect();
      this.router.navigateByUrl('/login');
    });
  }
}
