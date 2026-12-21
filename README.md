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
2. Recebe a confirmação de que a inscrição está pendente. Se `SERVER_INVITE_URL` estiver definida, o bot pede o link do servidor na bio até a análise.
3. A Staff abre o perfil, confere os seguidores, e aprova.
4. Aprovado, recebe o cargo da rede. A cada post novo, usa `/share platform link [text] [image]`. O bot publica a divulgação no canal da rede.

Regras do `/share`: só criador aprovado e com o cargo da rede; o link precisa ser de post, reel ou vídeo da rede certa; se o link mostrar o @ do autor e for diferente do cadastrado, é recusado; o mesmo post não sai duas vezes; limite de `DAILY_POST_LIMIT` (padrão 5) por rede a cada 24 horas.

Imagem na divulgação: no TikTok o bot pega a capa pelo oEmbed oficial, quando ele responde. O Instagram não oferece capa sem uma integração aprovada pela Meta, então no modo manual o membro anexa um print ou frame do post na opção `imagem` do `/share` (PNG, JPG ou WEBP, até 8 MB). A imagem anexada tem prioridade sobre a capa do TikTok. Sem anexo no Instagram, a divulgação sai sem imagem. Não testado em Discord real.

TikTok: o bot consulta o oEmbed público oficial (`https://www.tiktok.com/oembed`, sem login nem aprovação) para obter título, autor e miniatura, e para transformar links curtos `vm.tiktok.com`/`vt.tiktok.com` no link completo. Se o oEmbed não responder, o link completo é publicado sem título e miniatura; o link curto é recusado e o membro é orientado a colar o link completo. Instagram: o equivalente da Meta exige revisão, então sai só o embed do bot com o link.

Por que não é automático: detectar posts novos sozinho exige a API oficial aprovada ou scraping. Scraping não é usado.

Painel da Staff (cargos Creator, Secretariat e Moderador de redes, em `STAFF_ROLE_IDS`):

- **Discord**: `/russy-panel` publica uma mensagem fixa no canal de aprovação com os botões Pendentes, Aprovados, Buscar membro e Painel web. Cada cadastro abre com os botões Aprovar, Rejeitar, Solicitar alterações, Revogar, Desvincular e Consultar perfil.
- **Web**: `https://SEU-DOMINIO/painel`. Login com a conta do Discord (escopo `identify`); só entra quem tem cargo de Owner ou Mod no servidor, conferido a cada acesso. Lista por estado e rede, e tem as mesmas ações. Formulários protegidos por token CSRF; sessão em cookie assinado, `HttpOnly`, `Secure`, válido por `PANEL_SESSION_HOURS` horas.

Para ligar o painel web: Discord Developer Portal > seu app > OAuth2 > copie o **Client Secret** para `DISCORD_CLIENT_SECRET` no Railway, e em **Redirects** adicione `https://SEU-DOMINIO/painel/callback`.

Mods e comandos: os comandos `/russy-*` ficam visíveis só para administradores por padrão. Os Mods não precisam deles (usam os botões do painel da Staff). Para liberar os comandos aos Mods: Configurações do servidor > Integrações > RUSS > ajuste os comandos para o cargo de Mod.

Quando a Meta ou o TikTok aprovarem o app, coloque `AUTO_SOCIALS=instagram` (ou `instagram,tiktok`) e faça o deploy: o botão volta a abrir a conexão oficial e o monitoramento automático é ligado para essa rede. O código do modo automático continua no projeto.

## Divulgações: curtir, comentar e texto automático

Toda divulgação (post, vídeo, live, perfil) sai com:

- **Texto automático** com emojis, em português e inglês, escolhido de um conjunto de frases prontas (varia por post e por tipo: post, live, perfil). Não usa inteligência artificial nem serviço externo.
- Botão **💛** (alterna curtida, mostra a contagem), botão **💬 Comentar** (mostra só para quem clicou um comentário pronto em português e inglês para copiar e editar, com o link da publicação; o bot não cria threads e não consegue abrir a caixa de comentário da rede) e o botão para abrir a rede.

## Moderação e logs

**Comandos da Staff (Owners e Mods):** `/russy-mod ban|unban|kick|mute|unmute|move|disconnect|voice-mute|voice-unmute`. `move` aceita call ou palco (Stage). Os mesmos recursos estão na página **Moderação** do painel web, que também lista quem está em cada call agora, com botões de mover, desconectar, silenciar voz, mutar 10 min e expulsar. Regras de segurança: só Staff age; ninguém age em si mesmo, no dono do servidor, no bot ou em quem tem cargo igual ou maior; o cargo do Russy precisa estar acima dos membros. O motivo vai para o registro de auditoria do Discord com o nome de quem executou, e o histórico fica no painel.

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
| `STAFF_ROLE_IDS` | Cargos da Staff que aprovam e moderam: Creator `1583916581761851473`, Secretariat `1583916359987892377`, Moderador de redes `1582964274697994361` (separados por vírgula). `ADMIN_ROLE_ID` deixou de ser Staff e só libera os comandos exclusivos de Owner |
| `AUTO_SOCIALS` | Vazio = Instagram e TikTok manuais. `instagram,tiktok` só depois da aprovação dos apps |
| `DAILY_POST_LIMIT` | Máximo de `/share` por membro, por rede, em 24 h (padrão 5) |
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
- `/russy-panel`: publica o painel da Staff no canal de aprovação.
- `/russy-status`: estado do bot, das plataformas e do modo (manual ou automático).
- `/russy-profile member platform`: abre o painel de um cadastro.

Somente Owners (cargo `ADMIN_ROLE_ID`), sem limite de quantidade, sem mínimo de seguidores:

- `/russy-channel add platform link [name]`: cadastra um canal ou perfil. YouTube e Twitch cadastrados assim são monitorados sozinhos (vídeos novos e lives); Instagram e TikTok ficam na lista e o nome cadastrado é usado no `/russy-post`.
- `/russy-channel remove platform link` e `/russy-channel list`.
- `/russy-post platform link [text] [name] [member]`: divulga na hora qualquer post, vídeo ou live, de qualquer canal (seu, cadastrado ou não). `membro` marca alguém como autor. O mesmo link não sai duas vezes.

YouTube por `@handle` precisa de `YOUTUBE_API_KEY`; o link `/channel/UC...` funciona sem a chave.

Membros: `/share platform link [text] [image]` (Instagram e TikTok em modo manual).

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

`npm test` roda 427 testes com HTTP e Discord simulados (nenhuma chamada real a Discord, Meta, TikTok, Twitch, YouTube, Last.fm, Deezer ou Spotify): canais dos Owners (cadastro sem limite, monitoramento do YouTube sem membro, `/russy-post`), modo manual (inscrição pendente, aprovação por Mod, `/share` com duplicata, limite diário, autor diferente, oEmbed e link curto do TikTok), painel web (login, CSRF, sessão forjada, acesso negado), vínculo de conta, validação OAuth (state, cookie, expiração, uso único), aprovação e rejeição pelos Owners, cargos, detecção de publicações novas, duplicatas, renovação e revogação de tokens, persistência após reinicialização, migração da V10, permissões e Jazz Roulette, falhas temporárias e limite de requisições. Também cobrem prisão, mute, expiração, reinício, contador e recomendações musicais, sempre com servidor Discord e APIs simulados. Eles não substituem o teste com credenciais reais.

## Segurança

Tokens cifrados (AES-256-GCM) no banco, nunca em logs nem no GitHub. OAuth com `state`, cookie de vínculo ao navegador, links de início de uso único, PKCE quando configurado, limite de requisições, validação de URLs (somente HTTPS e domínio da plataforma), proteção contra pedidos duplicados e logs com remoção de dados sensíveis.

## YouTube: vídeos, Shorts e posts

- `/russy-post youtube <link>` aceita vídeo, Short, live e link de post da aba Posts. Vídeos e Shorts mostram título, canal e miniatura (YouTube Data API; sem chave usa o oEmbed público).
- O monitor automático anuncia Shorts com o texto "NEW YOUTUBE SHORT". A detecção lê o feed RSS do canal. Isso não foi testado contra o YouTube real.
- Posts da aba Posts (comunidade) não existem na API oficial do YouTube: o bot não detecta sozinho. Use `/russy-post` com o link do post.
- Só vídeos publicados depois da aprovação do canal são anunciados. Os anteriores viram base.
- O botão "Comentar" dos vídeos do YouTube mostra o total de comentários (atualizado a cada hora, precisa de `YOUTUBE_API_KEY`). Instagram, TikTok e Twitch não têm essa contagem sem as APIs aprovadas.
- `/russy-status` mostra, para YouTube e Twitch: última checagem, canais vigiados, anúncios enviados e erros.

- A divulgação mostra o nome do criador e o @ cadastrado. O @ é guardado em minúsculas, então `@Bia.Music` e `@bia.music` são o mesmo perfil.

> **Quem pode punir (`/jail`, `/unjail`, `/mute`, `/unmute`, status e diagnóstico):** os cargos de `PUNISH_ROLE_IDS` (Owners `1578242031212560464`, Creators `1583916581761851473`, Secretariat `1583916359987892377`, Fiscal de verificação `1581529122792800428`, Moderador de redes `1582964274697994361`, `1579852404268998797`, Admin `1578241282789343303`, `1578241171224797184` e Gerente `1578241408601554995`). Owners e Creators são imunes (`PUNISH_IMMUNE_ROLE_IDS`). A hierarquia segue a ordem dos cargos no Discord: o cargo mais alto de quem pune precisa estar acima do mais alto do alvo; iguais não se punem. Se a ordem dos cargos no servidor não refletir a hierarquia que você quer, ajuste a ordem em Configurações do servidor > Cargos.

