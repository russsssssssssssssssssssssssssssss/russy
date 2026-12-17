const { ChannelType, Client, Events, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder } = require('discord.js');
const { App } = require('./app');
const { loadConfig } = require('./config');
const { openStore } = require('./storage');
const { TokenVault } = require('./lib/crypto');
const { createHttp } = require('./lib/http');
const { createLogger } = require('./lib/logger');
const { AccountTokens } = require('./oauth/accounts');
const { OAuthService } = require('./oauth/service');
const { createProviders } = require('./integrations');
const { Monitor } = require('./monitor');
const { PLATFORMS } = require('./platforms');
const { createRoulette } = require('./roulette');
const { createModeration } = require('./moderation');
const { createLogs } = require('./logs');
const { createWebServer } = require('./web/server');

const log = createLogger('russy');

function commandList() {
  const platforms = Object.entries(PLATFORMS).map(([value, { label }]) => ({ name: label, value }));
  const staff = [
    new SlashCommandBuilder().setName('russy-setup').setDescription('Publicar ou atualizar o painel de influenciadores'),
    new SlashCommandBuilder().setName('russy-painel').setDescription('Publicar o painel da Staff no canal de aprovação'),
    new SlashCommandBuilder().setName('russy-status').setDescription('Diagnóstico administrativo do Russy'),
    new SlashCommandBuilder().setName('russy-perfil').setDescription('Abrir o painel de um cadastro')
      .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('plataforma').setDescription('Rede social').setRequired(true).addChoices(...platforms)),
    new SlashCommandBuilder().setName('russy-canal').setDescription('Owners: cadastrar canais sem limite')
      .addSubcommand((sub) => sub.setName('adicionar').setDescription('Cadastrar um canal ou perfil')
        .addStringOption((option) => option.setName('plataforma').setDescription('Rede social').setRequired(true).addChoices(...platforms))
        .addStringOption((option) => option.setName('link').setDescription('Link do canal ou perfil').setRequired(true).setMaxLength(300))
        .addStringOption((option) => option.setName('nome').setDescription('Nome exibido nas divulgações').setMaxLength(100)))
      .addSubcommand((sub) => sub.setName('remover').setDescription('Remover um canal cadastrado')
        .addStringOption((option) => option.setName('plataforma').setDescription('Rede social').setRequired(true).addChoices(...platforms))
        .addStringOption((option) => option.setName('link').setDescription('Link do canal ou perfil').setRequired(true).setMaxLength(300)))
      .addSubcommand((sub) => sub.setName('lista').setDescription('Ver os canais cadastrados')),
    new SlashCommandBuilder().setName('russy-mod').setDescription('Staff: moderação')
      .addSubcommand((sub) => sub.setName('ban').setDescription('Banir um membro')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))
        .addStringOption((option) => option.setName('motivo').setDescription('Motivo').setMaxLength(400))
        .addIntegerOption((option) => option.setName('dias').setDescription('Apagar mensagens dos últimos N dias (0 a 7)').setMinValue(0).setMaxValue(7)))
      .addSubcommand((sub) => sub.setName('unban').setDescription('Desbanir pelo ID')
        .addStringOption((option) => option.setName('id').setDescription('ID do usuário').setRequired(true).setMaxLength(25))
        .addStringOption((option) => option.setName('motivo').setDescription('Motivo').setMaxLength(400)))
      .addSubcommand((sub) => sub.setName('kick').setDescription('Expulsar um membro')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))
        .addStringOption((option) => option.setName('motivo').setDescription('Motivo').setMaxLength(400)))
      .addSubcommand((sub) => sub.setName('mute').setDescription('Mutar um membro (castigo) por alguns minutos')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))
        .addIntegerOption((option) => option.setName('minutos').setDescription('Duração em minutos (até 40320)').setRequired(true).setMinValue(1).setMaxValue(40320))
        .addStringOption((option) => option.setName('motivo').setDescription('Motivo').setMaxLength(400)))
      .addSubcommand((sub) => sub.setName('unmute').setDescription('Tirar o mute de um membro')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true)))
      .addSubcommand((sub) => sub.setName('mover').setDescription('Mover um membro para outra call ou palco')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))
        .addChannelOption((option) => option.setName('canal').setDescription('Call ou palco de destino').setRequired(true).addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)))
      .addSubcommand((sub) => sub.setName('desconectar').setDescription('Tirar um membro da call')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true)))
      .addSubcommand((sub) => sub.setName('silenciar').setDescription('Silenciar o microfone de um membro na call')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))
        .addStringOption((option) => option.setName('motivo').setDescription('Motivo').setMaxLength(400)))
      .addSubcommand((sub) => sub.setName('liberar').setDescription('Liberar o microfone de um membro na call')
        .addUserOption((option) => option.setName('membro').setDescription('Membro').setRequired(true))),
    new SlashCommandBuilder().setName('russy-postar').setDescription('Owners: divulgar qualquer post de qualquer canal')
      .addStringOption((option) => option.setName('plataforma').setDescription('Rede social').setRequired(true).addChoices(...platforms))
      .addStringOption((option) => option.setName('link').setDescription('Link do post, vídeo ou live').setRequired(true).setMaxLength(300))
      .addStringOption((option) => option.setName('texto').setDescription('Mensagem opcional').setMaxLength(300))
      .addStringOption((option) => option.setName('nome').setDescription('Nome exibido (opcional)').setMaxLength(100))
      .addUserOption((option) => option.setName('membro').setDescription('Marcar um membro como autor (opcional)')),
  ].map((command) => command.setDefaultMemberPermissions(0).toJSON());
  const share = new SlashCommandBuilder().setName('divulgar').setDescription('Divulgar um post novo do seu Instagram ou TikTok')
    .addStringOption((option) => option.setName('plataforma').setDescription('Rede social').setRequired(true)
      .addChoices({ name: 'Instagram', value: 'instagram' }, { name: 'TikTok', value: 'tiktok' }))
    .addStringOption((option) => option.setName('link').setDescription('Link do post, reel ou vídeo').setRequired(true).setMaxLength(300))
    .addStringOption((option) => option.setName('texto').setDescription('Mensagem opcional').setMaxLength(300));
  return [...staff, share.toJSON()];
}

