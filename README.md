# Russy V11 - Integrações Automáticas de Redes Sociais

Evolução do Russy V10 (Node.js, Discord.js, GitHub, Railway). Nada foi recriado do zero: o painel de criadores, o Jazz Roulette e o `npm start` continuam. O membro conecta a conta uma vez e o bot passa a divulgar as novas publicações sozinho.

## Leia primeiro: o que foi e o que não foi comprovado

Esta entrega foi testada **somente com simulações** (120 testes automáticos, `npm test`). Nenhuma chamada real foi feita à Meta, TikTok, Twitch, YouTube ou Discord, porque não existem credenciais reais nesta entrega. Portanto:

- **Não está comprovado que as integrações funcionam em produção.** Isso só se confirma com credenciais reais, seguindo a seção "Como testar cada plataforma".
- Os testes provam a lógica do código (validação do OAuth, aprovação, detecção de novidades, duplicatas, renovação de token, persistência, falhas temporárias, Jazz Roulette). Eles não provam que a resposta real de cada API tem o formato que o código espera.
- Os endpoints, parâmetros e escopos usados foram conferidos na documentação oficial durante o desenvolvimento. Os pontos que **não** foram confirmados estão listados em "Pontos não confirmados".

## Modo manual e painel da Staff (padrão)

Enquanto os apps da Meta e do TikTok não forem aprovados, o Instagram e o TikTok funcionam em **modo manual** (variável `AUTO_SOCIALS` vazia). Não depende de nenhuma revisão externa.

Fluxo do membro (Instagram e TikTok):

1. Clica no botão da rede no painel de inscrição e informa o link do perfil e os seguidores.
2. Recebe um código (ex.: `RUSS-7FCB75`) e coloca esse código na bio até a análise.
3. A Staff abre o perfil, confere o código na bio e os 200+ seguidores, e aprova.
4. Aprovado, recebe o cargo da rede. A cada post novo, usa `/divulgar plataforma link [texto]`. O bot publica a divulgação no canal da rede.

Regras do `/divulgar`: só criador aprovado e com o cargo da rede; o link precisa ser de post, reel ou vídeo da rede certa; se o link mostrar o @ do autor e for diferente do cadastrado, é recusado; o mesmo post não sai duas vezes; limite de `DAILY_POST_LIMIT` (padrão 5) por rede a cada 24 horas.

TikTok: o bot consulta o oEmbed público oficial (`https://www.tiktok.com/oembed`, sem login nem aprovação) para obter título, autor e miniatura, e para transformar links curtos `vm.tiktok.com`/`vt.tiktok.com` no link completo. Se o oEmbed não responder, o link completo é publicado sem título e miniatura; o link curto é recusado e o membro é orientado a colar o link completo. Instagram: o equivalente da Meta exige revisão, então sai só o embed do bot com o link.

Por que não é automático: detectar posts novos sozinho exige a API oficial aprovada ou scraping. Scraping não é usado.

Painel da Staff (Owners e Mods, cargos `ADMIN_ROLE_ID` e `MOD_ROLE_ID`):

- **Discord**: `/russy-painel` publica uma mensagem fixa no canal de aprovação com os botões Pendentes, Aprovados, Buscar membro e Painel web. Cada cadastro abre com os botões Aprovar, Rejeitar, Solicitar alterações, Revogar, Desvincular e Consultar perfil.
- **Web**: `https://SEU-DOMINIO/painel`. Login com a conta do Discord (escopo `identify`); só entra quem tem cargo de Owner ou Mod no servidor, conferido a cada acesso. Lista por estado e rede, mostra o código na bio, e tem as mesmas ações. Formulários protegidos por token CSRF; sessão em cookie assinado, `HttpOnly`, `Secure`, válido por `PANEL_SESSION_HOURS` horas.

Para ligar o painel web: Discord Developer Portal > seu app > OAuth2 > copie o **Client Secret** para `DISCORD_CLIENT_SECRET` no Railway, e em **Redirects** adicione `https://SEU-DOMINIO/painel/callback`.

Mods e comandos: os comandos `/russy-*` ficam visíveis só para administradores por padrão. Os Mods não precisam deles (usam os botões do painel da Staff). Para liberar os comandos aos Mods: Configurações do servidor > Integrações > RUSS > ajuste os comandos para o cargo de Mod.

Quando a Meta ou o TikTok aprovarem o app, coloque `AUTO_SOCIALS=instagram` (ou `instagram,tiktok`) e faça o deploy: o botão volta a abrir a conexão oficial e o monitoramento automático é ligado para essa rede. O código do modo automático continua no projeto.