> **`/jail-setup` (só Owners):** mostra uma prévia e, só depois do botão de confirmação, aplica as permissões nos canais. Cargo Prisão: nega Ver Canal em todos os canais e categorias, exceto no canal da prisão (onde libera ver e ler o histórico, e escrever só se `JAIL_CAN_WRITE=true`). Cargo Muted: nega enviar mensagem, responder em tópico, criar tópico e reagir em todos os canais de texto, fóruns e categorias (menos no canal da prisão). Por padrão o preso não vê nem entra em nenhuma call e nenhum canal além do da prisão, até receber `/unjail`. Para liberar algum canal extra, liste os IDs em `JAIL_ALLOW_CHANNEL_IDS` (vazia por padrão). Em todas as calls e palcos o cargo Prisão perde Ver e Conectar. Se mesmo assim um preso entrar numa call, o bot o desconecta na hora. Prisão e mute são cargos separados: quem é preso recebe só o cargo Prisão, e o `/unjail` não mexe no Muted. Não mexe em nenhum outro cargo. Canais e categorias criados depois são configurados automaticamente pelo bot (evento de canal novo), sem rodar o comando de novo; o `/jail-setup` serve para os canais que já existiam. Se o bot não tiver Gerenciar Cargos ou acesso ao canal novo, a falha só aparece no log. Nas calls e no chat de suporte liberados, o Muted continua sem negar nada, então ele pode falar e escrever ali. O bot precisa de Gerenciar Cargos e de acesso aos canais; os que falharem são listados. Testado só com Discord simulado; as permissões reais do Discord para editar overwrites não foram verificadas.

> **Duração do `/jail` e `/mute`:** aceita abreviações e nomes em português e inglês, sozinhos ou combinados: `m`, `min`, `minutos`, `minutes`; `h`, `hr`, `hora`, `horas`, `hours`; `d`, `dia`, `dias`, `days`; `w`, `wk`, `sem`, `semana`, `semanas`, `week`, `weeks`. Exemplos: `10m`, `2 horas`, `1d12h`, `2 semanas`. Mínimo 1 minuto, máximo 365 dias. Vazio = sem prazo.

## Add-on: prisão, mute, estatísticas e música

Tudo abaixo foi acrescentado ao Russy existente. Nenhum cargo ou canal é criado: o bot usa só os IDs configurados e só age no servidor de `GUILD_ID`. As integrações de redes sociais continuam como estavam.

### O que existia antes
O Russy V11 já tinha moderação (`src/moderation.js`), logs, Jazz Roulette, painel web e armazenamento em SQLite no volume `/data`. Não havia prisão, mute por cargo, contador nem música. A migração do banco é a v6, aplicada sozinha na primeira subida; as tabelas antigas não são tocadas.

### Arquivos novos ou alterados
- Novos: `src/punishments.js`, `src/counter.js`, `src/music.js`, `src/integrations/music.js`, `tests/punishments.test.js`, `tests/counter.test.js`, `tests/music.test.js`.
- Alterados: `src/index.js` (comandos, intents, início e parada), `src/config.js`, `src/app.js` (linhas extras no `/russy-status`), `src/storage/store.js`, `src/storage/migrations.js`, `.env.example`.
- Dependências novas: nenhuma.

### Permissões e intents
- O cargo do bot precisa de **Gerenciar Cargos** e ficar **acima** dos cargos Prisão e Muted e dos cargos que serão removidos. Não conceda Administrador.
- `/jail-status` e `/mute-status` não exigem intent. Para o bot reaplicar prisão e mute quando o membro volta ao servidor, e para o contador mostrar pessoas e bots, ative **Server Members Intent** no Developer Portal e use `LOG_PRIVILEGED=true` (ou `COUNTER_PRESENCES=true`).
- Para online, ausente, ocupado e offline no contador, ative também **Presence Intent** e `COUNTER_PRESENCES=true`. Sem isso, esses números aparecem como "Indisponível / Unavailable". Em servidor grande a lista de presenças pode ser incompleta; nesse caso aparece "≈".
- Os comandos nascem restritos a administradores do Discord (`setDefaultMemberPermissions(0)`) e, na execução, o bot confere de novo se quem usou é Staff (`ADMIN_ROLE_ID` ou `MOD_ROLE_ID`). Em Configurações do servidor > Integrações você pode liberar os comandos para o cargo da Staff.

### Prisão (`/jail`, `/unjail`, `/jail-status`)
- `/jail membro [duracao] [motivo]`: duração como `10m`, `2h`, `7d` ou `1h30m` (de 1 minuto a 365 dias; vazio = sem prazo).
- Antes de mexer, o bot grava no banco os cargos que vai remover. Remove só os cargos que consegue gerenciar e adiciona o cargo Prisão numa única operação.
- Cargos de integração (boost, bots) e cargos acima do bot **não** podem ser removidos. O bot avisa quais ficaram.
- Depois de aplicar, o bot busca o membro de novo e confere, canal a canal, o que ele ainda enxerga. Se sobrar canal visível, a resposta diz **"Isolamento NÃO garantido"** e lista os canais. Isso cobre permissão por cargo, por membro e canais sem sincronização.
- O bot **não altera permissões de canal**. Quem faz o isolamento é a configuração do servidor (ver abaixo). Use `/jail-diagnostic` para revisar.
- `/unjail membro [motivo] [restaurar]`: devolve os cargos salvos que ainda existem e que o bot consegue dar, mantém cargos ganhos durante a prisão e informa os que não puderam voltar (apagado, acima do bot, de integração). Se o cargo de verificação ou de `AGE_ROLE_IDS` não voltar, a resposta traz um alerta para a Staff. O bot nunca atribui +18 ou -18 por suposição.
- Prisão e mute são independentes: `/unmute` não encerra a prisão e `/unjail` não remove o Muted.

### Mute (`/mute`, `/unmute`, `/mute-status`)
- Só adiciona o cargo Muted. Não tira outros cargos.
- Depois de rodar `/jail-setup` (Aplicar), o cargo Muted **não vê nenhum canal de texto nem call**, exceto as calls de suporte de `MUTE_ALLOW_CHANNEL_IDS` (padrão `1582517755033161758`, `1582863275505353176`, `1582863302738972712`, `1582863325652590602`). Quem está mutado e entra em outra call é desconectado. Nas calls de suporte ele pode entrar e falar, a menos que `MUTE_VOICE=true`. As calls de suporte precisam estar visíveis para o cargo Membro; o bot só remove a negação do Muted nelas, não libera nada. Como um cargo com permissão explícita de ver vence a negação do Muted, confira com `/jail-diagnostic`. Não verificado em um Discord real.
- Depois de aplicar, o bot confere se algum canal de texto, anúncio ou fórum ainda permite enviar e lista os canais onde o bloqueio **não** está garantido (por exemplo, outro cargo com permissão explícita).
- Voz: por padrão o bot **não** mexe na voz. Com `MUTE_VOICE=true`, aplica mute de servidor em voz enquanto o mute estiver ativo.

### Expiração e persistência
- Início, fim, motivo, moderador, estado e cargos salvos ficam na tabela `punishments` (SQLite no volume `/data`).
- A cada 30 segundos o bot libera o que venceu, inclusive o que venceu enquanto estava desligado (também ao iniciar). Liberação é reivindicada no banco antes de executar, então não ocorre duas vezes. Se falhar, o registro continua ativo e o bot tenta de novo depois de 10 minutos.
- Se o membro sair e voltar durante a punição, o bot reaplica (precisa do Server Members Intent) e acrescenta os cargos que ele voltou a ter à lista de restauração.
- Se o membro estiver fora do servidor quando o prazo vencer, o registro é encerrado e o bot avisa no log.
- O bot não envia mensagens privadas aos membros.

### Como configurar o canal da prisão e as permissões
1. No cargo **Prisão**: não conceda nenhuma permissão de servidor.
2. Em **cada canal e categoria** (ou no @everyone da categoria), negue **Ver Canal** para o cargo Prisão. No canal da prisão, permita **Ver Canal** para o cargo Prisão e para a Staff.
3. Se o preso puder falar no canal da prisão, permita **Enviar Mensagens** só nesse canal e use `JAIL_CAN_WRITE=true` (a variável só alimenta o diagnóstico; a permissão real é a do canal).
4. No cargo **Muted**: negue **Enviar Mensagens**, **Enviar Mensagens em Tópicos** e **Criar Tópicos** nas categorias e canais. Um "permitir" de outro cargo vence o "negar" do Muted, por isso o bot confere cada canal.
5. Rode `/jail-diagnostic`. Ele aponta cargo ou canal ausente, cargo acima do bot, canais que o cargo Prisão ainda vê e canais onde o Muted ainda envia.
6. A separação +18/-18 não é alterada: se um canal +18 estiver liberado só para o cargo +18, o preso (sem esse cargo) não o vê.

### Painel de estatísticas
- Uma mensagem com embed em `COUNTER_CHANNEL_ID`, em português e inglês, editada no mesmo lugar. O ID da mensagem fica no banco. Depois de reiniciar, o bot a encontra pelo ID; se não achar, adota a última mensagem do próprio bot com a marca `RUSS-COUNTER` no rodapé; só cria uma nova se nada existir (ou se a mensagem foi apagada).
- Atualiza a cada `COUNTER_INTERVAL_MINUTES` e após entrada, saída, mudança de voz e (se ativado) presença, com intervalo mínimo de `COUNTER_MIN_GAP_SECONDS`. Não envia aviso de entrada ou saída, não mostra nomes nem menções.
- O painel não mostra bots nem emojis. "Membros" mostra só pessoas quando a lista completa de membros está disponível (Server Members Intent); sem ela, mostra o total do servidor, que inclui bots. Presenças presenças só com `COUNTER_PRESENCES=true`. O que não for possível calcular aparece como "—", nunca como número parcial.
- Voz: conta pessoas únicas (bots não entram). Canais privados (que o @everyone não vê) ficam de fora por padrão (`COUNTER_INCLUDE_PRIVATE_VOICE=true` muda isso). `COUNTER_EXCLUDE_CHANNEL_IDS` e `COUNTER_EXCLUDE_CATEGORY_IDS` excluem canais e categorias. O painel informa que a contagem cobre só os canais incluídos.
- A hora vem do carimbo de tempo do Discord, mostrada no fuso de quem lê. O rodapé diz "Ao vivo · Live" e acrescenta "≈ estimado" ou "— indisponível" quando for o caso.
- Tempo real: o painel é editado logo após cada entrada, saída ou mudança de call (e de presença, se ativada), no máximo a cada `COUNTER_MIN_GAP_SECONDS` (mínimo e padrão 15 s).
- O bot fixa a mensagem (`COUNTER_PIN`) e, ao iniciar, libera o canal para o cargo `COUNTER_VIEW_ROLE_ID` (cargo Membro `1576437682911977633`) só com ver e ler, sem escrever. Para fixar ele precisa de Fixar Mensagens ou Gerenciar Mensagens; para liberar o canal, de Gerenciar Cargos.
- O bot precisa de **Ver Canal**, **Enviar Mensagens**, **Inserir Links** e **Ler Histórico** no canal. O canal não é renomeado.
- Para ativar: confira `COUNTER_CHANNEL_ID`, ligue os intents desejados, faça o deploy e veja a linha "Contador" em `/russy-status`.

