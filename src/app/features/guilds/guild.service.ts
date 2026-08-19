import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { switchMap, tap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface Guild {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
  updated_at: string;
}

@Injectable({ providedIn: 'root' })
export class GuildService {
  private readonly http = inject(HttpClient);

  private readonly guildsSignal = signal<Guild[]>([]);
  readonly guilds = this.guildsSignal.asReadonly();

  refreshGuilds() {
    return this.http
      .get<Guild[]>(`${environment.apiUrl}/guilds`)
      .pipe(tap((guilds) => this.guildsSignal.set(guilds ?? [])));
  }

  getGuild(id: string) {
    return this.http.get<Guild>(`${environment.apiUrl}/guilds/${id}`);
  }

  createGuild(name: string) {
    return this.http
      .post<Guild>(`${environment.apiUrl}/guilds`, { name })
      .pipe(tap((guild) => this.guildsSignal.update((gs) => [...gs, guild])));
  }

  renameGuild(id: string, name: string) {
    return this.http
      .patch<void>(`${environment.apiUrl}/guilds/${id}`, { name })
      .pipe(tap(() => this.guildsSignal.update((gs) => gs.map((g) => (g.id === id ? { ...g, name } : g)))));
  }

  deleteGuild(id: string) {
    return this.http
      .delete<void>(`${environment.apiUrl}/guilds/${id}`)
      .pipe(tap(() => this.guildsSignal.update((gs) => gs.filter((g) => g.id !== id))));
  }

  joinGuild(id: string) {
    return this.http.post<void>(`${environment.apiUrl}/guilds/${id}/members`, {}).pipe(
      switchMap(() => this.getGuild(id)),
      tap((guild) => this.guildsSignal.update((gs) => [...gs, guild])),
    );
  }

  leaveGuild(id: string) {
    return this.http
      .delete<void>(`${environment.apiUrl}/guilds/${id}/members/me`)
      .pipe(tap(() => this.guildsSignal.update((gs) => gs.filter((g) => g.id !== id))));
  }
}