## Divulgações: curtir, comentar e texto automático

Toda divulgação (post, vídeo, live, perfil) sai com:

- **Texto automático** com emojis, em português e inglês, escolhido de um conjunto de frases prontas (varia por post e por tipo: post, live, perfil). Não usa inteligência artificial nem serviço externo.
- Botão **💛** (alterna curtida, mostra a contagem), botão **💬 Comentar** (mostra só para quem clicou um comentário pronto em português e inglês para copiar e editar, com o link da publicação; o bot não cria threads e não consegue abrir a caixa de comentário da rede) e o botão para abrir a rede.

## Moderação e logs

**Comandos da Staff (Owners e Mods):** `/russy-mod ban|unban|kick|mute|unmute|mover|desconectar|silenciar|liberar`. `mover` aceita call ou palco (Stage). Os mesmos recursos estão na página **Moderação** do painel web, que também lista quem está em cada call agora, com botões de mover, desconectar, silenciar voz, mutar 10 min e expulsar. Regras de segurança: só Staff age; ninguém age em si mesmo, no dono do servidor, no bot ou em quem tem cargo igual ou maior; o cargo do Russy precisa estar acima dos membros. O motivo vai para o registro de auditoria do Discord com o nome de quem executou, e o histórico fica no painel.

**Permissões do cargo do Russy:** Banir, Expulsar, Moderar membros (castigo), Mover membros, Silenciar membros, Ver registro de auditoria.

**Logs no estilo Carl-bot**, em canais separados: `LOG_MESSAGES_ID` (mensagens apagadas, editadas e limpezas), `LOG_MEMBERS_ID` (entradas e saídas), `LOG_VOICE_ID` (entrar, sair, mover de call ou palco, mute de voz, transmissão), `LOG_MOD_ID` (ban, kick, mute, cargos, apelidos e as ações do `/russy-mod`). Canal não definido usa `LOG_CHANNEL_ID`.

**Intents privilegiadas:** entradas e saídas de membros e o texto das mensagens exigem ativar, em Developer Portal > Bot > Privileged Gateway Intents, **Server Members Intent** e **Message Content Intent**, e depois definir `LOG_PRIVILEGED=true` no Railway. Sem isso o bot continua funcionando, mas sem esses dois logs (mensagens apagadas aparecem sem o texto). Não ligue `LOG_PRIVILEGED` antes de ativar as duas opções no Portal: o Discord recusa o login do bot.

**Jazz Roulette:** quem entra na call aleatória é movido na hora, sem espera, para uma call sorteada entre todas as elegíveis (vazias ou não). Ficam de fora: AFK, calls cheias, calls sem acesso para o membro ou para o bot, `EXCLUDED_CHANNEL_IDS`, `EXCLUDED_CATEGORY_IDS` e qualquer call ou categoria cujo nome contenha uma das palavras de `EXCLUDED_NAME_WORDS` (padrão: owner, owners, staff, suporte, support, crianca, criancas, kids, kid, infantil; sem diferenciar maiúsculas e acentos). Se a call escolhida falhar, o bot tenta outra, até 3 vezes. Ao ligar, o bot também move quem já estava na call aleatória.

## Painel web (`/painel`)

Painel da Staff com login do Discord (Owner ou Mod). Páginas: **Visão geral** (métricas, gráfico de divulgações dos últimos 14 dias, situação dos cadastros, plataformas, mais ativos, fila de pendentes e canais extras), **Aprovações** (filtros por estado e rede, com todas as ações), **Canais** (canais dos Owners, extras e criadores aprovados) **Moderação** (ações e quem está em call) e **Atividade** (decisões e divulgações recentes). Visão geral e Atividade se recarregam sozinhas a cada 60 segundos; Aprovações e Canais não, para não perder um motivo em digitação.

## Até 5 canais de YouTube por membro

Depois que o primeiro canal for aprovado, o membro clica de novo no botão do YouTube e cadastra outro canal (link, seguidores e descrição). Cada canal extra vai para o canal de análise com botões Aprovar/Rejeitar e só é monitorado depois da aprovação da Staff (Owners ou Mods), pelos botões no Discord ou pela seção "Canais extras de YouTube pendentes" do painel web (`/painel`). O limite é 5 canais por membro, contando o primeiro. Instagram e TikTok pedem só o nome de usuário e os seguidores.

## Seguidores escritos de qualquer jeito

