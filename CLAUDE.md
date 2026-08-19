# Cobweb Frontend — notas para sessões futuras do Claude Code

Chat estilo Discord (guilds → canais → mensagens) em Angular 20. Este arquivo documenta
**como** o código foi construído e **por quê**, para uma sessão nova não precisar
redescobrir decisões já tomadas. Para o que falta fazer, veja o README/roadmap do projeto,
não este arquivo.

## Stack e decisões deliberadas

- **Angular 20 standalone, sem NgModules.** Todo componente é `standalone: true`,
  injeção via `inject()` em vez de construtor, carregamento lazy via `loadComponent()`
  nas rotas (`app.routes.ts`).
- **Zoneless.** `provideZonelessChangeDetection()` em `app.config.ts` — não há Zone.js.
  Isso significa que a UI só re-renderiza quando um **signal** muda (ou em eventos de
  DOM/HTTP que o Angular já instrumenta). Se você adicionar código que muta estado fora de
  signals (ex.: mutar um array em vez de `.set()`/`.update()`), a view não vai atualizar
  sozinha — sempre passe por signals.
- **Sem NgRx nem lib de state management.** Decisão deliberada de manter simples: o estado
  vive em signals dentro de `@Injectable({ providedIn: 'root' })` services (stores) ou
  dentro dos componentes. Não introduza NgRx/Akita/etc. — não é necessário na escala atual
  do projeto.
- **Tailwind CSS v4** via `@tailwindcss/postcss` (ver `.postcssrc.json` e
  `src/styles.css`, que só tem `@import "tailwindcss";`). Não há `tailwind.config.js`
  (Tailwind v4 não exige um para o caso de uso atual — tudo é utility classes inline no
  HTML). Sem CSS customizado além disso; estilização é 100% Tailwind inline nos templates.
- **RxJS só para HTTP/WS**, não para state management de UI. Services HTTP retornam
  `Observable` (chamador decide quando subscrever); o resultado é sempre gravado em um
  signal via `tap()`. Ver `GuildService`, `ChannelService`, `MessageService`.

## Estrutura de pastas

```
src/app/
  core/           # infra transversal, sem UI: auth, http, websocket
    auth/         # AuthService, authInterceptor, authGuard
    websocket/    # WsService (wrapper do protocolo WS do gateway)
    api/          # (reservado para helpers HTTP genéricos, hoje vazio)
  features/       # domínio de negócio, cada subpasta é um recurso
    auth/login/, auth/register/   # telas de login/registro
    guilds/       # GuildService + guild-detail, guild-empty
    channels/     # ChannelService (stateless HTTP; sem UI própria hoje)
    messages/     # MessageService + message-channel, message-empty
    social/       # pasta vazia — scaffold nunca usado, não referenciado em
                   # app.routes.ts. Seguro ignorar/remover se for limpar o repo.
  shared/         # ui/composer/directives/pipes reutilizáveis entre features
                   # (composer/ui existem mas pouco usados ainda — a maior parte
                   # da UI de mensagens está embutida em message-channel)
  shell/          # layout de casca da aplicação autenticada
    communication-layout/  # shell principal: sidebar de guilds + <router-outlet>
    social-layout/         # pasta vazia, mesmo caso de features/social — não wireado
```

Regra prática: **core** não importa de **features**; **features** não importa de outras
**features** salvo os services (`GuildService`, `ChannelService`, `MessageService`) que são
intencionalmente cross-feature; **shell** compõe features via router.

`features/social` e `shell/social-layout` são diretórios vazios, não referenciados em
`app.routes.ts` nem em nenhum import — resquício de scaffold inicial, não é dívida técnica
funcional, apenas ruído de diretório.

## Como rodar

**Dev (`ng serve`, com proxy para o backend local):**
```
npm start   # = ng serve, usa proxy.conf.json (angular.json já aponta pra ele)
```
`proxy.conf.json` redireciona `/api` → `http://localhost:8080` (API) e `/ws` → `http://localhost:8081`
(gateway WS) com `changeOrigin`. Pressupõe o backend rodando fora do Docker (`go run ./cmd/api`
e `./cmd/gateway`, ou o `docker compose up` do backend expondo essas portas no host).