### Recomendações musicais
- A cada `MUSIC_INTERVAL_MINUTES` (padrão 10, mínimo 5) o bot posta até `MUSIC_PER_CHANNEL` (padrão 40, máximo 100) faixas **em cada** canal de `MUSIC_CHANNEL_IDS`, em listas de 10 por mensagem (4 mensagens por canal), cada faixa com links Spotify/Deezer/YouTube. São cerca de 52 mensagens por rodada (13 canais) e mais de 7.000 por dia, a cada 10 minutos: se o servidor achar demais, reduza `MUSIC_PER_CHANNEL`. Se as fontes não tiverem 40 faixas inéditas, o bot posta as que achou e avisa em `/music-recommend`. Máximo de 2 faixas por artista por rodada. O horário de cada canal é calculado pela última postagem salva, então reiniciar não gera posts repetidos.
- **O gênero de cada canal vem do nome do canal** (por exemplo `jazz`, `bossa-nova`, `rock-metal`). Canais com vários gêneros alternam entre eles. Canal cujo nome não revele o gênero é ignorado e aparece em `/music-status`; informe-o em `MUSIC_GENRE_OVERRIDES` (`ID:genero+genero`). Isso é intencional: o bot não adivinha qual link é de qual estilo.
- Fontes: Last.fm (`tag.gettoptracks`, precisa de `LASTFM_API_KEY`), Deezer (API pública, sem chave) e Spotify (busca por gênero com credenciais de aplicativo). Se uma fonte falhar, as outras seguem.
- Não repete a mesma música no canal (histórico no banco). Em gêneros pequenos o histórico pode esgotar as faixas inéditas disponíveis nas playlists consultadas, e as rodadas passam a trazer menos de 40.
- Explícitas: por padrão só entram faixas **confirmadas** como não explícitas; se nenhuma fonte informar, a faixa é descartada. `MUSIC_ALLOW_EXPLICIT=true` libera.
- O link do YouTube é uma **busca** (não consome cota da API). O bot só recomenda; não toca áudio.
- `/music-submit link [channel]`: Creators (`1583916581761851473`), Secretariat (`1583916359987892377`) e o cargo `1579852404268998797` (`MUSIC_SHARE_ROLE_IDS`) colam o link de uma faixa (Spotify, Deezer ou YouTube/YouTube Music, https) e o bot posta no canal de música. Título e artista vêm do Deezer (API) e do oEmbed do Spotify e do YouTube (o Spotify não informa o artista por esse caminho). Sem o campo `canal`, usa o canal onde o comando foi digitado, que precisa ser um canal de música reconhecido. Não verificado contra as APIs reais.
- **Curtidas:** cada mensagem de 10 faixas traz um único botão Curtir / Like para a lista inteira; o contador (`Curtidas: N`) fica no fim da mensagem. Um clique curte, outro tira a curtida (uma por pessoa por faixa). O total é recalculado do banco a cada clique.
- **Painel de notificações (`/music-panel [canal]`, Staff):** publica no canal `MUSIC_PANEL_CHANNEL_ID` (padrão `1584326292222779442`) um menu em que o membro escolhe quais canais de música quer receber, mais os botões "Minhas escolhas" e "Desativar tudo". Só quem tem o cargo Membro (`MUSIC_MEMBER_ROLE_ID`, `1576437682911977633`) pode escolher. O bot guarda o ID do membro e os canais escolhidos e registra cada mudança no canal de logs dos admins (`config.logChannelId`, ou o tipo `music` se existir em `logChannels`). Rodar o comando de novo edita a mesma mensagem.
- **Marcação:** a primeira mensagem de cada rodada de um canal marca os membros que escolheram aquele canal (até 80 por mensagem; se houver mais, o bot manda mensagens extras só com as marcações). Quem não escolheu não é marcado. Para marcar o cargo inteiro em toda rodada, defina `MUSIC_PING_ROLE_ID`: com 11 canais isso são uma marcação por canal a cada 10 minutos para todo o cargo, e o cargo precisa ser mencionável ou o bot ter a permissão Mencionar @everyone, @here e todos os cargos.
- Não verificado em um Discord real: botões de curtir, menu do painel, marcações e o formato das listas.

### Avisos e fixar (`/warn`, `/pin`, `/unpin`)
- Staff (Creator, Secretariat, Moderador de redes). `/warn title text [pin] [mention]` posta um embed no canal `ANNOUNCE_CHANNEL_ID` (padrão `1579853582038077570`); só o cargo escolhido em `marcar` é mencionado. Use `\n` no texto para quebrar linha.
- `/pin` e `/unpin` aceitam o link da mensagem ou o ID (com `canal` ou no mesmo canal). O bot precisa de **Fixar Mensagens** ou **Gerenciar Mensagens** no canal; sem isso ele informa o erro. Não verificado em um Discord real.
- `/music-status` mostra canais reconhecidos, ignorados, fontes e última postagem. `/music-recommend [canal]` força uma rodada.

### Como testar com segurança
Use um membro de teste (alguém da Staff abaixo de você, ou uma conta secundária) e `10m` de duração. Rode `/jail-diagnostic`, depois `/jail`, leia a verificação, confira o que o membro vê, `/jail-status` e `/unjail`. Repita com `/mute`. Para o contador, rode em um servidor ou canal de teste antes do canal real. Para música, use `/music-recommend canal:#um-canal`. Não aplique em membros reais para testar.

### Sapphire, Loritta e outros bots
O código **não** foi testado com esses bots e este add-on não altera nenhum deles. Confira, nas configurações de cada um:
- Verificação ou "Porta do Salão": se algum bot devolve o cargo de verificado ao membro que acabou de ser preso, a prisão perde efeito. O bot avisa no log de moderação ("Cargo recebido durante a prisão"); `JAIL_REMOVE_REGAINED_ROLES=true` remove esses cargos de volta.
- Cargos de nível ou XP: se Loritta ou outro bot reaplica cargos de nível, mesma situação. Exclua o cargo Prisão nas regras de cargo automático ou de nível, quando o bot permitir.
- Bots com hierarquia acima do Russy podem sobrescrever os cargos. O cargo do Russy deve ficar acima dos cargos que ele gerencia.
- Se outro bot também aplica mute, o `/unmute` do Russy remove apenas o cargo Muted configurado; o mute do outro bot continua.

### Limitações e passos manuais
- Nada deste add-on foi testado em um servidor Discord real nem com as APIs reais de Last.fm, Deezer e Spotify. Os testes usam respostas simuladas.
- Deezer: os endpoints `/search/playlist` e `/playlist/{id}/tracks` e o campo `explicit_lyrics` seguem o que o código espera, mas não foram conferidos contra o Deezer real. Spotify: o filtro `genre:` na busca e o campo `explicit` não foram conferidos contra o Spotify real. Se uma fonte não responder como esperado, o bot usa as outras e registra o erro no log.
- A recomendação depende de o nome do canal revelar o gênero (ou do `MUSIC_GENRE_OVERRIDES`).
- O isolamento depende das permissões configuradas no Discord (passos acima). Até isso ser feito e conferido por `/jail-diagnostic`, não considere a prisão pronta.
- Cargos de integração e cargos acima do bot continuam no membro preso.
- Sem o Server Members Intent, prisão e mute não são reaplicados quando o membro volta.

### Loja de cargos (PIX pelo Mercado Pago)

Painel de compra de cargos com pagamento por PIX e entrega automática do cargo. Cargos e preços padrão (em reais; o US$ é só referência e não é cobrado):

| Cargo (ID) | R$ | US$ |
| --- | --- | --- |
| Magnus Opus / Opus Ω — Eternum (`1576761534183383050`) | 1.000,00 | 176,13 |
| O Devaneio Noturno / Nocturne of Oblivion (`1576761513891602563`) | 500,00 | 88,70 |
| Soberano da Dissonância / Dissonant Sovereign (`1576761491305009272`) | 350,00 | 61,65 |
| Sinfonia do Cataclisma / Symphonic Cataclysm (`1576761478848192672`) | 200,00 | 35,23 |
| O Jazigo dos Deuses da Música / Godless Musical Requiem (`1576761466059755631`) | 150,00 | 26,42 |

O painel mostra o nome real do cargo no Discord (o nome acima só é usado se o cargo não for encontrado). Para mudar cargos ou preços, use `SHOP_ITEMS` (JSON, formato no `.env.example`). São cargos permanentes.

**Como ligar**
1. No Mercado Pago, crie uma aplicação em Mercado Pago Developers e copie o **Access Token de produção**.
2. No Railway, preencha `MERCADOPAGO_ACCESS_TOKEN` e `SHOP_PAYER_EMAIL` (um e-mail seu; a API exige um e-mail de pagador). Nunca coloque o token em arquivo nem no GitHub.
3. O cargo do bot precisa ficar **acima** dos cargos vendidos e ter **Gerenciar Cargos**.
4. Faça o deploy, vá ao canal da loja e rode `/shop-panel` (ou `/shop-panel canal:#loja`). Rodar de novo atualiza a mesma mensagem. O comando avisa o que estiver faltando.
5. `/shop-orders [membro]` lista os últimos pedidos com estado e observações.

