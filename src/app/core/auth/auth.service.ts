import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, of, switchMap, tap } from 'rxjs';
import { environment } from '../../../environments/environment';

const TOKEN_KEY = 'cobweb_token';

interface SessionResponse {
  token: string;
}

export interface CurrentUser {
  id: string;
  username: string;
  email: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  private readonly tokenSignal = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  private readonly userSignal = signal<CurrentUser | null>(null);

  readonly isAuthenticated = computed(() => this.tokenSignal() !== null);
  readonly currentUser = this.userSignal.asReadonly();

  constructor() {
    if (this.tokenSignal()) {
      // Deferred: fetchCurrentUser() -> HttpClient -> authInterceptor all run
      // synchronously on subscribe(). Calling it straight from here would
      // re-enter inject(AuthService) from the interceptor while this very
      // constructor is still on the stack (NG0200 circular dependency) on
      // any load that already has a token in localStorage, e.g. a page
      // refresh while logged in. Queueing a microtask lets the constructor
      // return first, so the interceptor resolves the finished singleton.
      queueMicrotask(() => this.fetchCurrentUser().subscribe());
    }
  }

  get token(): string | null {
    return this.tokenSignal();
  }

  register(username: string, email: string, password: string) {
    return this.http.post<void>(`${environment.apiUrl}/auth/register`, { username, email, password });
  }

  login(username: string, password: string) {
    return this.http.post<SessionResponse>(`${environment.apiUrl}/auth/login`, { username, password }).pipe(
      tap((res) => this.setToken(res.token)),
      switchMap(() => this.fetchCurrentUser()),
    );
  }

  logout() {
    return this.http.post<void>(`${environment.apiUrl}/auth/logout`, {}).pipe(
      catchError(() => of(void 0)),
      tap(() => this.clearSession()),
    );
  }

  clearSession(): void {
    localStorage.removeItem(TOKEN_KEY);
    this.tokenSignal.set(null);
    this.userSignal.set(null);
  }

  private fetchCurrentUser() {
    return this.http.get<CurrentUser>(`${environment.apiUrl}/me`).pipe(
      tap((user) => this.userSignal.set(user)),
      catchError(() => {
        this.userSignal.set(null);
        return of(null);
      }),
    );
  }

  private setToken(token: string): void {
    localStorage.setItem(TOKEN_KEY, token);
    this.tokenSignal.set(token);
  }
}
