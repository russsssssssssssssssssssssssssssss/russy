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
const { createAutomod } = require('./automod');
const { createEvents } = require('./events');
const { createLogs } = require('./logs');
const { createTempVoice, REGIONS: VOICE_REGIONS } = require('./tempvoice');
const { createAfk } = require('./afk');
const { createXp } = require('./xp');
const { createEphemeral } = require('./ephemeral');
const { createGoodday } = require('./goodday');
const { createHierarchy } = require('./hierarchy');
const { createReasons } = require('./reasons');
const { createPunishNotice } = require('./punishNotice');
const { createWarnings } = require('./warnings');
const { createInvites } = require('./invites');
const { createPunishments } = require('./punishments');
const { createCounter } = require('./counter');
const { createGreetings } = require('./greetings');
const { createPanels } = require('./panels');
const { createVerification } = require('./verification');
const { createAccess } = require('./access');
const { createGiveaways } = require('./giveaways');
const { createPolls } = require('./polls');
const { createApplications } = require('./applications');
const { createMusic } = require('./music');
const { createAnnounce } = require('./announce');
const { createCleaner } = require('./cleaner');
const { createAdmin } = require('./web/admin');
const { createMusicProviders } = require('./integrations/music');
const { createMercadoPago } = require('./integrations/mercadopago');
const { createShop } = require('./shop');
const { createWebServer } = require('./web/server');

const log = createLogger('russy');