**Como funciona**
- O membro escolhe o cargo no menu, confirma, e o bot cria um PIX no Mercado Pago (`POST /v1/payments`, método `pix`) com o valor do cargo e uma chave de idempotência. A mensagem (só para ele) mostra o PIX copia e cola, o QR code e o botão "Já paguei".
- O bot consulta o pagamento a cada 20 segundos e quando o membro toca em "Já paguei". Não usa webhook, então não precisa expor URL.
- O cargo só é entregue se o pagamento estiver `approved`, com a mesma referência e ID do pedido, em reais e com o **mesmo valor** do pedido. Qualquer divergência manda o pedido para "revisão" e **nada é entregue**; a Staff é avisada no log de moderação.
- Um pedido em aberto por pessoa. "Cancelar" só fecha o pedido se o Mercado Pago confirmar o cancelamento do PIX; se não confirmar, o pedido continua e, se for pago, o cargo é entregue.
- Se o membro sair do servidor depois de pagar, o pedido fica "pago" e o cargo é entregue quando ele voltar (ou a Staff resolve à mão). Falha ao dar o cargo é repetida a cada 20 segundos e avisada uma vez no log.
- O bot recusa vender cargo que tenha permissão administrativa (Administrador, Gerenciar Servidor/Cargos/Canais, Expulsar, Banir, Castigo, Gerenciar Mensagens/Webhooks, Mencionar everyone), cargo de integração, cargo acima do bot, ou a quem já tem o cargo ou está preso.
- Não envia mensagem privada a ninguém.

**Não verificado (nenhuma chamada real ao Mercado Pago foi feita)**
- Confirmei na documentação do Mercado Pago o endpoint `POST /v1/payments`, o método `pix`, o e-mail do pagador, o cabeçalho `X-Idempotency-Key` e a presença de `qr_code`, `qr_code_base64` e `ticket_url` na resposta. **Não confirmei** o formato exato aceito em `date_of_expiration` (o código envia `AAAA-MM-DDThh:mm:ss.000-03:00`), a consulta `GET /v1/payments/{id}`, o cancelamento por `PUT /v1/payments/{id}` com `status: cancelled` e os valores de `status_detail`. Se o PIX não for gerado, veja o log do Railway; `SHOP_PIX_MINUTES=0` remove o prazo do pedido para isolar esse ponto.
- Faça a primeira compra com o cargo mais barato, por você mesmo, antes de abrir a loja.
- Não detecta estorno ou contestação **depois** da entrega: confira pelo painel do Mercado Pago e retire o cargo à mão.
- Taxas do Mercado Pago, contrato e obrigações fiscais da venda são com você; o bot não trata disso.

### Painel de contagem (membros e call)
O canal de estatísticas descrito acima (`COUNTER_CHANNEL_ID`) já mostra o total de membros, pessoas, bots, quem está em call e as presenças, e se atualiza sozinho. Para criar um canal novo só para isso, crie o canal no Discord, copie o ID para `COUNTER_CHANNEL_ID` e reinicie.


### Botão Comentar · Comment
- Em toda divulgação (TikTok, Instagram, YouTube), **Comentar · Comment** responde, só para quem clicou, com 4 comentários prontos diferentes em português e inglês (sorteados de uma lista de 15) e o link da publicação. O membro copia, edita e cola na rede. Não cria thread e o bot não comenta na rede.


### Painel admin (`/admin`)
- Endereço: `<URL pública>/admin`. Login inicial **admin / 1234** (padrão pedido). **Troque a senha no primeiro acesso**, na seção "Alterar senha do painel": a nova senha fica guardada como hash (scrypt) no banco e desliga a senha padrão. Enquanto a padrão estiver ativa, o painel mostra um aviso vermelho. Quem descobrir o endereço e a senha padrão consegue postar avisos e mexer na música pelo bot, então não deixe a padrão no ar.
- Variáveis: `ADMIN_PANEL_USER` e `ADMIN_PANEL_PASSWORD` mudam o usuário e a senha padrão (valem até a senha ser trocada no painel). `ADMIN_PANEL_ENABLED=false` desliga o painel.
- Proteções: sessão de 8 h em cookie HttpOnly, Secure e SameSite=Strict, token CSRF em todo formulário, no máximo 8 tentativas de login por IP em 15 minutos, `noindex`. Não há HTTPS próprio: dependa do HTTPS do Railway.
- O que faz: resumo (faixas, curtidas, inscritos); configuração da música (ligar/desligar, intervalo, faixas por canal, cargo a marcar) com efeito imediato e salva no banco, sobrepondo `MUSIC_*` do Railway; rodar uma rodada agora; publicar/atualizar o painel de notificações; tabela de canais de música; faixas mais curtidas; postar aviso no canal de avisos (com cargo e fixar); atualizar o contador; ver prisões e mutes ativos (para aplicar ou liberar use os comandos no Discord); trocar a senha.
- Não verificado em um Discord real nem no Railway.

### Painel de notificações: publicação automática e esconder canais

- Quando o bot liga, ele publica ou atualiza sozinho o painel em `MUSIC_PANEL_CHANNEL_ID` (não cria mensagem duplicada; edita a que já existe). `/music-panel` e o `/admin` continuam servindo para republicar.
- O primeiro menu escolhe em quais canais de música o membro é marcado. O segundo menu esconde canais só para aquele membro: o bot cria uma permissão individual de Ver Canal negada no canal, e remove quando o membro volta a mostrar. Só quem tem o cargo Membro usa. Esconder um canal também tira a marcação dele.
- O bot precisa de Gerenciar Cargos e de acesso aos canais de música; falhas são avisadas ao membro. A permissão individual só nega: ela nunca libera um canal que prisão ou mute escondem. Não verificado em um Discord real.

### Canal da prisão: escrever e mencionar

- `JAIL_CAN_WRITE` agora é `true` por padrão: o preso escreve no canal da prisão. Quem já aplicou o `/jail-setup` antes precisa rodar de novo com Aplicar para liberar a escrita nesse canal.
- Nesse canal o preso só pode mencionar os cargos de `JAIL_MENTION_ROLE_IDS` (padrão: Nash `1579852404268998797` e Secretariat `1583916359987892377`). Mensagem dele que mencione uma pessoa, `@everyone`/`@here` ou outro cargo é apagada pelo bot e ele recebe um aviso que some em 8 segundos. O bot precisa de Gerenciar Mensagens nesse canal.
- Esses dois cargos precisam estar com "Permitir que qualquer um @mencione este cargo" ligado no Discord; o bot não altera isso. O Discord não deixa bloquear menção a pessoas por permissão: por isso o bot apaga depois de enviada, e a mensagem pode aparecer por um instante. Não verificado em um Discord real.

### Avisos de tempo da prisão, DM do mute e frase nos logs

- Prisão com prazo: de 5 em 5 minutos restantes o bot avisa no canal da prisão (marcando o preso) e na DM dele, com um gif de `JAIL_COUNTDOWN_GIF_URLS` e o horário de liberação no formato do Discord (`<t:…:R>`), que se atualiza sozinho na tela. Os avisos só começam quando faltam `JAIL_COUNTDOWN_WINDOW_MINUTES` (padrão 60) e nunca para prisões mais curtas que 5 min. Com menos de 1 minuto o bot manda o aviso de liberdade com o gif de `JAIL_FREEDOM_GIF_URLS`. Prisão sem prazo não tem contagem.
- Os gifs são links do Tenor. Só estão configurados os que você enviou; para ter variação, coloque mais links separados por vírgula nessas variáveis (o bot sorteia um a cada aviso). Não inventei links. O gif aparece se o Discord conseguir carregar o link do Tenor.
- Mute: a pessoa recebe DM com o gif de `MUTE_GIF_URLS` e o prazo. Não vai aviso em canal. Se a DM estiver fechada, o envio é ignorado.
- Logs de moderação: a mensagem começa com a frase "Moderador @X prendeu/mutou/liberou da prisão/desmutou @Y por <tempo>. Motivo: …"; o motivo só aparece quando foi informado. Expiração automática aparece como "O sistema …". Não verificado em um Discord real.

### `/warn-dm` e gifs por tipo de moderação

- `/warn-dm member text [type] [member2 … member20]` (só Staff) manda o aviso na DM da pessoa e registra no log ("Moderador … avisou na DM …"). O tipo escolhe o gif: Aviso (`WARN_GIF_URLS`, 4 gifs), Mute (`MUTE_GIF_URLS`, 2 gifs), Prisão (`JAIL_COUNTDOWN_GIF_URLS`) e Liberdade (`JAIL_FREEDOM_GIF_URLS`). O bot sorteia um gif da lista. Se a DM estiver fechada, o comando avisa quem enviou.
- Punições automáticas também mandam DM com gif: prisão (gif de preso e horário de liberação), mute (gif de mutado), liberação da prisão e desmute (gif de liberdade).
- Os links dos gifs vêm das variáveis acima, separados por vírgula; não verifiquei os links do Tenor. O texto de `\n` quebra linha.

### Gifs do Giphy e botão de curtir

- Além dos links do Tenor que você enviou, as listas padrão de gifs (mute, prisão, liberdade, aviso) ganharam links reais do Giphy, copiados de páginas de busca do giphy.com (4 a 5 por lista). Não abri cada gif nem testei como o Discord os mostra; se algum não aparecer, troque pelo link na variável da lista.
- O botão "Curtir / Like" das músicas tem um coração amarelo.
- As mensagens de status e resultado de `/jail`, `/mute`, `/unjail`, `/unmute`, `/jail-status` e `/mute-status` agora saem em cartões limpos, sem emojis, com membro, moderador, duração, motivo e verificação.

### Esconder canais (todos os públicos) e logs mais limpos

- O painel de notificações agora tem até 3 menus "Esconder canais para mim", com todos os canais públicos (visíveis para o cargo Membro, texto, anúncios, voz, palco e fórum), organizados por categoria e incluindo os canais de música. Ficam de fora o canal da prisão, as calls e o chat de suporte, e o próprio canal do painel, para ninguém se trancar fora. Cada menu cobre uma fatia de até 25 canais; mais de 75 canais públicos não cabem (limite de linhas do Discord).
- Esconder exige o cargo Membro e ser Verificado +18 (`1581528118122782790`) ou -18 (`1581528823143338094`), configurável em `MUSIC_PANEL_VERIFIED_ROLE_IDS`. Interpretei como Membro **e** um dos dois. Se for Membro **ou** Verificado, é só me avisar. A escolha vira uma permissão individual de Ver Canal negada; desmarcar remove. Notificações musicais continuam exigindo só o cargo Membro.
- Escolhas do painel e ações de moderação vão para `LOG_CHANNEL_ID` (no `.env.example`, o canal `1582483141505851452`), ou para `LOG_MOD_ID` quando definido.
- Os cartões de log de moderação foram limpos: sem emoji no título, sem campos repetidos (Alvo/Por/Motivo viraram uma frase), sem "Sem motivo informado", cor por tipo (vermelho para prisão e mute, verde para liberação, azul para aviso) e o ID do membro no rodapé. Eventos automáticos aparecem como "Registrado automaticamente pelo bot". Não verificado em um Discord real.