**Via `docker compose up` (stack completo, backend + frontend):**
O backend (`cobweb`, repo Go) é quem define o `docker-compose.yml` e sobe 4 serviços:
`postgres`, `api` (porta 8080), `gateway` (porta 8081 WS), `web` (porta 4200, este
frontend). O `docker-compose.yml` do backend referencia este repo como **build context
irmão**: espera encontrar `../cobweb-frontend/cobweb` relativo à raiz do backend. Ou seja,
os dois repositórios (`cobweb` e `cobweb-frontend`) precisam estar clonados **lado a lado**
no mesmo diretório pai para o `docker compose build web` funcionar.

- `Dockerfile.web`: multi-stage — `node:22-alpine` faz `npm ci` + `ng build --configuration
  production`, depois copia `dist/cobweb/browser` para um `nginx:alpine` servindo estático.
- `nginx.conf`: proxy reverso dentro do container — `/api/` → `http://api:8080/` (nomes de
  serviço do compose, não localhost), `/ws` → `http://gateway:8081/ws` com upgrade de
  conexão para WebSocket, e fallback `try_files ... /index.html` para o router do Angular
  (SPA).
- `src/environments/environment.ts` (dev) e `environment.prod.ts` (build de produção)
  são **idênticos** hoje (`apiUrl: '/api'`, `wsPath: '/ws'`) — ambos assumem que algo na
  frente (proxy do `ng serve` ou nginx do container) resolve esses paths relativos. Isso é
  intencional: o frontend nunca fala com host/porta absolutos do backend.

Depois de alterar código e quiser validar contra o `docker-compose up` real (não o dev
server): `docker compose build web && docker compose up -d web` a partir da raiz do repo
backend. Isso é uma imagem nova a cada vez (não há bind mount/hot reload no container
`web` — é build estático).

**Testes:**
```
npx ng test --watch=false --browsers=ChromeHeadless
npx ng build --configuration development   # smoke build sem otimizações
```
Cobertura de testes unitários hoje é mínima (só o smoke test padrão do `AppComponent`).
Não há testes e2e no repo commitados — a validação end-to-end de cada marco foi feita
manualmente com Playwright + Chrome real ad hoc (não persistido no repositório).

## Padrão de state management

Todo estado compartilhado vive em `@Injectable({ providedIn: 'root' })` services, usando
`signal()` internamente e expondo via `.asReadonly()` ou `computed()`. Dois estilos coexistem
de propósito:

- **Store com estado (`GuildService`)**: mantém uma lista de guilds em signal, e os métodos
  HTTP (`createGuild`, `renameGuild`, `deleteGuild`, `joinGuild`, `leaveGuild`) atualizam
  esse signal via `tap()` no próprio `pipe()` do Observable, além de fazer a chamada HTTP.
  Um único `GuildService` singleton é a fonte de verdade da lista de guilds do sidebar.
- **HTTP stateless (`ChannelService`, `MessageService`)**: só encapsulam chamadas HTTP,
  sem cache/signal próprio. O componente que os usa (`GuildDetailComponent`,
  `MessageChannelComponent`) é quem guarda o resultado em signals locais. Motivo: canais e
  mensagens são sempre carregados no contexto de uma guild/canal específico via rota — não
  há necessidade de um cache global cross-componente, e manter esse estado local simplifica
  reset ao trocar de canal.
- **`AuthService`**: `tokenSignal`/`userSignal` privados, expostos como `isAuthenticated`
  (computed) e `currentUser` (readonly). Nota de arquitetura importante: o `constructor()`
  adia `fetchCurrentUser()` via `queueMicrotask()` quando já existe token no
  `localStorage` no boot — chamar direto causaria `NG0200` (dependência circular), porque o
  interceptor HTTP reentraria em `inject(AuthService)` enquanto o próprio construtor ainda
  está na pilha. Não "simplifique" isso removendo o `queueMicrotask` sem entender essa
  race.
- **`WsService`**: `connectionState` signal (`idle|connecting|open|reconnecting|closed`) +
  um `Subject<WsEnvelope>` RxJS (`events$`) para os frames recebidos, com `.on<T>(type)`
  filtrando por tipo de evento. Reconexão automática com backoff (`[1000, 2000, 4000,
  8000]` ms) e replay dos `channel.join` já feitos ao reabrir a conexão (ver
  `joinedChannels` Set).