async function main() {
  const config = loadConfig();
  const vault = config.encryptionKey ? new TokenVault(config.encryptionKey) : null;
  if (vault) {
    config.twitchSecret = vault.derive('twitch-eventsub');
    config.panelSecret = vault.derive('staff-panel-session');
  }
  const store = openStore({ databasePath: config.databasePath, legacyPath: config.legacyPath, vault, log });
  if (vault) {
    const known = store.getMeta('key_fingerprint');
    if (known && known !== vault.fingerprint) {
      if (process.env.RESET_TOKEN_KEY !== 'true') {
        throw new Error('TOKEN_ENCRYPTION_KEY diferente da usada anteriormente. Restaure a chave original, ou defina RESET_TOKEN_KEY=true no Railway para descartar as autorizações salvas e aceitar a chave nova.');
      }
      log.warn(`Chave nova aceita: ${store.discardAllTokens()} autorizações salvas descartadas. Remova RESET_TOKEN_KEY do Railway.`);
    }
    store.setMeta('key_fingerprint', vault.fingerprint);
  } else {
    log.warn('TOKEN_ENCRYPTION_KEY ausente: conexões Instagram e TikTok ficam desativadas.');
  }

  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildModeration];
  if (config.logPrivileged) intents.push(GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent);
  const client = new Client({ intents, partials: [Partials.Message, Partials.GuildMember] });
  const http = createHttp();
  const providers = createProviders(config, http);
  const accounts = new AccountTokens({ store, providers, log });
  const oauth = new OAuthService({ config, store, vault, providers, log });
  const holder = {};
  const notifier = {
    publish: (creator, item) => holder.app.publish(creator, item),
    authorizationLost: (creator, state) => holder.app.authorizationLost(creator, state),
  };
  const monitor = new Monitor({ config, store, providers, accounts, http, log, notifier });
  const app = new App({ client, config, store, providers, accounts, oauth, http, monitor, log });
  holder.app = app;
  oauth.onLinked = (payload) => app.onLinked(payload);

  const staff = {
    isStaff: (userId) => app.isStaff(userId),
    list: (filter) => store.listCreators(filter).map((creator) => app.withCode(creator)),
    approve: (actorId, platform, userId) => app.approveAs(actorId, platform, userId),
    decide: (actorId, action, platform, userId, reason) => app.decideAs(actorId, action, platform, userId, reason),
    voice: () => moderation.voiceOverview(),
    moderate: (actorId, action, params) => moderation.run(actorId, action, params),
    modHistory: () => store.listModActions(30),
    extras: () => store.listPendingAccounts(),
    accounts: () => store.listAccounts(),
    metrics: () => store.panelMetrics(),
    decideExtra: (actorId, action, id) => app.decideChannelFromWeb(actorId, action, id),
    mode: (platform) => (app.isManual(platform) ? 'manual' : 'automático'),
  };
  const web = createWebServer({ config, oauth, store, providers, http, staff, log, onDeauthorized: (platform, id, options) => app.onDeauthorized(platform, id, options) });
  web.onTwitchEvent.handler = () => monitor.onTwitchEvent();
  await web.listen();
  log.info(`Servidor HTTP na porta ${config.port}.`);
  log.info(config.panel.clientSecret && config.publicUrl ? `Painel web ativo em ${config.publicUrl}/painel.` : `Painel web desativado: falta ${[!config.panel.clientSecret && 'DISCORD_CLIENT_SECRET', !config.publicUrl && 'PUBLIC_BASE_URL'].filter(Boolean).join(' e ')}.`);

  const logs = createLogs({ client, config, log });
  const moderation = createModeration({ client, config, store, isStaff: (userId) => app.isStaff(userId), logs, log });
  logs.attach();
  moderation.attach();
  app.attach();
  const roulette = createRoulette({ client, config, log });
  roulette.attach();
  client.once(Events.ClientReady, async (ready) => {
    log.info(`Bot ligado como ${ready.user.tag}.`);
    await app.maintenance().catch((error) => log.error('Manutenção:', error));
    monitor.start();
    await roulette.sweep(ready.guilds.cache.get(config.guildId)).catch((error) => log.error('Jazz Roulette:', error));
    await monitor.syncTwitchEvents();
    setInterval(() => app.maintenance().catch((error) => log.error('Manutenção:', error)), 3_600_000).unref();
    setInterval(() => monitor.syncTwitchEvents(), 6 * 3_600_000).unref();
  });

  await new REST({ version: '10' }).setToken(config.token).put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commandList() });
  await client.login(config.token);

  const shutdown = async () => {
    monitor.stop();
    await web.close();
    client.destroy();
    store.close();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

main().catch((error) => {
  log.error('Não foi possível iniciar o bot:', error);
  process.exit(1);
});