No formulário o membro pode escrever os seguidores como `1250`, `1.250`, `1,2 mil`, `10k`, `3 mi`, `2M`, `1 milhão`, `1,5 bilhão`, `1 billion`, `3 millones`, `1 mil millones`, `1,5 Mio`, `2 Mrd`, `2 млн`, `1.5万`. Número sem sufixo com um único ponto ou vírgula e menos de 3 dígitos depois (`1,5`) é recusado por ser ambíguo; o bot pede de novo. O valor continua sendo apenas declarado; a Staff confere no perfil.

## O que o bot faz (modo automático)

1. O membro (cargo Verificado +18) clica na plataforma no painel de inscrição e informa o perfil.
2. Instagram, TikTok: o bot envia um link de autorização única (OAuth 2.0, aberto pelo Discord e concluído numa página HTTPS). Twitch e YouTube: link do canal, sem autorização nem login (a Staff confere o canal e os seguidores na análise).
3. A inscrição vai para o canal de análise dos Owners com os botões Aprovar, Rejeitar, Solicitar alterações, Revogar aprovação, Desvincular conta e Consultar perfil.
4. Aprovada: cargo da plataforma, perfil publicado e monitoramento ativo. Só publicações **posteriores à aprovação** são anunciadas.
5. Cada publicação nova gera um embed (dourado, preto e azul-marinho) no canal da plataforma, em português e inglês, sem termos técnicos. Não precisa de nenhuma ação por publicação.

Regras aplicadas: mínimo de seguidores configurável em `MIN_FOLLOWERS` (padrão 0, sem mínimo); contagem declarada nunca é aceita como prova (só valor lido da plataforma ou comprovante analisado pelos Owners); uma conta por plataforma por membro e a mesma conta não pode estar com dois membros; cada plataforma é aprovada separadamente; só Owners decidem, com checagem no servidor; cada decisão registra quem, quando, plataforma e membro.

## Arquivos

Novos ou reescritos em relação à V10:

- `src/index.js`, `src/app.js`, `src/config.js`, `src/monitor.js`, `src/panel.js`, `src/platforms.js`, `src/roulette.js`
- `src/storage/index.js`, `src/storage/store.js`, `src/storage/migrations.js`, `src/storage/legacy.js` (substituem o `src/db.js` da V10, que deve ser apagado do repositório)
- `src/integrations/{instagram,tiktok,twitch,youtube,index}.js`
- `src/oauth/{service,accounts}.js`
- `src/web/{server,pages,panel}.js`
- `src/discord/embeds.js`
- `src/lib/{crypto,http,logger,rateLimiter}.js`
- `tests/*.test.js` (substituem `tests/check.js`)
- `package.json`, `railway.json`, `.env.example`, `.gitignore`, `README.md`

Comandos da V10 `russy-anunciar` e `russy-remover` foram removidos: o fluxo manual por publicação saiu do escopo e a remoção agora é o botão Desvincular/Revogar.

## Variáveis do Railway

Todas estão em `.env.example`. As que são novas na V11:

| Variável | Para quê |
|---|---|
| `MOD_ROLE_ID` | Cargo dos Mods de socials (`1582964274697994361`) |
| `AUTO_SOCIALS` | Vazio = Instagram e TikTok manuais. `instagram,tiktok` só depois da aprovação dos apps |
| `DAILY_POST_LIMIT` | Máximo de `/divulgar` por membro, por rede, em 24 h (padrão 5) |
| `DISCORD_CLIENT_SECRET`, `PANEL_SESSION_HOURS` | Painel web da Staff (login com Discord) |
| `PUBLIC_BASE_URL` | URL HTTPS pública do serviço. Se vazia, usa `RAILWAY_PUBLIC_DOMAIN` |
| `TOKEN_ENCRYPTION_KEY` | 64 caracteres hex. **Guarde uma cópia**: sem ela as autorizações salvas ficam ilegíveis |
| `DATABASE_PATH`, `LEGACY_DATABASE_PATH` | `/data/russy-v11.sqlite` e `/data/russy.json` |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_CONFIG_ID`, `META_APP_SECRET` | App Meta (App ID e App Secret de Settings > Basic) e o `config_id` da configuração de login criada em API setup with Unified login |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_SCOPES`, `TIKTOK_USE_PKCE` | App TikTok |
| `TIKTOK_VERIFICATION_FILE`, `TIKTOK_VERIFICATION_CONTENT` | Arquivo de verificação de URL, se o TikTok pedir |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | App Twitch |
| `YOUTUBE_API_KEY` | Obrigatória para `@handle`, inscritos e lives |
| `PRIVACY_CONTACT` | Contato mostrado nas páginas de privacidade e exclusão |
| `EXCLUDED_CHANNEL_IDS`, `EXCLUDED_CATEGORY_IDS` | Salas que o Jazz Roulette nunca usa |
| `*_POLL_INTERVAL_MS`, `MAX_PUBLICATION_AGE_HOURS` | Ajustes de consulta |