Mensagens **não são otimistas**: `submitSend()` em `MessageChannelComponent` só adiciona a
mensagem à lista após a resposta HTTP `POST /channels/{id}/messages` confirmar — não há
mensagem "pendente" mostrada antes disso. Isso é deliberado para manter o fluxo simples
(sem precisar reconciliar id temporário vs. id real, nem lidar com falha de envio de forma
otimista).

## Rotas e deep-linking

`app.routes.ts` usa `guilds/:id` e `guilds/:id/channels/:channelId` como rotas reais (não
apenas estado em componente) — abrir a URL direto num guild/canal específico funciona sem
precisar navegar pela UI primeiro. `GuildDetailComponent` lê `route.paramMap` para saber
qual guild carregar; `MessageChannelComponent` combina `route.paramMap` (channelId) com
`route.parent.paramMap` (guildId, herdado da rota pai) via `combineLatest`. Guarda de auth
(`authGuard`) protege todo o subtree autenticado (`''` com children), redirecionando para
`/login` se não houver token.

## Layout responsivo (mobile + desktop)

O layout original era 3 colunas fixas lado a lado (sidebar de guilds `w-72` + sidebar de
canais `w-64` + área de mensagens) sem nenhum breakpoint — quebrava completamente em
viewports estreitos (a área de mensagens ficava espremida a poucos pixels de largura em
375px). Isso foi corrigido no marco F6 com o padrão "drawer/overlay abaixo de `md:`":

- Ambas as sidebars (`communication-layout` para guilds, `guild-detail` para canais) usam
  `fixed inset-y-0 left-0 z-30 ... md:static md:translate-x-0` + `[class.-translate-x-full]`
  ligado a um signal (`sidebarOpen`, `channelSidebarOpen`) — fora de `md:` (`<768px`) elas
  são um drawer que desliza para fora de tela por padrão; a partir de `md:` viram estáticas
  como antes (o `md:translate-x-0` sempre vence via cascata de media query, então o estado
  do signal só importa abaixo do breakpoint).
- Cada drawer tem um backdrop (`fixed inset-0 z-20 bg-black/60 md:hidden`) que fecha ao
  clicar fora.
- Botões de hambúrguer (`☰`, `md:hidden`) abrem cada drawer: um na topbar mobile-only de
  `communication-layout` (abre guilds) e outro no header de `guild-detail` (abre canais).
- Ambos os drawers fecham automaticamente ao navegar (clique em guild/canal), para que o
  conteúdo fique visível imediatamente após a escolha — ver os handlers `(click)` nos
  `routerLink` e os `.set(false)` em `createGuild()`/`joinGuild()`/`load()`.
- Validado via Playwright em 375×667 (mobile) e 1280×800 (desktop): sem overflow
  horizontal, fluxo completo (login → guild → canal → mensagem) utilizável nos dois.

Se adicionar novas telas com sidebar, siga o mesmo padrão em vez de inventar um novo.

## Protocolo WebSocket (gateway, porta 8081 / `/ws`)

Confirmado em `internal/ws/protocol.go` e `internal/ws/handler.go` do backend. Todo frame é
um envelope JSON `{ "type": string, "payload": {...} }` — sem framing binário, sem
heartbeat de aplicação.

**Cliente → servidor:**
- `channel.join` — `{ channel_id }`. Necessário para começar a receber eventos daquele
  canal; `WsService.joinChannel()` também guarda em `joinedChannels` para re-enviar em
  reconexão.
- `channel.leave` — `{ channel_id }`.
- `typing` — `{ channel_id }`. Enviado com throttle de 3s no cliente
  (`TYPING_THROTTLE_MS`); servidor faz broadcast para os demais membros do canal.
- `channel.read` — `{ channel_id, message_id }`. Marca "lido até aqui"; **não é
  persistido no backend** (é só broadcast em tempo real — ver lacunas abaixo).

**Servidor → cliente:**
- `message.new` — payload é a `Message` completa (mesmo shape do REST).
- `typing` — `{ channel_id, user_id }`. Cliente expira localmente após
  `TYPING_EXPIRY_MS` (4s) se não repetir.