### Canais de log separados

- `LOG_CHANNEL_ID` (canal `1582483141505851452`) recebe somente moderação: prisão, mute, avisos, banimentos, cargos e pedidos. Voz (entrada, saída, mudança de call), mensagens, membros e redes não vão mais para ele.
- Cada tipo só registra se tiver canal próprio: `LOG_VOICE_ID`, `LOG_MESSAGES_ID`, `LOG_MEMBERS_ID`, `LOG_SOCIAL_ID` (aprovações e eventos das redes) e `LOG_MUSIC_ID` (ações do painel). Sem o ID, o tipo fica desligado.
- `LOG_MOD_ID` move a moderação para outro canal, se quiser.
- No `.env.example`, `LOG_CHANNEL_ID` é o canal `1582483141505851452` (logs gerais de moderação) e `LOG_SOCIAL_ID` é o canal `1582483009792122972` (logs das redes). Esse último é o mesmo canal de `APPROVAL_CHANNEL_ID`.

### Recomendação musical começa do zero a cada deploy

- Ao ligar (a cada redeploy), o bot apaga as mensagens **dele mesmo** nos canais de recomendação musical e posta tudo de novo, sem esperar o intervalo. Mensagens de membros não são apagadas. Para desligar: `MUSIC_CLEAN_ON_START=false`.
- O bot precisa de Ler Histórico e Gerenciar Mensagens nesses canais. Mensagens com mais de 14 dias são apagadas uma a uma (mais lento). Não verificado num Discord real.

### Limpeza: cartão aprovado, canal da prisão, /purge e /clean-bot

- Inscrição aprovada em `socials-approve` vira um cartão verde compacto (membro, conta e quem aprovou). Os botões de revogar, desvincular e consultar perfil continuam.
- Canal da prisão: ao liberar um membro (manual ou por tempo) o bot apaga os avisos dele no canal. Quando ninguém mais está preso, apaga todas as mensagens do bot ali. Se o membro sai do servidor, a mesma limpeza roda. O canal fica visível só para quem tem o cargo de prisão, conforme `/jail-setup`.
- `/purge quantidade [membro]` (Staff): apaga de 1 a 1000 mensagens do canal atual, só de um membro se informado. Mensagens fixadas ficam. Com mais de 14 dias, o Discord só permite apagar uma a uma, então demora mais. Fica registrado no log de moderação.
- `/clean-bot [keep_panels]` (Owners): apaga as mensagens do bot em todos os canais de texto (até 1000 por canal), com confirmação. Sem `manter_paineis`, apaga também painéis, cards de aprovação e posts com curtir; eles só voltam quando o bot os publicar de novo. Não roda sozinho.
- Não verificado em um Discord real. O bot precisa de Gerenciar Mensagens e Ler Histórico nos canais.
- O gif (aviso de tempo no canal e na DM, DMs automáticas e `/warn-dm`) vai em uma mensagem própria, só com a imagem, sem nenhum texto ou link. Links do Giphy viram o arquivo direto (`media.giphy.com`) sem consultar nada. Links do Tenor são lidos na própria página do Tenor na primeira vez (e guardados); se essa leitura falhar, o bot manda o link sozinho como último recurso. A leitura da página do Tenor não foi testada contra o site real, só com resposta simulada; a rede deste ambiente não alcança Giphy nem Tenor. Não verificado num Discord real. A verificação de prazos roda a cada 10 s, então o aviso de 1 minuto chega perto de 1 minuto antes da liberação.

### Mute como a prisão, mas com as calls de suporte

- O cargo Muted esconde todos os canais e calls, menos os 4 canais de suporte (`MUTE_ALLOW_CHANNEL_IDS`). Lá o membro lê, escreve e fala.
- Se outro cargo do membro libera um canal (permissão explícita de outro cargo ganha do Muted), o bot trava aquele canal direto no membro com Ver Canal negado, que vale mais que qualquer cargo. O `/unmute` desfaz só o que o mute travou, sem mexer em canais que o membro escondeu pelo painel.
- Colocar o cargo Muted à mão também aplica o mesmo bloqueio e cria o registro do mute (sem prazo; `/unmute` encerra).
- Se o membro estiver em call fora do suporte, o bot o desconecta.
- Cargo com Administrador e o dono do servidor ignoram qualquer permissão de canal. Nesse caso o bot avisa quais canais continuam visíveis. Não verificado num Discord real.
- O travamento dos canais do mute roda 10 canais por vez (antes era um por um), então termina bem mais rápido. O cargo Muted já esconde o que não tem exceção na hora; o travamento só cobre canais onde outro cargo libera. O tempo ainda depende do limite de requisições do Discord.

### Mute instantâneo, igual à prisão

- `/mute` (ou o cargo Muted posto à mão) agora age como a prisão: numa única chamada o bot guarda os cargos do membro, tira todos e deixa só o Muted. Sem os outros cargos, nenhuma exceção de canal vale mais, então tudo some na hora, sem travar canal por canal. `/unmute` devolve os cargos salvos.
- Se o membro estiver preso e mutado ao mesmo tempo, os cargos ficam guardados até acabarem os dois, em qualquer ordem.
- Cargos de integração (boost, bots) e cargos acima do bot não saem; o bot avisa quais ficaram e quais canais eles ainda liberam.
- Rode `/jail-setup` e confirme uma vez: o cargo Muted agora recebe permissão explícita de ver, ler, escrever e falar nos 4 canais de suporte (`MUTE_ALLOW_CHANNEL_IDS`), porque sem os outros cargos o membro só enxerga o que o Muted libera. Sem isso, o mutado deixa de ver o suporte.
- O travamento por canal que eu tinha feito antes foi removido. Não verificado num Discord real.

### Gif dentro do cartão, sem link

- Cada aviso é um cartão (embed) só: o texto na descrição e o gif como imagem do próprio cartão. Nenhum link aparece. Na contagem do canal, a menção `<@usuário>` fica fora do cartão para continuar notificando. Vale para aviso de tempo no canal e na DM, DMs de prisão e mute e `/warn-dm`.
- Giphy: o link da página vira `https://media.giphy.com/media/<id>/giphy.gif`. Tenor: o bot lê a página em tempo real e pega o `.gif` (cache, 4 s de limite).
- Se o gif não puder ser resolvido, o aviso sai só com o texto, sem link. Não verificado num Discord real nem contra Giphy e Tenor reais.
- Mute: server mute no microfone agora vem ligado por padrão (`MUTE_VOICE=true`); use `MUTE_VOICE=false` para desligar. O bot libera sozinho o cargo Muted nos canais de suporte ao mutar, sem precisar do `/jail-setup`.

## AutoMod (só coisa pesada, nunca bane nem expulsa)

O bot apaga a mensagem e pune sozinho quando encontra:

| Regra | O que pega | Começa em |
|---|---|---|
| discurso de ódio | ofensas racistas, homofóbicas e afins, apologia ao nazismo, mais as palavras de `AUTOMOD_BLOCKED_WORDS` | etapa 1 |
| ameaça | "vou te matar", ameaça de ataque a escola, "sei onde você mora" (ignora "matar a aula", "matar de rir") | etapa 2 |
| incentivo ao suicídio | "vai se matar", "kys" | etapa 2 |
| dado pessoal | CPF válido e número de cartão válido (o log não mostra o conteúdo) | etapa 2 |
| golpe ou phishing | IP loggers, domínios parecidos com Discord, Nitro e Steam, "free nitro" com link, `AUTOMOD_BLOCKED_DOMAINS` | etapa 4 |
| link adulto | sites adultos fora de canal marcado como +18 | etapa 1 |
| conteúdo extremo | sites de gore, em qualquer canal | etapa 2 |
| flood | 100 mensagens iguais em 10 min (apaga todas). Rajada de mensagens diferentes fica desligada; ligue com `AUTOMOD_FLOOD_MESSAGES` | etapa 1 |
| menção em massa | 8 ou mais pessoas, ou @everyone/@here sem permissão | etapa 1 |

- Avisos primeiro: as 5 primeiras infrações (últimos 30 dias) só apagam a mensagem e mandam um aviso na DM com a contagem (`AUTOMOD_WARNINGS`, 0 desliga os avisos). A 6ª em diante entra na escada, inclusive golpe e phishing.
- Escada por pessoa, contando as infrações dos últimos 30 dias: `mute 10m`, `mute 1h`, `jail 6h`, `jail 24h` (depois repete 24h). Configurável em `AUTOMOD_LADDER`; só aceita `mute` e `jail`, qualquer outra coisa (inclusive ban e kick) impede o bot de ligar.
- O mute e a prisão são os mesmos dos comandos, então cargos são salvos e restaurados, a DM com gif sai e tudo cai no log de moderação. Cada infração fica no histórico como `automod`.
- Isentos: Staff, Owners e Creators (`PUNISH_IMMUNE_ROLE_IDS`), dono do servidor, bots e canais de `AUTOMOD_EXEMPT_CHANNEL_IDS`. Mensagens editadas são checadas de novo.
- Ler o texto exige `LOG_PRIVILEGED=true` e a Message Content Intent ligada no portal do Discord. Sem isso só flood e menção em massa funcionam (o bot avisa no log ao iniciar).
- As listas de palavras e domínios são um ponto de partida enxuto, feitas de memória e testadas só com mensagens falsas. Precisam de ajuste com o uso real; pode haver falso positivo e falso negativo. A Staff desfaz qualquer punição com `/unmute` e `/unjail`.

- Painel de notificações: o visual agora é um cartão curto com dois blocos (avisos de música e esconder canais). A lista de canais para esconder inclui todo canal de texto, anúncio, voz, palco e fórum que o cargo Membro, os cargos Verificado +18/-18 ou o @everyone enxergam, então canais liberados só para +18 ou -18 e as calls também entram. Continuam de fora a prisão, os canais de suporte e o canal do painel. Rode `/music-panel` de novo para atualizar a mensagem. Não verificado num Discord real.

## Agenda de eventos

