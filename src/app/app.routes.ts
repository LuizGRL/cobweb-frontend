import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/auth/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'register',
    loadComponent: () => import('./features/auth/register/register.component').then((m) => m.RegisterComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./shell/communication-layout/communication-layout.component').then(
        (m) => m.CommunicationLayoutComponent,
      ),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/guilds/guild-empty/guild-empty.component').then((m) => m.GuildEmptyComponent),
      },
      {
        path: 'guilds/:id',
        loadComponent: () =>
          import('./features/guilds/guild-detail/guild-detail.component').then((m) => m.GuildDetailComponent),
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./features/messages/message-empty/message-empty.component').then(
                (m) => m.MessageEmptyComponent,
              ),
          },
          {
            path: 'channels/:channelId',
            loadComponent: () =>
              import('./features/messages/message-channel/message-channel.component').then(
                (m) => m.MessageChannelComponent,
              ),
          },
        ],
      },
    ],
  },
];