Volume: crie um volume do Railway montado em `/data`. Com volume o serviço roda em uma única réplica.

## HTTPS e URLs de retorno

Gere o domínio público do serviço no Railway e use-o em `PUBLIC_BASE_URL`. URLs que serão cadastradas nos painéis das plataformas:

- Instagram, redirecionamento OAuth: `<PUBLIC_BASE_URL>/oauth/callback/instagram`
- TikTok, redirect URI: `<PUBLIC_BASE_URL>/oauth/callback/tiktok`
- Twitch, redirect URI: `<PUBLIC_BASE_URL>/oauth/callback/twitch`
- Política de privacidade: `<PUBLIC_BASE_URL>/privacy`
- Exclusão de dados (página): `<PUBLIC_BASE_URL>/data-deletion`
- Instagram, callback de exclusão: `<PUBLIC_BASE_URL>/data-deletion/instagram`
- Instagram, callback de desautorização: `<PUBLIC_BASE_URL>/deauthorize/instagram`
- Twitch EventSub é registrado pelo próprio bot em `<PUBLIC_BASE_URL>/webhooks/twitch`

## Criar o app da Meta (Instagram)

Use o caso de uso "Manage messaging & content on Instagram" e a aba "API setup with Unified login". A documentação oficial é a fonte dos nomes de menus, que a Meta altera com frequência. O que o código exige do app:

1. Um business portfolio conectado ao app. Uma verificação da empresa não é exigida para testar com contas que têm função no app.
2. Uma configuração de login criada em "Create new configuration", com a URL de redirecionamento cadastrada exatamente como acima. O `config_id` dessa configuração vai em `INSTAGRAM_CONFIG_ID`.
3. App ID e App Secret do app principal (Settings > Basic) em `INSTAGRAM_APP_ID` e `INSTAGRAM_APP_SECRET`. Não são os valores do antigo login direto do Instagram.
4. URLs de política de privacidade, exclusão de dados e desautorização cadastradas.
5. Contas profissionais (Business ou Creator) com função no app durante o desenvolvimento.

Fluxo implementado: login em `facebook.com/dialog/oauth` com `config_id`, troca do código em `graph.facebook.com/oauth/access_token`, conta lida em `me/assigned_instagram_accounts`, perfil e mídia pelo ID dessa conta. O membro precisa compartilhar exatamente uma conta; zero ou mais de uma são recusadas.

Acesso: segundo a documentação consultada, o Standard Access cobre contas que você possui ou administra e dispensa App Review. Contas de outros membros em produção exigem Advanced Access, que depende de App Review e verificação de empresa. Até lá, só contas com função no app funcionam.

## Criar o app do TikTok

Em developers.tiktok.com, crie um app com Login Kit e Display API.

1. Redirect URI exatamente como acima (HTTPS, sem fragmento).
2. Escopos `user.info.basic` e `video.list` (padrão em `TIKTOK_SCOPES`).
3. Client Key e Client Secret nas variáveis.
4. Para produção, o TikTok exige revisão do app e verificação de propriedade da URL; existe modo sandbox para testes. Se pedirem arquivo de assinatura, use `TIKTOK_VERIFICATION_FILE` e `TIKTOK_VERIFICATION_CONTENT`.
5. Seguidores verificados automaticamente exigem o escopo `user.info.stats` (adicione em `TIKTOK_SCOPES` depois de aprovado). Sem ele, os Owners analisam o comprovante.

## Twitch e YouTube

- Twitch: crie o app no console de desenvolvedor, com a redirect URI acima. O bot cria as assinaturas EventSub (início e fim de live) sozinho e mantém a consulta periódica como segurança. O callback precisa ser HTTPS na porta 443.
- YouTube: crie uma chave da YouTube Data API v3 em `YOUTUBE_API_KEY`. Sem chave, só funcionam links `/channel/UC...` e as lives não são distinguidas. Com a chave, a cota diária da API limita a consulta; o bot pausa quando ela acaba.

## Atualizar sem perder dados