- `presence` — `{ channel_id, user_id, status: "online"|"offline" }`. **Sem snapshot
  inicial**: ao dar `channel.join`, você só recebe eventos daquele ponto em diante, não a
  lista de quem já está online no canal (ver lacunas abaixo).
- `channel.read` — `{ channel_id, user_id, message_id }`. Broadcast de leitura de outros
  usuários (usado para "Visto por ...").

Autenticação do WS é via query string (`?token=...`), não header — visto em
`WsService.connect()`. Reconexão é automática com backoff exponencial limitado
(`RECONNECT_DELAYS_MS`), disparado em `onclose` não-intencional.

## Lacunas conhecidas do backend (contornadas ou documentadas como dívida técnica no frontend)

Levantadas durante F4/F5, reconfirmadas lendo `cmd/api/main.go` e `internal/ws/` no F6:

1. **Sem endpoint de leitura de reações.** Só existe `POST /messages/{id}/reactions` e
   `DELETE /messages/{id}/reactions/{emoji}` — não há `GET`. O frontend mantém o estado de
   reações **só localmente** (`reactionsSignal` em `MessageChannelComponent`, construído a
   partir das respostas de add/remove), então reações de mensagens antigas carregadas via
   `GET /channels/{id}/messages` aparecem vazias até alguém reagir na sessão atual — não há
   como saber reações pré-existentes ao recarregar a página.
2. **Sem lookup de usuário além de `/me`.** Não existe `GET /users/{id}` nem endpoint de
   busca. Por isso `authorLabel()` em `MessageChannelComponent` só consegue mostrar "Você"
   para o usuário atual e `Usuário {id.slice(0,8)}` (prefixo do UUID) para qualquer outro
   autor — não há nome de usuário real disponível para terceiros na UI de mensagens.
3. **Presença sem snapshot inicial.** Como documentado no protocolo WS acima: `channel.join`
   não retorna quem já está no canal, só eventos futuros. Isso significa que ao entrar num
   canal que já tem gente online, o contador "N online" começa em 0 e só sobe conforme
   outros clientes gerarem novos eventos de presença (ex. reconexão deles) — não há forma
   de corrigir isso puramente no frontend sem o backend expor um snapshot.
4. **`channel.read` não é persistido.** É só um broadcast efêmero em tempo real — se você
   recarrega a página, perde o estado de "quem leu o quê" (o `lastReadSignal` é
   reconstruído do zero e só volta a preencher com eventos novos). Não há endpoint REST
   para buscar o estado de leitura ao carregar um canal.

Nenhuma dessas é um bug do frontend — são limitações da API que o frontend simplesmente não
tenta esconder ou fingir que não existem.

## Outras decisões de UX/arquitetura vale registrar

- **Erros de formulário são mensagens genéricas em português**, não exposição direta de
  erro HTTP (ex. `'Não foi possível criar a guild.'`). Mantém consistência de idioma da UI
  (tudo em pt-BR) mesmo quando o backend não retorna mensagem amigável.
  Exceção: registro distingue `409` (usuário/email já existe) de erro genérico.
  Não é internacionalização de verdade (`i18n` do Angular não está configurado) — é só
  texto pt-BR hardcoded nos templates/componentes.
- **Paginação de mensagens** é por cursor (`before` = id da mensagem mais antiga
  carregada, `limit` fixo em `PAGE_SIZE = 30`), carregando mais ao rolar para o topo
  (`onScroll()` dispara `loadMore()` quando `scrollTop < 100`), preservando a posição de
  scroll via `requestAnimationFrame` comparando `scrollHeight` antes/depois.
  `hasMore` vira `false` quando a página retornada tem menos que `PAGE_SIZE` itens.
- **Confirmações destrutivas usam `confirm()` nativo do browser** (excluir guild, canal,
  mensagem) — não há modal customizado. Aceitável na escala atual do projeto; se crescer,
  vale trocar por um componente de dialog reutilizável em `shared/ui/`.
- **`GuildDetailComponent` e `MessageChannelComponent` usam `host: { class: 'flex flex-1
  min-h-0 flex-col' }`** em vez de um wrapper `<div>` no template — evita um nível extra de
  DOM só para participar do layout flex do pai. Siga o mesmo padrão em componentes futuros
  que são renderizados diretamente dentro de um `<router-outlet>` num container flex.