function commandList() {
  const platforms = Object.entries(PLATFORMS).map(([value, { label }]) => ({ name: label, value }));
  const staff = [
    new SlashCommandBuilder().setName('giveaway-create').setDescription('Sorteio: criar um sorteio (cargos autorizados)')
      .addStringOption((option) => option.setName('prize').setDescription('Prêmio').setRequired(true).setMaxLength(200))
      .addStringOption((option) => option.setName('duration').setDescription('Duração: 30m, 2h, 1d, 1w, 1h30m').setRequired(true).setMaxLength(20))
      .addIntegerOption((option) => option.setName('winners').setDescription('Quantidade de ganhadores (1 a 20)').setMinValue(1).setMaxValue(20))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal do sorteio (vazio = este canal)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addRoleOption((option) => option.setName('role').setDescription('Cargo exigido para participar'))
      .addStringOption((option) => option.setName('description').setDescription('Texto extra (use \\n para quebrar linha)').setMaxLength(1000))
      .addStringOption((option) => option.setName('image').setDescription('Link https de uma imagem')),
    new SlashCommandBuilder().setName('giveaway-panel').setDescription('Sorteio: publicar o painel para criar sorteios')
      .addChannelOption((option) => option.setName('channel').setDescription('Canal onde os sorteios serão publicados').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('giveaway-end').setDescription('Sorteio: encerrar agora e sortear')
      .addIntegerOption((option) => option.setName('id').setDescription('Número do sorteio').setRequired(true).setMinValue(1)),
    new SlashCommandBuilder().setName('giveaway-cancel').setDescription('Sorteio: cancelar sem vencedores')
      .addIntegerOption((option) => option.setName('id').setDescription('Número do sorteio').setRequired(true).setMinValue(1)),
    new SlashCommandBuilder().setName('giveaway-reroll').setDescription('Sorteio: sortear novos vencedores')
      .addIntegerOption((option) => option.setName('id').setDescription('Número do sorteio').setRequired(true).setMinValue(1))
      .addIntegerOption((option) => option.setName('count').setDescription('Quantos novos (padrão 1)').setMinValue(1).setMaxValue(20)),
    new SlashCommandBuilder().setName('giveaway-list').setDescription('Sorteio: ver os sorteios ativos'),
    new SlashCommandBuilder().setName('poll-create').setDescription('Enquete: criar uma enquete nativa (cargos autorizados)')
      .addStringOption((option) => option.setName('question').setDescription('Pergunta').setRequired(true).setMaxLength(300))
      .addStringOption((option) => option.setName('options').setDescription('2 a 10 opções separadas por |').setRequired(true).setMaxLength(700))
      .addIntegerOption((option) => option.setName('hours').setDescription('Duração em horas (1 a 768, padrão 24)').setMinValue(1).setMaxValue(768))
      .addBooleanOption((option) => option.setName('multiple').setDescription('Permitir mais de uma resposta'))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal da enquete (vazio = este canal)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('poll-end').setDescription('Enquete: encerrar uma enquete agora')
      .addStringOption((option) => option.setName('message').setDescription('Link ou ID da mensagem da enquete').setRequired(true))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal, se usar só o ID (vazio = este canal)')),
    new SlashCommandBuilder().setName('apply-create').setDescription('Candidatura: criar formulário e painel de candidatura')
      .addStringOption((option) => option.setName('key').setDescription('Chave (letras minúsculas, números e hífen)').setRequired(true).setMaxLength(32))
      .addStringOption((option) => option.setName('name').setDescription('Nome da candidatura').setRequired(true).setMaxLength(100))
      .addStringOption((option) => option.setName('questions').setDescription('Perguntas separadas por |; escolha: Pergunta? [Sim;Não]').setRequired(true).setMaxLength(2000))
      .addChannelOption((option) => option.setName('pending_channel').setDescription('Canal das candidaturas pendentes (só Staff)').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addChannelOption((option) => option.setName('panel_channel').setDescription('Canal onde o painel fica').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption((option) => option.setName('type').setDescription('Como responder').addChoices({ name: 'DM', value: 'dm' }, { name: 'Website', value: 'web' }, { name: 'DM e Website', value: 'both' }))
      .addChannelOption((option) => option.setName('accepted_channel').setDescription('Canal das aprovadas').addChannelTypes(ChannelType.GuildText))
      .addChannelOption((option) => option.setName('denied_channel').setDescription('Canal das negadas').addChannelTypes(ChannelType.GuildText))
      .addRoleOption((option) => option.setName('accepted_role').setDescription('Cargo dado a quem for aprovado'))
      .addRoleOption((option) => option.setName('denied_role').setDescription('Cargo dado a quem for negado'))
      .addRoleOption((option) => option.setName('required_role').setDescription('Cargo exigido para se candidatar'))
      .addRoleOption((option) => option.setName('restricted_role').setDescription('Cargo que impede de se candidatar'))
      .addRoleOption((option) => option.setName('ping_role').setDescription('Cargo marcado a cada candidatura nova'))
      .addRoleOption((option) => option.setName('removal_role').setDescription('Cargo removido de quem for aprovado'))
      .addStringOption((option) => option.setName('title').setDescription('Título do painel').setMaxLength(256))
      .addStringOption((option) => option.setName('description').setDescription('Texto do painel (use \\n para quebrar linha)').setMaxLength(1500))
      .addStringOption((option) => option.setName('image').setDescription('Link https da imagem do painel')),
    new SlashCommandBuilder().setName('apply-list').setDescription('Candidatura: ver formulários e painéis'),
    new SlashCommandBuilder().setName('apply-publish').setDescription('Candidatura: publicar ou atualizar um painel')
      .addStringOption((option) => option.setName('key').setDescription('Chave do painel').setRequired(true)),
    new SlashCommandBuilder().setName('apply-toggle').setDescription('Candidatura: abrir ou fechar um formulário')
      .addStringOption((option) => option.setName('form').setDescription('Chave do formulário').setRequired(true))
      .addBooleanOption((option) => option.setName('open').setDescription('Aberto?').setRequired(true)),
    new SlashCommandBuilder().setName('panel-list').setDescription('Staff: listar os painéis de cargos e verificação'),
    new SlashCommandBuilder().setName('panel-publish').setDescription('Staff: publicar ou atualizar um painel (use all para todos)')
      .addStringOption((option) => option.setName('key').setDescription('Chave do painel, ou all').setRequired(true)),
    new SlashCommandBuilder().setName('panel-delete').setDescription('Staff: apagar um painel e a mensagem dele')
      .addStringOption((option) => option.setName('key').setDescription('Chave do painel').setRequired(true)),
    new SlashCommandBuilder().setName('panel-create').setDescription('Staff: criar ou atualizar um painel de cargos')
      .addStringOption((option) => option.setName('key').setDescription('Chave (letras minúsculas, números e hífen)').setRequired(true))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal onde o painel fica').setRequired(true))
      .addStringOption((option) => option.setName('title').setDescription('Título').setRequired(true))
      .addStringOption((option) => option.setName('description').setDescription('Texto (use \\n para quebrar linha)').setRequired(true))
      .addStringOption((option) => option.setName('roles').setDescription('Emoji e cargo, ex.: 🎷 @Jazz 🎸 @Blues').setRequired(true))
      .addStringOption((option) => option.setName('mode').setDescription('Como a pessoa escolhe').addChoices({ name: 'Menu de seleção', value: 'select' }, { name: 'Reação', value: 'reaction' }))
      .addBooleanOption((option) => option.setName('single').setDescription('Permitir só uma escolha'))
      .addStringOption((option) => option.setName('image').setDescription('Link https da imagem'))
      .addStringOption((option) => option.setName('footer').setDescription('Rodapé'))
      .addStringOption((option) => option.setName('color').setDescription('Cor em hexadecimal, ex.: D4AF37')),
    new SlashCommandBuilder().setName('verify-setup').setDescription('Staff: ajustar as permissões do lobby da verificação (só pendentes e Staff veem)'),
    new SlashCommandBuilder().setName('verify-approve').setDescription('Staff: aprovar a verificação juvenil de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)),
    new SlashCommandBuilder().setName('verify-reject').setDescription('Staff: recusar a verificação juvenil de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('reason').setDescription('Motivo (opcional)')),
    new SlashCommandBuilder().setName('russy-setup').setDescription('Publicar ou atualizar o painel de influenciadores'),
    new SlashCommandBuilder().setName('russy-panel').setDescription('Publicar o painel da Staff no canal de aprovação'),
    new SlashCommandBuilder().setName('russy-status').setDescription('Diagnóstico administrativo do Russy'),
    new SlashCommandBuilder().setName('russy-profile').setDescription('Abrir o painel de um cadastro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('platform').setDescription('Rede social').setRequired(true).addChoices(...platforms)),
    new SlashCommandBuilder().setName('russy-channel').setDescription('Owners: cadastrar canais sem limite')
      .addSubcommand((sub) => sub.setName('add').setDescription('Cadastrar um canal ou perfil')
        .addStringOption((option) => option.setName('platform').setDescription('Rede social').setRequired(true).addChoices(...platforms))
        .addStringOption((option) => option.setName('link').setDescription('Link do canal ou perfil').setRequired(true).setMaxLength(300))
        .addStringOption((option) => option.setName('name').setDescription('Nome exibido nas divulgações').setMaxLength(100)))
      .addSubcommand((sub) => sub.setName('remove').setDescription('Remover um canal cadastrado')
        .addStringOption((option) => option.setName('platform').setDescription('Rede social').setRequired(true).addChoices(...platforms))
        .addStringOption((option) => option.setName('link').setDescription('Link do canal ou perfil').setRequired(true).setMaxLength(300)))
      .addSubcommand((sub) => sub.setName('list').setDescription('Ver os canais cadastrados')),
    new SlashCommandBuilder().setName('russy-mod').setDescription('Staff: moderação')
      .addSubcommand((sub) => sub.setName('ban').setDescription('Banir um membro')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
        .addStringOption((option) => option.setName('reason').setDescription('Motivo (digite para ver os motivos predefinidos)').setMaxLength(400).setAutocomplete(true))
        .addIntegerOption((option) => option.setName('days').setDescription('Apagar mensagens dos últimos N dias (0 a 7; vazio = o do motivo)').setMinValue(0).setMaxValue(7)))
      .addSubcommand((sub) => sub.setName('unban').setDescription('Desbanir pelo ID')
        .addStringOption((option) => option.setName('id').setDescription('ID do usuário').setRequired(true).setMaxLength(25))
        .addStringOption((option) => option.setName('reason').setDescription('Motivo').setMaxLength(400)))
      .addSubcommand((sub) => sub.setName('kick').setDescription('Expulsar um membro')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
        .addStringOption((option) => option.setName('reason').setDescription('Motivo (digite para ver os motivos predefinidos)').setMaxLength(400).setAutocomplete(true)))
      .addSubcommand((sub) => sub.setName('mute').setDescription('Mutar um membro (castigo) por alguns minutos')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
        .addIntegerOption((option) => option.setName('minutes').setDescription('Duração em minutos (até 40320; vazio = a do motivo predefinido)').setMinValue(1).setMaxValue(40320))
        .addStringOption((option) => option.setName('reason').setDescription('Motivo (digite para ver os motivos predefinidos)').setMaxLength(400).setAutocomplete(true)))
      .addSubcommand((sub) => sub.setName('unmute').setDescription('Tirar o mute de um membro')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)))
      .addSubcommand((sub) => sub.setName('move').setDescription('Mover um membro para outra call ou palco')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
        .addChannelOption((option) => option.setName('channel').setDescription('Call ou palco de destino').setRequired(true).addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)))
      .addSubcommand((sub) => sub.setName('disconnect').setDescription('Tirar um membro da call')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)))
      .addSubcommand((sub) => sub.setName('voice-mute').setDescription('Silenciar o microfone de um membro na call')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
        .addStringOption((option) => option.setName('reason').setDescription('Motivo').setMaxLength(400)))
      .addSubcommand((sub) => sub.setName('voice-unmute').setDescription('Liberar o microfone de um membro na call')
        .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))),
    new SlashCommandBuilder().setName('jail').setDescription('Staff: prender um membro (só vê o canal da prisão)')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('duration').setDescription('Duração: 10m, 2h, 7d, 1w, 1h30m, 30min, 2 horas… (vazio = sem prazo)').setMaxLength(20))
      .addStringOption((option) => option.setName('reason').setDescription('Motivo (digite para ver os motivos predefinidos)').setMaxLength(400).setAutocomplete(true)),
    new SlashCommandBuilder().setName('unjail').setDescription('Staff: libertar um membro preso')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('reason').setDescription('Motivo').setMaxLength(400))
      .addBooleanOption((option) => option.setName('restore').setDescription('Restaurar os cargos salvos (padrão: sim)')),
    new SlashCommandBuilder().setName('jail-status').setDescription('Staff: ver a prisão de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)),
    new SlashCommandBuilder().setName('jail-diagnostic').setDescription('Staff: conferir o que falta configurar na prisão e no mute'),
    new SlashCommandBuilder().setName('jail-setup').setDescription('Owners: ver e aplicar as permissões de prisão e mute nos canais'),
    new SlashCommandBuilder().setName('mute').setDescription('Staff: silenciar um membro com o cargo Muted')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('duration').setDescription('Duração: 10m, 2h, 7d, 1w, 1h30m, 30min, 2 horas… (vazio = sem prazo)').setMaxLength(20))
      .addStringOption((option) => option.setName('reason').setDescription('Motivo (digite para ver os motivos predefinidos)').setMaxLength(400).setAutocomplete(true)),
    new SlashCommandBuilder().setName('unmute').setDescription('Staff: remover o cargo Muted de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('reason').setDescription('Motivo').setMaxLength(400)),
    new SlashCommandBuilder().setName('mute-status').setDescription('Staff: ver o mute de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)),
    new SlashCommandBuilder().setName('shop-panel').setDescription('Staff: publicar ou atualizar o painel da loja de cargos')
      .addChannelOption((option) => option.setName('channel').setDescription('Canal do painel (vazio = este canal)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('shop-orders').setDescription('Staff: ver os últimos pedidos da loja')
      .addUserOption((option) => option.setName('member').setDescription('Só os pedidos deste membro')),
    new SlashCommandBuilder().setName('music-status').setDescription('Staff: ver os canais e fontes das recomendações musicais'),
    new SlashCommandBuilder().setName('music-recommend').setDescription('Staff: postar agora uma recomendação musical')
      .addChannelOption((option) => option.setName('channel').setDescription('Só este canal (vazio = todos)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('music-submit').setDescription('Creators/Secretariat: colar o link de uma música e o bot posta')
      .addStringOption((option) => option.setName('link').setDescription('Link da faixa: Spotify, Deezer ou YouTube').setRequired(true))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal de música (vazio = este canal)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('music-panel').setDescription('Staff: publicar ou atualizar o painel de notificações musicais')
      .addChannelOption((option) => option.setName('channel').setDescription('Canal do painel (vazio = canal configurado)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('automod-sync').setDescription('Staff: criar ou atualizar as regras de bloqueio do Discord (cripto, adulto, links falsos)'),
    new SlashCommandBuilder().setName('event-create').setDescription('Staff: criar um evento na agenda')
      .addStringOption((option) => option.setName('title').setDescription('Nome do evento').setRequired(true).setMaxLength(200))
      .addStringOption((option) => option.setName('when').setDescription('DD/MM/AAAA HH:MM (horário de Brasília). Ex.: 25/12/2026 21:00').setRequired(true))
      .addStringOption((option) => option.setName('description').setDescription('Detalhes do evento').setMaxLength(1500))
      .addChannelOption((option) => option.setName('voice_channel').setDescription('Call ou palco do evento').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
      .addStringOption((option) => option.setName('image').setDescription('Link https de uma imagem para o cartão')),
    new SlashCommandBuilder().setName('event-edit').setDescription('Staff: editar um evento da agenda')
      .addIntegerOption((option) => option.setName('id').setDescription('Número do evento (rodapé do cartão)').setRequired(true).setMinValue(1))
      .addStringOption((option) => option.setName('title').setDescription('Novo nome').setMaxLength(200))
      .addStringOption((option) => option.setName('when').setDescription('Nova data: DD/MM/AAAA HH:MM'))
      .addStringOption((option) => option.setName('description').setDescription('Novos detalhes').setMaxLength(1500))
      .addChannelOption((option) => option.setName('voice_channel').setDescription('Nova call ou palco').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
      .addStringOption((option) => option.setName('image').setDescription('Novo link https de imagem')),
    new SlashCommandBuilder().setName('event-cancel').setDescription('Staff: cancelar um evento e avisar quem marcou presença')
      .addIntegerOption((option) => option.setName('id').setDescription('Número do evento').setRequired(true).setMinValue(1)),
    new SlashCommandBuilder().setName('event-calendar').setDescription('Staff: publicar ou atualizar a agenda no canal de eventos'),
    new SlashCommandBuilder().setName('warn').setDescription('Staff: postar um aviso no canal de avisos')
      .addStringOption((option) => option.setName('title').setDescription('Título').setRequired(true).setMaxLength(250))
      .addStringOption((option) => option.setName('text').setDescription('Texto (use \\n para quebrar linha)').setRequired(true).setMaxLength(4000))
      .addBooleanOption((option) => option.setName('pin').setDescription('Fixar a mensagem no canal'))
      .addRoleOption((option) => option.setName('mention').setDescription('Cargo a marcar no aviso')),
    new SlashCommandBuilder().setName('warn-dm').setDescription('Staff: mandar um aviso na DM de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Quem recebe').setRequired(true))
      .addStringOption((option) => option.setName('text').setDescription('Mensagem (use \\n para quebrar linha)').setRequired(true).setMaxLength(1500))
      .addStringOption((option) => option.setName('type').setDescription('Define o gif: aviso, mute, prisão ou liberdade')
        .addChoices({ name: 'Warning (alert gif)', value: 'aviso' }, { name: 'Mute', value: 'mute' }, { name: 'Jail', value: 'prisao' }, { name: 'Freedom', value: 'liberdade' }))
      .addUserOption((option) => option.setName('member2').setDescription('Mais um destinatário (2/20)'))
      .addUserOption((option) => option.setName('member3').setDescription('Mais um destinatário (3/20)'))
      .addUserOption((option) => option.setName('member4').setDescription('Mais um destinatário (4/20)'))
      .addUserOption((option) => option.setName('member5').setDescription('Mais um destinatário (5/20)'))
      .addUserOption((option) => option.setName('member6').setDescription('Mais um destinatário (6/20)'))
      .addUserOption((option) => option.setName('member7').setDescription('Mais um destinatário (7/20)'))
      .addUserOption((option) => option.setName('member8').setDescription('Mais um destinatário (8/20)'))
      .addUserOption((option) => option.setName('member9').setDescription('Mais um destinatário (9/20)'))
      .addUserOption((option) => option.setName('member10').setDescription('Mais um destinatário (10/20)'))
      .addUserOption((option) => option.setName('member11').setDescription('Mais um destinatário (11/20)'))
      .addUserOption((option) => option.setName('member12').setDescription('Mais um destinatário (12/20)'))
      .addUserOption((option) => option.setName('member13').setDescription('Mais um destinatário (13/20)'))
      .addUserOption((option) => option.setName('member14').setDescription('Mais um destinatário (14/20)'))
      .addUserOption((option) => option.setName('member15').setDescription('Mais um destinatário (15/20)'))
      .addUserOption((option) => option.setName('member16').setDescription('Mais um destinatário (16/20)'))
      .addUserOption((option) => option.setName('member17').setDescription('Mais um destinatário (17/20)'))
      .addUserOption((option) => option.setName('member18').setDescription('Mais um destinatário (18/20)'))
      .addUserOption((option) => option.setName('member19').setDescription('Mais um destinatário (19/20)'))
      .addUserOption((option) => option.setName('member20').setDescription('Mais um destinatário (20/20)')),
    new SlashCommandBuilder().setName('purge').setDescription('Staff: apagar até 1000 mensagens deste canal')
      .addIntegerOption((option) => option.setName('amount').setDescription('De 1 a 1000').setRequired(true).setMinValue(1).setMaxValue(1000))
      .addUserOption((option) => option.setName('member').setDescription('Apagar só as mensagens deste membro')),
    new SlashCommandBuilder().setName('clean-bot').setDescription('Owners: apagar as mensagens do bot em todos os canais do servidor')
      .addBooleanOption((option) => option.setName('keep_panels').setDescription('Manter mensagens com botões (painéis, cards, posts com curtir)')),
    new SlashCommandBuilder().setName('pin').setDescription('Staff: fixar uma mensagem')
      .addStringOption((option) => option.setName('message').setDescription('Link ou ID da mensagem').setRequired(true))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal da mensagem, se usar só o ID (vazio = este canal)')),
    new SlashCommandBuilder().setName('unpin').setDescription('Staff: desafixar uma mensagem')
      .addStringOption((option) => option.setName('message').setDescription('Link ou ID da mensagem').setRequired(true))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal da mensagem, se usar só o ID (vazio = este canal)')),
    new SlashCommandBuilder().setName('xp-panel').setDescription('Publicar o painel de ranking de XP ou o de membros mais ativos')
      .addStringOption((option) => option.setName('kind').setDescription('Qual painel').setRequired(true).addChoices({ name: 'Ranking de XP', value: 'ranking' }, { name: 'Membros mais ativos', value: 'active' }))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal (vazio = este canal)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('xp-set').setDescription('Definir o XP de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addIntegerOption((option) => option.setName('amount').setDescription('XP total').setRequired(true).setMinValue(0).setMaxValue(2000000000)),
    new SlashCommandBuilder().setName('xp-add').setDescription('Somar (ou subtrair com número negativo) XP de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addIntegerOption((option) => option.setName('amount').setDescription('XP a somar').setRequired(true).setMinValue(-2000000000).setMaxValue(2000000000)),
    new SlashCommandBuilder().setName('xp-reset').setDescription('Apagar o XP de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)),
    new SlashCommandBuilder().setName('xp-reset-all').setDescription('Apagar o XP de TODOS os membros (não dá para desfazer)')
      .addStringOption((option) => option.setName('confirm').setDescription('Digite RESET para confirmar').setRequired(true).setMaxLength(10)),
    new SlashCommandBuilder().setName('xp-sync').setDescription('Conferir e aplicar os cargos de recompensa de todos que têm XP'),
    new SlashCommandBuilder().setName('warning-add').setDescription('Staff: dar um aviso a um membro (conta para as punições de avisos)')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true))
      .addStringOption((option) => option.setName('reason').setDescription('Motivo (digite para ver os motivos predefinidos)').setMaxLength(400).setAutocomplete(true)),
    new SlashCommandBuilder().setName('warning-list').setDescription('Staff: ver os avisos ativos de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)),
    new SlashCommandBuilder().setName('warning-remove').setDescription('Staff: remover um aviso pelo número')
      .addIntegerOption((option) => option.setName('id').setDescription('Número do aviso').setRequired(true).setMinValue(1)),
    new SlashCommandBuilder().setName('warning-clear').setDescription('Staff: remover todos os avisos de um membro')
      .addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true)),
    new SlashCommandBuilder().setName('russy-post').setDescription('Owners: divulgar qualquer post de qualquer canal')
      .addStringOption((option) => option.setName('platform').setDescription('Rede social').setRequired(true).addChoices(...platforms))
      .addStringOption((option) => option.setName('link').setDescription('Link do post, vídeo ou live').setRequired(true).setMaxLength(300))
      .addStringOption((option) => option.setName('text').setDescription('Mensagem opcional').setMaxLength(300))
      .addStringOption((option) => option.setName('name').setDescription('Nome exibido (opcional)').setMaxLength(100))
      .addUserOption((option) => option.setName('member').setDescription('Marcar um membro como autor (opcional)')),
  ].map((command) => command.setDefaultMemberPermissions(0).toJSON());
  const share = new SlashCommandBuilder().setName('share').setDescription('Divulgar um post novo do seu Instagram ou TikTok')
    .addStringOption((option) => option.setName('platform').setDescription('Rede social').setRequired(true)
      .addChoices({ name: 'Instagram', value: 'instagram' }, { name: 'TikTok', value: 'tiktok' }))
    .addStringOption((option) => option.setName('link').setDescription('Link do post, reel ou vídeo').setRequired(true).setMaxLength(300))
    .addStringOption((option) => option.setName('text').setDescription('Mensagem opcional').setMaxLength(300))
    .addAttachmentOption((option) => option.setName('image').setDescription('Print ou frame do post, aparece na divulgação (opcional)'));
  const rank = new SlashCommandBuilder().setName('rank').setDescription('Ver seu nível e XP (ou de outro membro)')
    .addUserOption((option) => option.setName('member').setDescription('Membro (vazio = você)'));
  const leaderboard = new SlashCommandBuilder().setName('leaderboard').setDescription('Ver o ranking de atividade do servidor')
    .addStringOption((option) => option.setName('type').setDescription('O que ordenar').addChoices({ name: 'XP', value: 'xp' }, { name: 'Mensagens', value: 'messages' }, { name: 'Tempo em call', value: 'voice' }))
    .addStringOption((option) => option.setName('period').setDescription('Período').addChoices({ name: 'Hoje', value: 'today' }, { name: '7 dias', value: 'week' }, { name: '30 dias', value: 'month' }, { name: 'Total', value: 'all' }));
  const withMember = (sub) => sub.addUserOption((option) => option.setName('member').setDescription('Membro').setRequired(true));
  const voiceCommand = new SlashCommandBuilder().setName('voice').setDescription('Gerenciar sua call de voz temporária / Manage your temp voice channel')
    .addSubcommand((sub) => sub.setName('create').setDescription('Criar sua call temporária')
      .addStringOption((option) => option.setName('name').setDescription('Nome da call (opcional)').setMaxLength(100))
      .addIntegerOption((option) => option.setName('limit').setDescription('Limite de pessoas, 0 = sem limite').setMinValue(0).setMaxValue(99)))
    .addSubcommand((sub) => sub.setName('name').setDescription('Mudar o nome da call')
      .addStringOption((option) => option.setName('name').setDescription('Novo nome').setRequired(true).setMaxLength(100)))
    .addSubcommand((sub) => sub.setName('limit').setDescription('Mudar o limite de pessoas')
      .addIntegerOption((option) => option.setName('limit').setDescription('0 a 99, 0 = sem limite').setRequired(true).setMinValue(0).setMaxValue(99)))
    .addSubcommand((sub) => sub.setName('privacy').setDescription('Trancar, destrancar, esconder ou mostrar a call')
      .addStringOption((option) => option.setName('mode').setDescription('Modo').setRequired(true)
        .addChoices({ name: 'Trancar / Lock', value: 'lock' }, { name: 'Destrancar / Unlock', value: 'unlock' }, { name: 'Esconder / Hide', value: 'hide' }, { name: 'Mostrar / Show', value: 'show' })))
    .addSubcommand((sub) => sub.setName('chat').setDescription('Abrir ou fechar o chat da call'))
    .addSubcommand((sub) => sub.setName('waiting-room').setDescription('Ligar ou desligar a sala de espera'))
    .addSubcommand((sub) => withMember(sub.setName('trust').setDescription('Deixar um membro entrar mesmo com a call trancada')))
    .addSubcommand((sub) => withMember(sub.setName('untrust').setDescription('Remover a confiança de um membro')))
    .addSubcommand((sub) => withMember(sub.setName('invite').setDescription('Convidar um membro por DM')))
    .addSubcommand((sub) => withMember(sub.setName('kick').setDescription('Expulsar um membro da call')))
    .addSubcommand((sub) => sub.setName('region').setDescription('Mudar a região da call')
      .addStringOption((option) => option.setName('region').setDescription('Região').setRequired(true).addChoices(...VOICE_REGIONS.map(([value, name]) => ({ name, value })))))
    .addSubcommand((sub) => withMember(sub.setName('block').setDescription('Bloquear um membro da call')))
    .addSubcommand((sub) => withMember(sub.setName('unblock').setDescription('Desbloquear um membro')))
    .addSubcommand((sub) => sub.setName('claim').setDescription('Assumir a call se o dono saiu'))
    .addSubcommand((sub) => withMember(sub.setName('transfer').setDescription('Transferir a call para outro membro')))
    .addSubcommand((sub) => sub.setName('delete').setDescription('Apagar sua call temporária'))
    .addSubcommand((sub) => sub.setName('info').setDescription('Ver dados da sua call'))
    .addSubcommand((sub) => sub.setName('panel').setDescription('Staff: publicar o painel ou as instruções')
      .addStringOption((option) => option.setName('kind').setDescription('O que publicar').addChoices({ name: 'Painel', value: 'panel' }, { name: 'Instruções', value: 'guide' }))
      .addChannelOption((option) => option.setName('channel').setDescription('Canal (vazio = o configurado)')));
  return [...staff, share.toJSON(), rank.toJSON(), leaderboard.toJSON(), voiceCommand.toJSON()];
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

  const intents = [GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildModeration, GatewayIntentBits.AutoModerationExecution, GatewayIntentBits.GuildScheduledEvents, GatewayIntentBits.GuildInvites, GatewayIntentBits.GuildMessagePolls, GatewayIntentBits.GuildExpressions, GatewayIntentBits.GuildWebhooks];
  if (config.logPrivileged) intents.push(GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent);
  if (config.counter.presences) intents.push(GatewayIntentBits.GuildPresences);
  if (!config.logPrivileged) intents.push(GatewayIntentBits.GuildMembers);
  const hasMembersIntent = config.logPrivileged || config.counter.presences;
  const client = new Client({ intents, partials: [Partials.Channel, Partials.Message, Partials.GuildMember, Partials.Reaction, Partials.User] });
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
  const adminHolder = {};
  const applyHolder = {};
  const web = createWebServer({ admin: { handle: (...args) => adminHolder.handle(...args) }, apply: { handle: (...args) => applyHolder.handle(...args) }, config, oauth, store, providers, http, staff, log, onDeauthorized: (platform, id, options) => app.onDeauthorized(platform, id, options) });
  web.onTwitchEvent.handler = () => monitor.onTwitchEvent();
  await web.listen();
  log.info(`Servidor HTTP na porta ${config.port}.`);
  log.info(config.panel.clientSecret && config.publicUrl ? `Painel web ativo em ${config.publicUrl}/painel.` : `Painel web desativado: falta ${[!config.panel.clientSecret && 'DISCORD_CLIENT_SECRET', !config.publicUrl && 'PUBLIC_BASE_URL'].filter(Boolean).join(' e ')}.`);

  const isStaff = (userId) => app.isStaff(userId);
  const access = createAccess({ config, store });
  let tempVoiceRef = null;
  const logs = createLogs({ client, config, log, store, skipChannel: (channel) => Boolean(tempVoiceRef && channel.parentId && channel.parentId === tempVoiceRef.settings().categoryId) });
  const ephemeral = createEphemeral({ client, store, log });
  const reasons = createReasons({ store });
  const notice = createPunishNotice({ client, config, store, log, ephemeral });
  const moderation = createModeration({ client, config, store, isStaff, logs, log, reasons, notice });
  logs.attach();
  moderation.attach();
  app.attach();
  const roulette = createRoulette({ client, config, log });
  roulette.attach();
  const punishments = createPunishments({ client, config, store, isStaff, logs, log, reasons, notice, ephemeral });
  const warnings = createWarnings({ client, config, store, access, isStaff, reasons, notice, punishments, logs, log });
  warnings.attach();
  const invites = createInvites({ client, config, store, access, isStaff, warnings, logs, log });
  invites.attach();
  const xp = createXp({ client, config, store, access, isStaff, log });
  const afk = createAfk({ client, config, store, log });
  afk.attach();
  const tempVoice = createTempVoice({ client, config, store, access, isStaff, log, afk });
  tempVoice.attach();
  tempVoiceRef = tempVoice;
  const goodday = createGoodday({ client, config, store, log });
  const hierarchy = createHierarchy({ client, config, store, access, xp, log });
  xp.attach();
  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isAutocomplete?.() || interaction.guildId !== config.guildId) return;
    const focused = interaction.options.getFocused(true);
    if (focused.name === 'reason') interaction.respond(reasons.suggestions(focused.value)).catch(() => {});
  });
  const counter = createCounter({ client, config, store, log, hasMembersIntent });
  const music = createMusic({ client, config, store, providers: createMusicProviders(config, http), isStaff: (userId) => app.isStaff(userId), logs, log });
  const shop = createShop({ client, config, store, mp: createMercadoPago(config, http), isStaff: (userId) => app.isStaff(userId), logs, log });
  shop.attach();
  punishments.attach();
  const events = createEvents({ client, config, store, isStaff: (userId) => app.isStaff(userId), log });
  events.attach();
  const automod = createAutomod({ client, config, store, punishments, isStaff: (userId) => app.isStaff(userId), logs, log, notice, ephemeral });
  automod.attach();
  counter.attach();
  createGreetings({ client, config, log }).attach();
  const panels = createPanels({ client, config, store, isStaff: (userId) => app.isStaff(userId), log });
  panels.attach();
  const verification = createVerification({ client, config, store, panels, isStaff: (userId) => app.isStaff(userId), log });
  verification.attach();
  music.attach();
  const announce = createAnnounce({ client, config, isStaff: (userId) => app.isStaff(userId), logs, log, ephemeral });
  announce.attach();
  createCleaner({ client, config, isStaff: (userId) => app.isStaff(userId), logs, log }).attach();
  const giveaways = createGiveaways({ client, config, store, access, log });
  giveaways.attach();
  const polls = createPolls({ client, config, access, log });
  polls.attach();
  const applications = createApplications({ client, config, store, access, isStaff: (userId) => app.isStaff(userId), log });
  applications.attach();
  applyHolder.handle = applications.web.handle;
  adminHolder.handle = createAdmin({ config, store, music, counter, announce, panels, verification, access, giveaways, polls, applications, xp, reasons, notice, warnings, invites, logs, afk, tempVoice, goodday, ephemeral, hierarchy, log }).handle;
  app.extraStatus.push(
    () => `⛓️ Prisão/mute: ${store.listActivePunishments('jail').length} preso(s), ${store.listActivePunishments('mute').length} mutado(s) ativos | jail ${config.punish.jailRoleId ? 'configurado' : 'sem cargo'}, intents de membros ${hasMembersIntent ? 'ligado' : 'desligado (sem restaurar ao voltar)'}`,
    () => `🛡️ AutoMod: ${config.automod.enabled ? 'ligado' : 'desligado'} | leitura de texto ${config.logPrivileged ? 'ligada' : 'desligada (LOG_PRIVILEGED); só flood e menção em massa'}`,
    () => `🛒 Loja: ${shop.ready() ? 'aberta' : 'fechada'} | Mercado Pago ${config.shop.accessToken ? 'token configurado' : 'sem token (MERCADOPAGO_ACCESS_TOKEN)'} | e-mail do pagador ${config.shop.payerEmail ? 'ok' : 'faltando (SHOP_PAYER_EMAIL)'} | pedidos em aberto ${store.pendingOrders().length}`,
    () => `📊 Contador: ${config.counter.channelId ? `canal ${config.counter.channelId}` : 'desligado'} | mensagem ${store.getMeta('counter_message_id') ? 'salva' : 'ainda não criada'} | presenças ${config.counter.presences ? 'ligadas' : 'desligadas (COUNTER_PRESENCES)'}`,
    () => { const report = music.report(); return `🎵 Música: ${config.music.enabled ? 'ligada' : 'desligada'} | canais reconhecidos ${report.channels.length}${report.skipped?.length ? `, ignorados ${report.skipped.length}` : ''} | Last.fm ${config.music.lastfmKey ? 'ok' : 'sem chave'}, Spotify ${config.music.spotifyId && config.music.spotifySecret ? 'ok' : 'sem credenciais'}, Deezer público`; },
  );
  client.once(Events.ClientReady, async (ready) => {
    log.info(`Bot ligado como ${ready.user.tag}.`);
    await app.maintenance().catch((error) => log.error('Manutenção:', error));
    monitor.start();
    await roulette.sweep(ready.guilds.cache.get(config.guildId)).catch((error) => log.error('Jazz Roulette:', error));
    await punishments.start();
    counter.start().catch((error) => log.error('Contador:', error));
    music.start().catch((error) => log.error('Recomendações musicais:', error));
    shop.start();
    events.start();
    verification.start();
    giveaways.start();
    applications.start();
    xp.start();
    const applyPanel = applications.findPanel('staff');
    if (applyPanel && config.apply?.panelChannelId && !applyPanel.channelId) applications.upsertPanel({ ...applyPanel, channelId: config.apply.panelChannelId });
    if (applications.findPanel('staff')?.channelId && !applications.findPanel('staff').messageId) applications.publishPanel('staff').then((text) => log.info(text)).catch((error) => log.warn('Painel de candidatura não publicado:', error?.message || error));
    afk.start();
    ephemeral.start();
    warnings.start();
    goodday.start();
    const ranking = config.xp?.rankingChannelId;
    if (ranking && !xp.panelData().ranking?.messageId) xp.publishPanel('ranking', ranking).catch((error) => log.warn('Painel de ranking de XP não publicado:', error?.message || error));
    const active = config.xp?.activeChannelId;
    if (active && !xp.panelData().active?.messageId) xp.publishPanel('active', active).catch((error) => log.warn('Painel de membros mais ativos não publicado:', error?.message || error));
    if (hierarchy.settings().channelId) hierarchy.publish().catch((error) => log.warn('Painel de hierarquia não publicado:', error?.message || error));
    logs.discover(ready.guilds.cache.get(config.guildId));
    tempVoice.start().catch((error) => log.warn('Calls temporárias:', error));
    panels.start().catch((error) => log.warn('Painéis:', error));
    automod.start().catch((error) => log.warn('AutoMod nativo:', error));
    await monitor.syncTwitchEvents();
    setInterval(() => app.maintenance().catch((error) => log.error('Manutenção:', error)), 3_600_000).unref();
    setInterval(() => monitor.syncTwitchEvents(), 6 * 3_600_000).unref();
  });

  await new REST({ version: '10' }).setToken(config.token).put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commandList() });
  await client.login(config.token);

  const shutdown = async () => {
    monitor.stop();
    punishments.stop();
    counter.stop();
    music.stop();
    shop.stop();
    events.stop();
    verification.stop();
    giveaways.stop();
    applications.stop();
    xp.stop();
    afk.stop();
    ephemeral.stop();
    warnings.stop();
    goodday.stop();
    tempVoice.stop();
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