1. Faça uma cópia do volume `/data` e do valor de `TOKEN_ENCRYPTION_KEY`.
2. Envie o código da V11 ao GitHub (sem `.env`).
3. Defina as novas variáveis e faça o deploy.
4. Na primeira inicialização o bot copia `russy.json` para `backups/russy-v10-*.json`, importa os cadastros para o SQLite e **não altera nem apaga** o `russy.json`. Antes de cada migração de esquema ele faz uma cópia do banco.
5. Cadastros do Instagram vindos da V10 não têm autorização guardada: ficam aprovados, mas com monitoramento pausado até o membro reconectar. TikTok idem. YouTube e Twitch continuam monitorados.
6. Se o banco antigo estiver ilegível, o bot não inicia e não altera nada.

Mantenha sempre a mesma `TOKEN_ENCRYPTION_KEY`.

## Comandos

Staff (Owners e Mods):

- `/russy-setup`: publica ou atualiza o painel de inscrição.
- `/russy-painel`: publica o painel da Staff no canal de aprovação.
- `/russy-status`: estado do bot, das plataformas e do modo (manual ou automático).
- `/russy-perfil membro plataforma`: abre o painel de um cadastro.

Somente Owners (cargo `ADMIN_ROLE_ID`), sem limite de quantidade, sem mínimo de seguidores:

- `/russy-canal adicionar plataforma link [nome]`: cadastra um canal ou perfil. YouTube e Twitch cadastrados assim são monitorados sozinhos (vídeos novos e lives); Instagram e TikTok ficam na lista e o nome cadastrado é usado no `/russy-postar`.
- `/russy-canal remover plataforma link` e `/russy-canal lista`.
- `/russy-postar plataforma link [texto] [nome] [membro]`: divulga na hora qualquer post, vídeo ou live, de qualquer canal (seu, cadastrado ou não). `membro` marca alguém como autor. O mesmo link não sai duas vezes.

YouTube por `@handle` precisa de `YOUTUBE_API_KEY`; o link `/channel/UC...` funciona sem a chave.

Membros: `/divulgar plataforma link [texto]` (Instagram e TikTok em modo manual).

As decisões são tomadas pelos botões do painel de análise, do painel da Staff ou do painel web.

## Como testar cada plataforma (com credenciais reais)

Teste primeiro com uma conta sua e um servidor de testes.

1. Instagram: conta Business/Creator com função no app. Inscreva-se, conclua a autorização, aprove, publique uma foto, um carrossel e um Reel e confira os anúncios. Confirme também o que o campo de seguidores retornou.
2. TikTok: no sandbox, com a conta de teste do app. Inscreva-se, aprove, publique um vídeo, confirme o anúncio. Revogue o acesso no TikTok e confira que o bot pausa o monitoramento e avisa o membro.
3. YouTube: cadastre um canal por `@handle` e outro por `/channel/UC...`, publique um vídeo e faça uma live.
4. Twitch: cadastre o canal, inicie uma live, encerre, inicie outra e confirme que os dois anúncios saem e que um corte rápido de conexão não gera anúncio repetido.
5. Reinicie o serviço e confirme que nada é anunciado em duplicidade e que os cadastros continuam.

## Depende de aprovação externa

- Meta: App Review e verificação de empresa (Advanced Access) para contas de membros em produção.
- TikTok: revisão do app e verificação de propriedade da URL para produção; escopo `user.info.stats` para seguidores automáticos.
- Twitch e YouTube: esta entrega não verificou se há revisão ou aprovação exigida para o uso implementado. Confira nos termos de cada plataforma. A cota diária da YouTube Data API é limitada.

## Pontos não confirmados

- Modo manual, TikTok: o oEmbed não foi chamado de verdade. A documentação do TikTok mostra os campos `title`, `author_url`, `author_name` e `html` com `cite` do vídeo; o suporte a links curtos (`vm.tiktok.com`) **não** está na documentação e não foi testado. A documentação também avisa que "Embed Videos" será descontinuado em favor do "Embed Player"; se o oEmbed parar, o bot continua publicando links completos, só sem título e miniatura. A miniatura vem de um endereço temporário do TikTok e é baixada no momento da divulgação.
- Modo manual, Instagram: o bot não consegue confirmar que um link `/p/` ou `/reel/` sem @ é do próprio membro. A Staff pode apagar a divulgação e revogar o criador se houver abuso.
- Painel web: o login com Discord (`/oauth2/authorize`, `/api/oauth2/token`, `/api/users/@me`, revogação do token) não foi testado contra o Discord real.