- Canal: `EVENTS_CHANNEL_ID` (padrão `1583819660565028964`). A Staff cria, edita e cancela; os membros marcam presença pelos botões.
- `/event-create title when [description] [voice_channel] [image]`: `quando` é `DD/MM/AAAA HH:MM` no horário de Brasília (também aceita `25/12 21h30`, ano omitido = próxima ocorrência). Publica um cartão com os botões Vou, Talvez, Não vou, Lembrete na DM e Quem vai. O número do evento aparece no rodapé.
- `/event-edit id ...`: muda título, data, descrição, call ou imagem; o cartão e a agenda se atualizam. Mudar a data libera um novo lembrete.
- `/event-cancel id`: marca o cartão como cancelado, tira os botões e avisa na DM quem ia ou pediu lembrete.
- `/event-calendar`: publica ou atualiza a mensagem fixa da agenda, que lista os próximos 10 eventos (com link para cada cartão e quantos vão) e tem os botões "Meus eventos" e "Lembrar de todos". Ela é editada no lugar e o bot tenta fixá-la. Também se atualiza sozinha quando alguém marca presença ou o evento muda.
- O bot manda a DM de lembrete `EVENTS_REMIND_MINUTES` (30) minutos antes, uma vez, para quem pediu lembrete ou marcou Vou (quem marcou Não vou não recebe). Cada evento dura `EVENTS_DURATION_MINUTES` (120): depois disso o cartão vira "Encerrado" e sai da agenda.
- Não verificado num Discord real: botões, fixar mensagem, DMs e comandos novos. Depois do deploy os comandos aparecem sozinhos. O bot precisa de permissão para enviar, editar e fixar mensagens nesse canal.
- Resposta do `/music-panel` agora mostra quantos canais entraram na lista de esconder, por tipo (texto, voz, palco, fórum), para conferir se as calls estão ali.

- O AutoMod já nasce ligado no deploy (`AUTOMOD_ENABLED` vale `true` se a variável não existir) e registra uma linha no log ao iniciar. Para ler o texto das mensagens, ligue Message Content Intent e Server Members Intent no portal do Discord e ponha `LOG_PRIVILEGED=true` no Railway; sem isso só flood e menção em massa funcionam.
- Painel de estatísticas: agora mostra no topo quantas pessoas estão ativas (online, ausentes e ocupados) com uma barra de porcentagem e o ícone do servidor ao lado, mais os números por status.
- Painel de notificações: cartão reescrito em 3 blocos numerados (avisos de música, esconder canais e botões), com instruções em português e inglês; os menus de esconder mostram no título as categorias que cobrem. Rode /music-panel para atualizar.

### Bloqueio antes de postar (regras do Discord)

- No deploy o bot cria ou atualiza 4 regras do AutoMod do próprio Discord, que bloqueiam a mensagem **antes** de ela aparecer: `RUSS • Cripto` (bitcoin, USDT, NFT, airdrop, Binance, forex, "dobrar seu dinheiro" e afins), `RUSS • Adulto` (pornô, hentai, nudes, OnlyFans e sites adultos), `RUSS • Links falsos` (domínios falsos de Discord, Nitro e Steam, IP loggers, "free nitro") e `RUSS • Sexual e ofensas` (as listas prontas do Discord de conteúdo sexual e ofensas graves). A lista de palavrões comuns do Discord **não** é usada.
- Quem escreve uma mensagem bloqueada vê um aviso do bot e a Staff recebe um alerta no canal de log de moderação. Cada bloqueio conta como infração: os 5 avisos na DM e depois a escada de punição, igual ao resto do AutoMod.
- Só o cargo Owner (`ADMIN_ROLE_ID`) fica isento. Creators e Staff também são bloqueados: a mensagem some e vai para o log, mas eles não recebem punição. Canais marcados como +18 ficam isentos das regras de conteúdo sexual.
- O bot também confere as mesmas coisas por conta própria (apaga depois de postada), caso a sincronização falhe.
- `/automod-sync` (Staff) refaz as regras na hora. Desligue com `AUTOMOD_NATIVE=false`. Exige a permissão Gerenciar Servidor para o bot; sem ela, o bot avisa no log e segue só com a checagem própria.
- Não verificado num Discord real: a criação das regras, o texto exato do aviso e o alcance das listas de palavras. Cripto é bloqueada por palavra, então conversa legítima sobre o assunto também cai; ajuste a lista com a Staff se incomodar.

### Gospel e Country

- Canal gospel (`1584398617123233855`): recomendações de gospel e louvor, em português e em inglês, misturando as buscas de louvor, worship, gospel e música cristã.
- Canal country/sertanejo (`1584395128976441437`): sertanejo, sertanejo universitário e country americano.
- Os dois canais entram sozinhos na lista de música, mesmo que `MUSIC_CHANNEL_IDS` na Railway não os tenha, e já aparecem no painel de avisos. Não verificado num Discord real: a qualidade das recomendações depende do que Deezer, Last.fm e Spotify devolvem para esses termos; o idioma de cada música não é filtrado.
- **Velocidade:** até 4 canais são montados ao mesmo tempo e as buscas de links de cada faixa rodam 8 por vez; o relógio confere os canais a cada 1 minuto. A velocidade real depende do tempo de resposta de Deezer, Last.fm e Spotify e dos limites do Discord, e isso não foi medido (testes usam fontes simuladas). Em redeploy a Railway pode precisar de `MUSIC_INTERVAL_MINUTES=10` se a variável estiver fixada em 30.
- **Painel simplificado:** `/music-panel` agora publica só dois botões, **Ativar tudo** (verde, sino) e **Desativar tudo** (vermelho, sino cortado). Os menus de escolher canais e de esconder canais saíram do painel. Os avisos valem para todos os canais de música, e só para quem tem o cargo Membro. Rode `/music-panel` de novo para atualizar a mensagem já publicada.

### Ofensas soltas (correção)

- Antes só eram pegas frases como "preto sujo". Agora o AutoMod também apaga, avisa na DM e conta como infração: ofensas isoladas ("viado", "bicha", "sapatão", "macaco" sozinho ou em "seu macaco", "macaco de merda"), e a ordem invertida ("lixo viado", "nojento preto"). Palavras comuns como "preto e branco", "o macaco comeu a banana" e "enviado" passam.
- Nova regra nativa do Discord `RUSS • Ofensas`, com a mesma lista em palavras inteiras, bloqueia antes de a mensagem aparecer. O bloqueio nativo funciona mesmo sem `LOG_PRIVILEGED`.
- **Para o aviso na DM e a escada de punição funcionarem pelo texto, `LOG_PRIVILEGED=true` e as duas intents do portal precisam estar ligadas.** Sem isso o bot não lê as mensagens. A lista é um ponto de partida; use `AUTOMOD_BLOCKED_WORDS` para acrescentar palavras.

### Calendário interativo de eventos

- A mensagem fixa da agenda agora traz o **calendário do mês**, em grade de segunda a domingo. Dia com evento fica entre colchetes, hoje entre parênteses, sem legenda escrita na mensagem. Abaixo da grade, a lista dos eventos do mês com horário no fuso de quem lê.
- **Membros:** os botões com o nome do mês anterior e do próximo abrem aquele mês só para você (a mensagem do canal não muda para os outros). O menu "Ver eventos de um dia" mostra os cartões do dia com Vou, Talvez, Não vou e Lembrete na DM. **Meus eventos** continua para todos. **Lembrar de todos** só funciona para a Staff.
- **Staff declara o evento pelo calendário:** botão **Criar evento (Staff)**, escolhe o dia num menu (dias passados não aparecem; meses com mais de 16 dias futuros ganham um segundo menu) e preenche um formulário com horário de Brasília, título, descrição, nome do canal de voz e imagem opcionais. O cartão do evento sai no canal e o calendário se atualiza. Quem não é Staff recebe aviso e nada é criado.
- A agenda se atualiza sozinha na virada do dia (para mover o `(hoje)`), a cada minuto de verificação.
- Os comandos `/event-create`, `/event-edit`, `/event-cancel` e `/event-calendar` continuam. Editar e cancelar ainda são por comando. Rode `/event-calendar` para publicar o novo formato.
- Não verificado num Discord real: a aparência da grade (depende da fonte do Discord), os menus, o formulário e as respostas privadas.
- **Ofensas de Staff e Creators:** a mensagem também é apagada e registrada no log de moderação, sem punição. Só o cargo Owner e o dono do servidor ficam fora.


### Comandos em inglês

Todos os comandos de barra agora têm nome em inglês: `/warn`, `/warn-dm` (até 20 membros por vez: `member` e `member2` a `member20`), `/pin`, `/unpin`, `/share`, `/event-create`, `/event-edit`, `/event-cancel`, `/event-calendar`, `/music-status`, `/music-recommend`, `/music-submit`, `/music-panel`, `/shop-panel`, `/shop-orders`, `/jail-diagnostic`, `/jail-setup`, `/clean-bot`, `/automod-sync`, `/russy-panel`, `/russy-profile`, `/russy-channel` (`add`, `remove`, `list`), `/russy-post`. Os subcomandos de `/russy-mod` também mudaram: `move`, `disconnect`, `voice-mute`, `voice-unmute`. Depois do deploy o Discord leva alguns instantes para mostrar os nomes novos; os antigos somem.

### Painéis com banner (contador e notificações)

- O contador e o painel de notificações agora levam o banner da RUSS (arquivos em `assets/banner-counter.jpg` e `assets/banner-notif.jpg`), com espaçamento maior entre os blocos.
- O contador tem dois botões: **Atualizar** (cada pessoa espera 20 s entre cliques) e **Quem está em call** (resposta só para quem clicou).
- O painel de notificações explica que o Discord não permite a bots mudar as notificações de canal de ninguém; cada pessoa faz isso nas configurações do servidor.
- Para avisar vários membros ao mesmo tempo, use `/warn-dm` com `member` e `member2` a `member20`.

### Entrada, saída e boost

