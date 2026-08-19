# Cobweb — Frontend Web

Cliente web (Angular) do Cobweb, um chat estilo Discord: guilds → canais → mensagens, com
tempo real via WebSocket. Consome o backend Go do repositório irmão
[`cobweb`](https://github.com/LuizGRL/cobweb) (API REST em `cmd/api` + gateway WS em
`cmd/gateway`).

Para decisões de arquitetura, protocolo WS detalhado e lacunas conhecidas do backend, veja
[`CLAUDE.md`](CLAUDE.md). Este README foca em **como rodar** e **o que é cada arquivo**.

## Stack

- **Angular 20**, standalone components + `signals`, **zoneless** (`provideZonelessChangeDetection()`), sem `NgModules`.
- **Tailwind CSS v4** via PostCSS (sem `tailwind.config.js` — tudo utility classes inline).
- **RxJS** só para HTTP e WebSocket; estado de UI vive em `signal()`/`computed()`.
- Sem NgRx ou qualquer lib de state management — decisão deliberada (ver `CLAUDE.md`).
- `HttpClient` com um `HttpInterceptorFn` funcional para o Bearer token.
- `WebSocket` nativo do browser, sem biblioteca extra.

## Pré-requisitos

- Node.js 22+ e npm
- Para rodar contra um backend de verdade: o repo [`cobweb`](https://github.com/LuizGRL/cobweb)
  clonado **como pasta irmã** deste repositório (ex: `~/dev/cobweb` e `~/dev/cobweb-frontend`
  lado a lado) — o `docker-compose.yml` do backend referencia este repo por caminho relativo
  (`../cobweb-frontend/cobweb`) para buildar o container `web`.
- Docker + Docker Compose, se for usar o stack completo em container.

## Como rodar

### Opção A — dev server (`ng serve`) contra um backend local

```bash
npm install
npm start        # = ng serve, já usa proxy.conf.json (configurado em angular.json)
```

Abre em `http://localhost:4200`. O `proxy.conf.json` redireciona:

- `/api` → `http://localhost:8080` (API REST)
- `/ws` → `http://localhost:8081` (gateway WebSocket, com upgrade de conexão)

Isso pressupõe a API e o gateway do backend rodando localmente nessas portas — via
`go run ./cmd/api` / `go run ./cmd/gateway` no repo backend, ou via `docker compose up api gateway postgres`
a partir de lá (expondo as portas no host).

### Opção B — stack completo via Docker Compose (recomendado para validar o fluxo real)

A partir da raiz do repositório **backend** (`cobweb`), não deste repo:

```bash
docker compose up -d           # sobe postgres + api (8080) + gateway (8081) + web (4200)
```

O serviço `web` do `docker-compose.yml` do backend builda este repositório via
`Dockerfile.web` (contexto = `../cobweb-frontend/cobweb`, então **os dois repos precisam
estar clonados lado a lado**). `Dockerfile.web` é multi-stage: `npm ci` + `ng build
--configuration production`, depois serve o estático via `nginx:alpine`, com `nginx.conf`
fazendo proxy reverso de `/api` → `http://api:8080` e `/ws` → `http://gateway:8081/ws`
dentro da rede do compose (nomes de serviço, não `localhost`).

Depois de alterar código e querer validar contra esse stack (o container `web` não tem hot
reload, é build estático):

```bash
docker compose build web && docker compose up -d web
```

## Como rodar os testes

```bash
npx ng test --watch=false --browsers=ChromeHeadless   # testes unitários (Karma/Jasmine)
npx ng build --configuration development               # build de smoke, sem otimizações
```

Não há suíte e2e (ex. Playwright) commitada no repositório — a validação end-to-end de cada
marco do roadmap foi feita manualmente durante o desenvolvimento, contra o backend real
(local ou via `docker compose up`), e não ficou persistida como testes automatizados. A
cobertura de testes unitários hoje é mínima (só o smoke test padrão de `App` em
`src/app/app.spec.ts`).

## Estrutura do projeto

```
cobweb/
├── src/
│   ├── main.ts                    # bootstrap da aplicação
│   ├── index.html                 # HTML raiz (SPA shell)
│   ├── styles.css                 # único arquivo de estilo global (import do Tailwind)
│   ├── environments/
│   │   ├── environment.ts         # config de dev
│   │   └── environment.prod.ts    # config de build de produção
│   └── app/
│       ├── app.ts / app.html / app.spec.ts   # componente raiz (só um <router-outlet>)
│       ├── app.routes.ts          # árvore de rotas da SPA
│       ├── app.config.ts          # providers globais (router, http, zoneless)
│       ├── core/                  # infraestrutura transversal, sem UI
│       │   ├── auth/              # AuthService, interceptor, guard
│       │   ├── websocket/         # WsService (protocolo WS do gateway)
│       │   └── api/                # reservado, hoje vazio
│       ├── features/              # um domínio de negócio por pasta
│       │   ├── auth/              # telas de login e registro
│       │   ├── guilds/            # GuildService + telas de guild
│       │   ├── channels/          # ChannelService (sem UI própria)
│       │   ├── messages/          # MessageService + tela de canal/mensagens
│       │   └── social/            # scaffold vazio, não usado (ver CLAUDE.md)
│       ├── shared/                # ui/composer/pipes/directives reutilizáveis (vazio hoje)
│       └── shell/
│           ├── communication-layout/  # shell autenticado: sidebar de guilds + outlet
│           └── social-layout/         # scaffold vazio, não usado
├── proxy.conf.json                # proxy do ng serve pro backend local
├── Dockerfile.web / nginx.conf / .dockerignore   # build de produção em container
├── .postcssrc.json                # plugin do Tailwind v4 no PostCSS
├── angular.json / tsconfig*.json / package.json
└── CLAUDE.md                      # decisões de arquitetura, protocolo WS, dívida técnica
```

## Descrição arquivo por arquivo

### Raiz de `src/`

| Arquivo | O que faz |
|---|---|
| `main.ts` | `bootstrapApplication(App, appConfig)` — ponto de entrada da SPA. |
| `index.html` | HTML raiz, contém `<app-root>`. |
| `styles.css` | Só `@import "tailwindcss";` — nenhum CSS customizado além do Tailwind. |
| `environments/environment.ts` | `{ production: false, apiUrl: '/api', wsPath: '/ws' }` — usado em dev. |
| `environments/environment.prod.ts` | Mesmo conteúdo, usado no build de produção (`fileReplacements` em `angular.json`). Ambos usam caminhos **relativos** de propósito: quem resolve `/api` e `/ws` é o proxy do `ng serve` ou o nginx do container, nunca um host absoluto. |

### `src/app/` (raiz)

| Arquivo | O que faz |
|---|---|
| `app.ts` | Componente raiz `App`. Sem lógica — só renderiza `<router-outlet />` (template em `app.html`). |
| `app.html` | `<router-outlet />`. |
| `app.spec.ts` | Smoke test: monta `App` com um `Router` vazio e verifica que instancia sem erro. |
| `app.routes.ts` | Define a árvore de rotas (detalhe abaixo em "Rotas"). |
| `app.config.ts` | `ApplicationConfig` com `provideZonelessChangeDetection()`, `provideRouter(routes)`, `provideHttpClient(withInterceptors([authInterceptor]))`. |

### `src/app/core/auth/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `auth.service.ts` | `AuthService`, `CurrentUser` | Guarda o token de sessão (`signal`, sincronizado com `localStorage`) e o usuário atual (`signal`, populado via `GET /me`). Métodos: `register(username, email, password)`, `login(username, password)` (seta o token e encadeia a busca do usuário atual antes de completar), `logout()` (chama `POST /auth/logout` e limpa a sessão local mesmo se a chamada falhar), `clearSession()`. Expõe `isAuthenticated` (computed) e `currentUser` (readonly signal). O `constructor()` adia a primeira busca do usuário com `queueMicrotask()` para evitar uma dependência circular (`NG0200`) quando já existe token salvo no boot — ver comentário no arquivo e `CLAUDE.md`. |
| `auth.interceptor.ts` | `authInterceptor` | `HttpInterceptorFn`: anexa `Authorization: Bearer <token>` em toda requisição (se houver token) e, em qualquer resposta `401`, limpa a sessão e redireciona para `/login`. |
| `auth.guard.ts` | `authGuard` | `CanActivateFn`: libera a rota se `isAuthenticated()`, senão redireciona para `/login` e bloqueia. |

### `src/app/core/websocket/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `ws.service.ts` | `WsService`, `WsEnvelope<T>`, `WsConnectionState` | Wrapper do `WebSocket` nativo sobre o protocolo do gateway (`{ type, payload }` em JSON). Métodos: `connect()` (abre a conexão com `?token=<sessão>` na URL, monta a URL a partir de `window.location`), `disconnect()`, `joinChannel(channelId)` / `leaveChannel(channelId)` (envia `channel.join`/`channel.leave` e guarda os canais ativos), `sendTyping(channelId)`, `sendRead(channelId, messageId)`, `on<T>(type)` (Observable filtrado por tipo de evento, ex. `ws.on<Message>('message.new')`). Expõe `connectionState` (signal) e `isConnected` (computed). Reconecta sozinho com backoff `[1s, 2s, 4s, 8s]` em quedas não-intencionais, e reenvia (replay) os `channel.join` que já estavam ativos ao reabrir a conexão, sem precisar recarregar histórico. |

### `src/app/features/auth/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `login/login.component.ts` (+ `.html`) | `LoginComponent` | Formulário reativo (usuário + senha, ambos obrigatórios). `submit()` chama `AuthService.login` e navega para `/` em caso de sucesso, ou mostra "Usuário ou senha inválidos." em erro. |
| `register/register.component.ts` (+ `.html`) | `RegisterComponent` | Formulário reativo (usuário, email, senha ≥ 8 caracteres). `submit()` chama `AuthService.register` e navega para `/login`; distingue erro `409` (usuário/email já existe) de erro genérico. |

### `src/app/features/guilds/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `guild.service.ts` | `GuildService`, `Guild` | Store reativo (signal `guilds`, readonly) + chamadas HTTP: `refreshGuilds()`, `getGuild(id)`, `createGuild(name)`, `renameGuild(id, name)`, `deleteGuild(id)`, `joinGuild(id)` (faz `POST /members` e então busca a guild via `GET` pra adicionar na lista, já que o join não retorna o objeto), `leaveGuild(id)`. Toda mutação atualiza o signal local via `tap()`, então a sidebar reflete a mudança sem precisar recarregar. |
| `guild-detail/guild-detail.component.ts` (+ `.html`) | `GuildDetailComponent` | Tela de uma guild: header com nome (renomear/excluir só se `guild.owner_id === currentUser.id`, via `isOwner` computed), sidebar de canais (criar canal só dono; canais de texto são `routerLink` para `channels/:channelId`, canais de voz são inertes), e um `<router-outlet>` filho para a área de mensagens do canal selecionado. `sair da guild` aparece só para não-donos. Usa `route.paramMap` pra recarregar ao trocar de guild. |
| `guild-empty/guild-empty.component.ts` | `GuildEmptyComponent` | Placeholder ("Selecione uma guild ou crie uma nova.") mostrado na rota `''` quando nenhuma guild está selecionada. |

### `src/app/features/channels/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `channel.service.ts` | `ChannelService`, `Channel`, `ChannelKind` | Serviço HTTP puro (sem signal próprio — o estado vive no componente que consome): `listChannels(guildId)`, `createChannel(guildId, name, kind)`, `deleteChannel(guildId, channelId)`. |

### `src/app/features/messages/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `message.service.ts` | `MessageService`, `Message` | Serviço HTTP puro: `listMessages(channelId, before?, limit?)` (paginação por cursor), `sendMessage(channelId, content)`, `editMessage(id, content)`, `deleteMessage(id)`, `addReaction(messageId, emoji)`, `removeReaction(messageId, emoji)`. |
| `message-channel/message-channel.component.ts` (+ `.html`) | `MessageChannelComponent` | A tela de um canal de texto aberto — o componente mais complexo do projeto. Responsabilidades: <br>• **Histórico paginado**: carrega as últimas `PAGE_SIZE=30` mensagens e busca mais ao rolar até o topo (`onScroll` → `loadMore()`), sem duplicar (dedup por `id`) e preservando a posição do scroll. <br>• **Envio/edição/exclusão**: `submitSend()` só insere a mensagem na lista após a resposta do servidor (não-otimista); `startEdit`/`submitEdit`/`cancelEdit`; `deleteMessage()` (com `confirm()`). Editar/excluir só aparecem na própria mensagem. <br>• **Reações**: `toggleReaction`/`addReaction`/`removeReaction`, contagem e destaque de "você reagiu" via `reactionsFor()` — mantidas **só em memória local** (o backend não expõe leitura de reações, ver `CLAUDE.md`). <br>• **Tempo real**: entra (`joinChannel`) e sai (`leaveChannel`) do canal via `WsService` ao trocar de rota/destruir o componente; escuta `message.new` (insere ao vivo, dedup), `typing` (mostra "fulano está digitando...", expira sozinho em 4s), `presence` (contador de online) e `channel.read` (mostra "Visto por..."). `onInputActivity()` envia `typing` com throttle de 3s. |
| `message-empty/message-empty.component.ts` | `MessageEmptyComponent` | Placeholder ("Selecione um canal de texto.") mostrado quando nenhum canal está aberto dentro da guild. |

### `src/app/shell/communication-layout/`

| Arquivo | Exporta | O que faz |
|---|---|---|
| `communication-layout.component.ts` (+ `.html`) | `CommunicationLayoutComponent` | Layout raiz da área autenticada: sidebar com usuário logado + botão de logout, lista de guilds (`GuildService.guilds`), formulários de "criar guild" e "entrar com ID", e um `<router-outlet>` para o conteúdo (guild selecionada ou placeholder). Conecta o `WsService` ao entrar (`ngOnInit`) e desconecta ao sair (`ngOnDestroy`)/logout — a conexão WS vive no nível do shell, não por componente de canal. Abaixo do breakpoint `md:`, a sidebar vira um drawer (`sidebarOpen` signal + botão hambúrguer + backdrop). |

### `src/app/features/social/`, `src/app/shell/social-layout/`, `src/app/shared/`, `src/app/core/api/`

Pastas de scaffold criadas seguindo o padrão de domínio do projeto, mas **vazias e não
referenciadas** em nenhuma rota ou import — o backend ainda não expõe nenhuma API de rede
social (posts/feed/follow), e `shared/`/`core/api` nunca chegaram a ter conteúdo próprio
(a UI reutilizável que existe hoje está embutida nos componentes de feature). Seguro
ignorar ou remover se for fazer limpeza do repositório.

### Rotas (`app.routes.ts`)

```
/login                                        → LoginComponent
/register                                     → RegisterComponent
/                                             → CommunicationLayoutComponent (authGuard)
  ├── ''                                       → GuildEmptyComponent
  └── guilds/:id                               → GuildDetailComponent
        ├── ''                                 → MessageEmptyComponent
        └── channels/:channelId                → MessageChannelComponent
```

Guilds e canais são rotas reais (deep-linkable), não apenas estado em componente — abrir a
URL de um canal específico direto funciona sem navegar pela UI primeiro.

### Infraestrutura de build/deploy

| Arquivo | O que faz |
|---|---|
| `proxy.conf.json` | Config do dev-proxy do `ng serve`: `/api` → `localhost:8080`, `/ws` → `localhost:8081` (com `ws: true` para upgrade de conexão). |
| `Dockerfile.web` | Build multi-stage: `node:22-alpine` roda `npm ci` + `ng build --configuration production`; o resultado (`dist/cobweb/browser`) é copiado para um `nginx:alpine` que serve o estático. |
| `nginx.conf` | Config do nginx dentro do container: proxy reverso `/api/` → `http://api:8080/`, `/ws` → `http://gateway:8081/ws` (com upgrade de conexão), e fallback `try_files … /index.html` para o roteamento client-side do Angular. |
| `.dockerignore` | Exclui `node_modules`, `dist`, `.angular`, `.git` do contexto de build. |
| `.postcssrc.json` | Registra `@tailwindcss/postcss` como plugin do PostCSS. |
| `angular.json` | Config do Angular CLI — note `fileReplacements` (troca `environment.ts` por `environment.prod.ts` no build de produção) e `proxyConfig: "proxy.conf.json"` já wireado no target `serve`. |