Estes itens foram implementados, mas **não** foram confirmados na documentação nem em chamadas reais. Confirme-os no primeiro teste real:

- Instagram (Unified Login): o formato exato da resposta de `me/assigned_instagram_accounts` (o código usa só o campo `id`), a validade do token (se a Meta não informar `expires_in`, o token é tratado como sem prazo) e se o parâmetro `redirect_uri` é aceito na troca do código não foram testados contra a Meta; os testes usam respostas simuladas. O código pede `id,username` pelo ID da conta e tenta `followers_count` em uma segunda chamada. Se a API não devolver, os seguidores ficam sem verificação automática e o Owner analisa o comprovante. O formato do ID recebido nos callbacks de exclusão e desautorização (`signed_request`) em relação ao ID da conta Instagram não foi confirmado; no Unified Login o ID do callback pode ser o do usuário do Meta, e nesse caso a exclusão automática não encontrará o membro e o Owner precisa desvincular a conta pelo painel; o callback de desautorização em si não teve o formato conferido na documentação.
- Instagram: a lista de campos de mídia usada está na documentação, mas o campo `media_product_type` (que distingue Reels) só é documentado para o login pelo Facebook; por isso Reels aparecem como "Vídeo ou Reel".
- TikTok: o campo `create_time` não foi confirmado como campo solicitável em `/v2/video/list/`. Se vier ausente, o bot não anuncia vídeos na primeira leitura de um membro (apenas registra) e passa a anunciar os seguintes por ID. Os códigos de erro tratados são apenas os documentados (`access_token_invalid`, `scope_not_authorized`, `rate_limit_exceeded`, `internal_error`); respostas 400 e 401 na renovação do token são tratadas como autorização perdida por decisão do código, não por documentação.
- TikTok: PKCE não é documentado para o fluxo web; está desativado por padrão (`TIKTOK_USE_PKCE=false`).
- Twitch: a documentação não define tolerância de tempo para a assinatura do webhook; a janela de 10 minutos é escolha deste código.
- Permissões dos canais de anúncio (membros sem permissão de enviar mensagens, só o bot publica) são configuração do servidor Discord e não são aplicadas pelo código. Os botões usam interações, que não dependem da permissão de envio do membro. O cargo do Russy precisa ficar acima dos cargos de plataforma na hierarquia.

## Testes

`npm test` roda 120 testes com HTTP e Discord simulados: canais dos Owners (cadastro sem limite, monitoramento do YouTube sem membro, `/russy-postar`), modo manual (inscrição com código na bio, aprovação por Mod, `/divulgar` com duplicata, limite diário, autor diferente, oEmbed e link curto do TikTok), painel web (login, CSRF, sessão forjada, acesso negado), vínculo de conta, validação OAuth (state, cookie, expiração, uso único), aprovação e rejeição pelos Owners, cargos, detecção de publicações novas, duplicatas, renovação e revogação de tokens, persistência após reinicialização, migração da V10, permissões e Jazz Roulette, falhas temporárias e limite de requisições. Eles não substituem o teste com credenciais reais.

## Segurança

Tokens cifrados (AES-256-GCM) no banco, nunca em logs nem no GitHub. OAuth com `state`, cookie de vínculo ao navegador, links de início de uso único, PKCE quando configurado, limite de requisições, validação de URLs (somente HTTPS e domínio da plataforma), proteção contra pedidos duplicados e logs com remoção de dados sensíveis.

## YouTube: vídeos, Shorts e posts

- `/russy-postar youtube <link>` aceita vídeo, Short, live e link de post da aba Posts. Vídeos e Shorts mostram título, canal e miniatura (YouTube Data API; sem chave usa o oEmbed público).
- O monitor automático anuncia Shorts com o texto "NEW YOUTUBE SHORT". A detecção lê o feed RSS do canal. Isso não foi testado contra o YouTube real.
- Posts da aba Posts (comunidade) não existem na API oficial do YouTube: o bot não detecta sozinho. Use `/russy-postar` com o link do post.
- Só vídeos publicados depois da aprovação do canal são anunciados. Os anteriores viram base.
- O botão "Comentar" dos vídeos do YouTube mostra o total de comentários (atualizado a cada hora, precisa de `YOUTUBE_API_KEY`). Instagram, TikTok e Twitch não têm essa contagem sem as APIs aprovadas.
- `/russy-status` mostra, para YouTube e Twitch: última checagem, canais vigiados, anúncios enviados e erros.