O bot posta as três mensagens (entrada com marcação, saída e boost) no canal `1579853576769896499`. Para trocar de canal, defina `GREETINGS_CHANNEL_ID` no Railway. A entrada e a saída precisam da intent Server Members ligada no Developer Portal. O boost é lido da mensagem de sistema do Discord, então o aviso de boost do próprio servidor precisa estar ativado.
O cargo `1575324033392836729` é marcado junto na mensagem de boost (`BOOST_ROLE_ID`). Para a marcação notificar, o cargo precisa estar como mencionável ou o bot ter a permissão Mencionar @everyone, @here e todos os cargos.
Quem entra também recebe uma mensagem de boas-vindas na DM (`GREETINGS_DM=false` desliga). Se a pessoa fechou as DMs, nada é enviado e o bot só registra um aviso no log.

### Painéis de cargos, verificação +18 e juvenil

**Painéis fixos** (publicados e mantidos pelo bot, editáveis em `/admin`): `languages`, `functions`, `tastes`, `status`, `ages`, `verify-adult`, `verify-minor`. Idiomas, funções e gostos usam menu de seleção; status e idades usam reação (uma escolha só, exigem o cargo +18); as verificações usam reação ✅.

- O canal de `functions` não foi informado: defina `PANEL_FUNCTIONS_CHANNEL_ID` no Railway ou o canal em `/admin`. Enquanto estiver vazio esse painel não é publicado.
- Em `functions`, cada membro novo é marcado no canal e a marcação é apagada quando ele usa o painel (ou sai do servidor).
- Comandos (Staff): `/panel-create`, `/panel-publish` (use `all` para todos), `/panel-delete`, `/panel-list`. Em `/panel-create`, `roles` é uma lista como `🎷 @Jazz 🎸 @Blues`.
- Em `/admin` há a seção "Painéis de cargos e verificação" para criar, editar, publicar e apagar.
- O bot precisa de Gerenciar Cargos (com o cargo dele acima dos cargos dos painéis), Gerenciar Canais e Mover Membros, e das intents Server Members e mensagens/reações (reações não precisam de intent privilegiada).

**Verificação +18:** ✅ no painel dá os cargos +18 e Membro. Quem já tem o cargo -18 é barrado. O passo "verify-one-click" é de outro sistema e o bot não consegue conferi-lo: o bot só confere a reação.

**Verificação juvenil (15 a 17):** ✅ no painel dá o cargo de verificação pendente. Ao entrar na call "➕ waiting line", o bot cria uma sala individual "┃waiting line · nome" visível só para o membro e a Staff e move o membro para lá. Quando existe alguém esperando e algum Fiscal (cargo `VERIFY_FISCAL_ROLE_ID`) está em qualquer call de voz, o bot move os Fiscais e quem espera para a call de atendimento. `/verify-approve` (ou dar o cargo -18 por qualquer meio) tira o cargo pendente, move o membro para a call de aprovados e apaga a sala de espera. `/verify-reject` recusa.

**Lembretes por DM:** quem entra e ainda não tem cargo +18 nem -18 recebe a cada 5 minutos (`VERIFY_REMINDER_MINUTES`) uma DM com o gif de verificação, até no máximo `VERIFY_MAX_REMINDERS` (24, ou seja 2 horas). Quando o cargo de verificado aparece, chega uma DM de confirmação e os lembretes param. Se a DM estiver fechada, para na hora.

### Sorteios, enquetes e candidaturas

**Quem pode criar:** os cargos `1583916581761851473` e `1583916359987892377` (variável `MANAGER_ROLE_IDS`). A lista pode ser editada na página `/admin`, seção "Permissões", e vale na hora. Quem decide candidaturas é esse grupo mais a Staff.

**Sorteios:** `/giveaway-create`, `/giveaway-panel` (painel com botão "Criar sorteio" que abre um formulário), `/giveaway-end`, `/giveaway-cancel`, `/giveaway-reroll`, `/giveaway-list`. Participar é um botão (clicar de novo sai). Cargo exigido é opcional. O bot encerra sozinho no prazo, sorteia só quem ainda está no servidor e tem o cargo exigido, e anuncia marcando os vencedores. Também dá para criar e encerrar em `/admin`.

**Enquetes:** `/poll-create` e `/poll-end` usam a enquete nativa do Discord (até 10 opções, 1 a 768 horas, múltipla escolha opcional). Os votos e o resultado são do próprio Discord.

**Candidaturas (estilo Appy):** formulários e painéis em `/admin` ou por `/apply-create`, `/apply-list`, `/apply-publish`, `/apply-toggle`.
- Responder por DM (uma pergunta por mensagem, perguntas de escolha com menu, "cancel" para parar), por link pessoal na web (`/apply/<token>`, vale 60 minutos e só serve uma vez), ou os dois.
- Cargos que impedem, cargos exigidos (todos ou qualquer um), cargos dados ao aprovar e ao negar, cargos marcados e cargos removidos ao aprovar.
- A candidatura cai no canal de pendentes com botões Aprovar e Negar. A decisão avisa o candidato por DM com a sua mensagem ({applicationName}, {user}, {applicant}), muda os cargos e copia a candidatura para o canal de aprovadas ou negadas.
- Os cargos de remoção só são removidos se houver cargo de aprovado configurado.
- Padrões trazem o texto do painel, as mensagens e as 5 perguntas do Appy. Faltam IDs que não foram informados: canal do painel, das pendentes, aprovadas e negadas, cargos de aprovado, negado e "Não Verificado". Defina em `/admin` ou nas variáveis `APPLY_*`.

**Verificação:** `/verify-setup` ajusta as permissões do lobby (só pendentes, Staff e o bot veem e entram; os -18 e +18 verificados não veem mais).

O bot precisa da intent de mensagens diretas (já pedida no código) para receber as respostas por DM, e de Gerenciar Cargos com o cargo do bot acima dos cargos que ele dá e tira.

### XP, ranking e membros mais ativos

Nada daqui foi testado em um servidor Discord real: os testes usam Discord simulado. Os números de XP abaixo foram informados por você (10 a 15 por mensagem, 60 s entre mensagens, 5 por minuto em call); ajuste em `/admin`, seção "XP e níveis".

- **Nível:** `nível = XP ÷ 1000`. As 126 recompensas da lista enviada estão carregadas (Silver Record aparece duas vezes, em 1450 e 1500, e Master III duas vezes, em 7900000 e 8200000; mantive como veio). Estilo padrão "Remover recompensas anteriores": o membro fica só com o cargo do XP mais alto que alcançou (se vários cargos têm o mesmo XP, recebe todos). "Empilhar" mantém todos. Cargos de siglas (M.E.S.A., V.I.N.I.L etc.) também saem no nível seguinte nesse estilo.
- **XP por mensagem:** 10 a 15 XP, com 60 segundos entre mensagens que contam. Canais, categorias e cargos bloqueados não ganham. Bônus por cargo ou canal multiplicam (vale o maior).
- **XP em call:** 5 XP por minuto, só com pelo menos 2 pessoas (sem bots), sem ensurdecido e fora do canal AFK. XP de texto e de call é um total único (o menu de call separado da Loritta não foi copiado, só os bloqueios de call).
- **Mensagem de nível:** desligada por padrão. Pode ir no canal da mensagem, em um canal fixo ou na DM, e só quando o nível der cargo novo.
- **Painéis:** "Ranking de XP" (botões Meu rank e páginas, por XP, mensagens e call, hoje, semana, mês e total) e "Membros mais ativos" (resumo dos últimos 7 dias com menu para ver cada ranking). Publique por `/xp-panel` ou em `/admin`. Atualizam sozinhos a cada 5 minutos.
- **Canais dos painéis:** o ranking de XP é publicado sozinho em `1584642220160454676` ao ligar (`XP_RANKING_CHANNEL_ID`) e o painel de hierarquia em `1579853586722988144` (`HIERARCHY_CHANNEL_ID`). O painel "Membros mais ativos" vai no mesmo canal do ranking, `1584642220160454676` (`XP_ACTIVE_CHANNEL_ID`), publicado sozinho ao ligar se ainda não existir; para mudar, use `/xp-panel` ou `/admin`.
- **Hierarquia:** lista os cargos de nível do XP (só os que ainda existem no Discord; os apagados, os `???` da sua lista, e os repetidos não aparecem) e os cargos da Staff, ordenados pela posição no servidor. Os IDs da Staff que você me deu (`STAFF_ROLE_IDS`, gerentes e dono) entram sozinhos; os outros cargos da sua imagem (/Creators, /Owners, Secretariat, Fiscal de verificação, Moderador das Redes, Nash, Admin, Suporte, Gerente, Mod Temporário) são procurados **pelo nome** no servidor, e só entram se houver exatamente um cargo com aquele nome. O resultado diz quais não foram achados. Edite em `/admin`, seção "Painel de hierarquia".
- **Zerar XP em `/admin`:** de um membro (pelo ID), de todos (digite RESET) e os contadores de mensagens e tempo em call dos rankings de hoje, semana e mês (sem mexer no XP). Zerar o XP também tira os cargos de recompensa. Como o XP de mensagem e o de call é um total só, não dá para zerar apenas um deles.
- **Comandos:** `/rank` e `/leaderboard` (públicos); Staff autorizada: `/xp-panel`, `/xp-set`, `/xp-add`, `/xp-reset`, `/xp-reset-all` (pede a palavra RESET) e `/xp-sync` (reaplica os cargos de recompensa).
- O bot precisa de Gerenciar Cargos com o cargo dele **acima** de todos os cargos de recompensa.

### Moderação estilo Loritta (a partir de "Bloqueador de convites")

Sem honeypot, como pedido. Nomes dos canais de log ficam por sua conta; os IDs são configurados em `/admin`.

- **Bloqueador de convites:** apaga convites de outros servidores (discord.gg, discord.com/invite, dsc.gg etc.), avisa no canal (apaga o aviso em 10 s) e registra um aviso com o motivo `divdm`. Convites do próprio servidor passam (desligável). Staff, gerentes, cargos e canais liberados não são afetados. **Precisa de `LOG_PRIVILEGED=true` e da Message Content Intent ligada no portal**, senão não lê o texto.
- **Mensagem de punição:** a DM enviada em ban, kick, mute e aviso usa o texto copiado da sua imagem (título, português e inglês). A cor é estimada e **a imagem (banner) ficou vazia porque o link não foi enviado**. Edite tudo em `/admin`. O registro de cada punição vai para o canal de `PUNISH_LOG_CHANNEL_ID` (ou o definido em `/admin`). Prisão e mute mantêm as DMs que já existiam e só ganham o registro no canal.
- **Motivos predefinidos:** os 10 motivos enviados, com autocompletar no campo de motivo de `/russy-mod`, `/jail`, `/mute` e `/warning-add`. O nome do primeiro motivo, `adulto/adult`, foi confirmado pelas suas imagens. `divdm` bane apagando 3 dias de mensagens e muta por 1 h; `spam` apaga 1 dia. Formato por linha: `nome | duração | dias | texto`.
- **Avisos:** `/warning-add`, `/warning-list`, `/warning-remove`, `/warning-clear`. Regras padrão (editáveis em `/admin`): `3 mute 1d`, `5 jail 1d`, `6 kick`, `7 ban 3d`. Eu interpretei assim o que você escreveu: 3 avisos = mute, 5 = prisão, o próximo (6) = kick, o 7 = ban. **A duração do mute e da prisão (1 dia) é escolha minha**, você não informou. **No ban, entendi "3d" como 3 dias de mensagens apagadas; o ban é permanente.** Se você queria ban temporário de 3 dias, isso não está implementado (o Discord não tem ban com prazo; seria preciso desbanir depois). Kick e ban enviam a DM antes de agir.
- **Reconvite:** 1 hora depois do kick por avisos o bot cria um convite de uso único (7 dias) e manda na DM, no canal de boas-vindas `1579853576769896499` (mude em `/admin`; `0` desliga). O pedido fica salvo e sobrevive a reinício. **A DM muitas vezes não chega**: o Discord só deixa o bot mandar DM a quem divide um servidor com ele (quem foi expulso do RUSS, normalmente, não divide) e que aceita DMs de servidores. Nada disso foi testado fora dos testes simulados. Se o membro voltar e chegar ao 7º aviso, o ban vale como descrito.
- **Registro de eventos:** liga ou desliga cada evento e define o canal por evento, com um canal padrão para os sem canal próprio. Cobre: mensagens (apagada, editada, limpeza em massa), entrada, saída, cargos de membros, apelido, mute, ban, unban, voz, e agora também bot adicionado, canais, AutoMod do Discord, emojis, eventos agendados, convites, enquetes (votos), cargos (criar, apagar, alterar), palcos, servidor, figurinhas, soundboard, tópicos, perfil de usuário e webhooks. Os canais de log são **procurados pelo nome** no servidor ao ligar o bot (`bot-add-logs`, `channels-logs`, `discord-automod-logs`, `emoji-logs`, `events-logs`, `invites-logs`, `messages-logs`, `polls-logs`, `roles-logs`, `stage-logs`, `server-logs`, `stickers-logs`, `soundboard-logs`, `threads-logs`, `users-logs`, `voice-logs`, `webhooks-logs`, `moderation-logs`; o prefixo de emoji ou símbolo no nome não atrapalha). **Só usa o canal se houver exatamente um com aquele nome**; `/admin` mostra o que foi achado, ambíguo ou ausente, e permite fixar um ID por tipo. Prioridade: canal do evento, ID fixo do tipo, variável `LOG_*`, canal achado pelo nome, canal padrão. Reinicie o bot depois de criar ou renomear canais. Mudei os cargos de membros para o tipo `roles` (com fallback para o canal de moderação). Os canais `appeals` e `automod-discord` das suas imagens não têm função no bot. Calls temporárias criadas pelo bot não geram log de canal. Os eventos novos exigem as intents Guild Scheduled Events, Invites, Message Polls, Expressions e Webhooks (não privilegiadas, o bot as pede sozinho); nada foi visto em um servidor real e o formato exato dos eventos de soundboard e enquetes não foi conferido contra o Discord.
- O bot precisa de Expulsar Membros, Banir Membros, Gerenciar Mensagens e Moderar Membros, com o cargo dele acima dos alvos. Nenhuma punição real foi aplicada em testes.
- **Candidaturas (Appy):** se um formulário não tiver canais próprios, o bot usa `pending`, `accepted` e `denied` da categoria cujo nome contém "SUBMISSIONS", só quando cada nome é único. Os IDs do formulário continuam tendo prioridade.
- **Apagar mensagens de moderação:** as DMs de moderação (punição, aviso, desbanimento, aviso do AutoMod, `/warn-dm`, avisos de prisão) e o aviso de prisão no canal são **apagados por tempo**: o Discord não informa ao bot quando a DM foi lida, então não dá para apagar "ao ler". Padrão: 10 minutos depois do envio (`/admin`, "Registro de punições"; 0 = não apagar); o aviso de prisão no canal some em 2 minutos. Os agendamentos ficam salvos e valem depois de reiniciar. Os registros nos canais da Staff não são apagados.
- **Imagens da mensagem de punição:** aviso `TUPAC.png`, ban, kick, mute, desbanimento e filtro de chat (AutoMod) usam os links que você enviou (hospedados no i.ibb.co; não consegui abrir esses links daqui, confira se aparecem). Prisão não tem imagem própria e usa a de aviso. Desbanimento agora também manda DM, mas só chega se o membro dividir um servidor com o bot.
- **Bom dia, boa tarde e boa noite:** embed bilíngue (PT e EN) no horário de Brasília, escolhido entre algumas frases minhas. Padrão: Bom dia 08:00 e Boa noite 21:00 ligados, Boa tarde 14:00 desligado; janela de 15 minutos (se o bot estiver fora do ar nesse tempo, aquele cumprimento é perdido). **Você não informou o canal: nada é publicado até você definir o ID em `/admin`, seção "Bom dia, boa tarde e boa noite" (ou `GOODDAY_CHANNEL_ID`).** Há botões para publicar cada um na hora.
- **Não construído (não pedido):** Starboard e Modo Tosco.

### Calls temporárias, painel de controle e AFK

Nada daqui foi testado em um servidor Discord real: os 427 testes usam Discord simulado.

- **Painel:** copia o da imagem (3 linhas de 5 botões só com ícone: nome, limite, privacidade, sala de espera, chat; confiar, remover confiança, convidar, expulsar, região; bloquear, desbloquear, assumir, transferir, apagar) e acrescenta uma quarta linha com o botão **Criar minha call**. A cor da barra é estimada. O bot publica o painel em `1582157601225969846` e as instruções em `1582157604778676276` **ao iniciar** (se a mensagem já existe, ele a atualiza). Também dá para usar `/voice panel` (Staff) ou `/admin`, seção "Calls temporárias".
- **Criar:** botão ou `/voice create [name] [limit]`. A call nasce na categoria `1582157597279129631` (`TEMPVOICE_CATEGORY_ID`, herdando as permissões dela; se a variável ficar vazia, usa a categoria do canal do painel). Quem estiver em outra call é movido; quem não estiver precisa entrar em qualquer call e apertar de novo (a call some em 5 minutos se ninguém entrar). Uma call por pessoa, 15 s entre criações, máximo de 50 ao mesmo tempo (ajustável). Apaga sozinha 30 s depois de esvaziar.
- **Permissões:** o dono vê, entra, fala, transmite e move membros **na própria call** (não recebe Gerenciar Canais; quem altera nome, limite e permissões é o bot a pedido dele). Trancar tira o Conectar do @everyone; esconder tira também o Ver canal; "de confiança" entra mesmo trancada; bloqueado não vê nem entra. Staff não pode ser bloqueada nem expulsa. Chat fecha só para o @everyone.
- **Sala de espera:** cria uma segunda call "Espera · nome" e tranca a principal. Quem entra na espera gera um aviso no chat da call do dono com Permitir e Negar. Ao desligar, a sala de espera é apagada e a call destrancada.
- **Comandos:** `/voice create`, `name`, `limit`, `privacy`, `chat`, `waiting-room`, `trust`, `untrust`, `invite`, `kick`, `region`, `block`, `unblock`, `claim`, `transfer`, `delete`, `info` e `panel`. Assumir só funciona se o dono saiu da call. A lista de regiões é fixa no código e não foi conferida com o Discord; se uma for recusada, o bot avisa o erro.
- **AFK:** o bot **não ouve a voz de ninguém** (isso exigiria entrar na call e receber áudio, e não foi feito). O que ele conta é quem fica **10 minutos seguidos com o microfone ou o áudio desligado** (por escolha própria) **sem transmitir tela ou câmera**: essa pessoa é movida para a call `1582076141156573225` e recebe uma DM com embed e um gif sorteado. Quem está com o microfone ligado e em silêncio **não é detectado**. Palcos, bots e a própria call AFK são ignorados; calls liberadas ficam em `AFK_EXEMPT_CHANNEL_IDS`. Ao reiniciar o bot, a contagem recomeça do zero. Isso vale para todas as calls do servidor, inclusive as de música; libere as que não devem ser afetadas.
- **Gifs do AFK:** o seu link do Tenor e mais 4 de AFK do próprio Tenor, achados por busca na web (sobre o tema; não consegui abrir o Tenor daqui para ver cada um). Giphy não está na lista, porque não consegui abri-lo e não inventei links. Troque em `AFK_GIF_URLS` ou em `/admin`, seção "AFK". Se o bot não conseguir resolver um link do Tenor, o embed mostra o link no rodapé em vez da imagem.
- O bot precisa de Gerenciar Canais, Gerenciar Permissões, Mover Membros e Ver canal na categoria das calls, e de enviar mensagens nos dois canais de publicação.

### Menus de seleção nos painéis de idades e status, e imagem da hierarquia

- Os painéis **Idades** e **Status de relacionamento** agora usam **menu de seleção** (uma escolha, só para quem tem o cargo de adulto verificado), como os de idiomas, funções e gostos. O texto deles foi trocado de "reagindo com o emoji" para "escolhendo no menu". Painéis já salvos são convertidos ao iniciar; republique-os (`/admin`, "Publicar todos os painéis") para a mensagem antiga com reações ser substituída.
- O painel de **Funções musicais** já era menu e já tem o texto que você enviou. O canal dele continua vazio, porque nenhum ID foi informado: defina `PANEL_FUNCTIONS_CHANNEL_ID` ou o canal no `/admin`, e publique.
- O painel de **hierarquia** termina com a imagem `https://i.ibb.co/VprWb4cS/26ef681e-1345-45d5-a3c3-edfb18a7c011.png` (não consegui abrir o link daqui).
