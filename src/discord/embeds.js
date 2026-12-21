const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, FileUploadBuilder, LabelBuilder, ModalBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, escapeMarkdown,
} = require('discord.js');
const { PLATFORMS, isHttpsUrl } = require('../platforms');
const { autoCaption } = require('../captions');

const COLORS = { gold: 0xD4AF37, navy: 0x0B1F3A, black: 0x0A0A0A, green: 0x2ECC71, red: 0xE74C3C };
const FOOTER = 'RUSS • Music • Experience • Jazz • Classics';

const STATUS = {
  awaiting_details: '📝 Aguardando dados do membro',
  pending: '⏳ Aguardando análise',
  processing: '⏳ Em processamento',
  approved: '✅ Aprovado',
  rejected: '❌ Rejeitado',
  changes_requested: '🔄 Alterações solicitadas',
  revoked: '🚫 Aprovação revogada',
  disconnected: '🔗 Conta desvinculada',
};

const MONITORING = {
  inactive: '⚪ Inativo',
  active: '🟢 Ativo',
  needs_authorization: '🟡 Aguardando o membro conectar a conta',
  member_left: '⚪ Membro fora do servidor',
  conflict: '🔴 Canal já vinculado a outro membro',
};

const AUTHORIZATION = { none: '—', active: '🟢 Válida', expired: '🟡 Expirada', revoked: '🔴 Revogada' };

const clip = (value, size) => {
  const characters = [...String(value || '').trim()];
  return characters.length > size ? `${characters.slice(0, size - 1).join('').trimEnd()}…` : characters.join('');
};
const clean = (value, size) => escapeMarkdown(clip(value, size), { maskedLink: true, heading: true, bulletedList: true, numberedList: true });
const date = (value) => (value ? `<t:${Math.floor(value / 1000)}:f>` : '—');
const number = (value) => (Number.isFinite(value) ? value.toLocaleString('pt-BR') : '—');
const button = (id, label, emoji, style, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style).setDisabled(disabled);
const link = (label, emoji, url) => new ButtonBuilder().setLabel(label).setEmoji(emoji).setURL(url).setStyle(ButtonStyle.Link);
const row = (...components) => new ActionRowBuilder().addComponents(...components);

function shownHandle(creator, name) {
  const handle = String(creator.handle || '').replace(/^@/, '');
  if (!handle || name.replace(/^@/, '').toLowerCase() === handle.toLowerCase()) return '';
  return ` • @${clean(handle, 60)}`;
}

function publicationMessage(creator, item, image = item.imageUrl) {
  const platform = PLATFORMS[creator.platform];
  const copy = platform[item.kind] || platform.post || platform.live;
  const name = clean(creator.creator_name || creator.handle || creator.username, 100) || platform.label;
  const who = `**${name}**`;
  const lines = [
    `🇧🇷 ${who} ${copy.pt}`,
    `🇺🇸 ${who} ${copy.en}`,
    '',
    `${item.kind === 'live' ? '🔴' : platform.emoji} **${name}**${shownHandle(creator, name)}`,
  ];
  if (item.label) lines.push(clean(item.label, 120));
  const [captionPt, captionEn] = autoCaption(item.kind === 'live' ? 'live' : item.kind === 'profile' ? 'profile' : 'post', item.id);
  lines.push('', captionPt, captionEn);
  if (item.title) lines.push('', `**${clean(item.title, 200)}**`);
  if (item.text) lines.push('', `📝 ${clean(item.text, item.title ? 300 : 900)}`);
  const embed = new EmbedBuilder().setColor(COLORS.gold).setTitle(`🎷 RUSS │ ${copy.title}`).setURL(item.url)
    .setDescription(lines.join('\n')).setFooter({ text: FOOTER });
  if (Number.isFinite(item.publishedAt)) embed.setTimestamp(item.publishedAt);
  if (image) embed.setImage(image);
  return { embeds: [embed], components: [postButtons(creator.platform, 0, { label: copy.button, emoji: platform.emoji, url: item.url })], allowedMentions: { parse: [] } };
}

function compactCount(value) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(value);
}

function postButtons(platformKey, likes, open, comments = null) {
  const like = new ButtonBuilder().setCustomId(`plike:${platformKey}`).setEmoji('💛').setStyle(ButtonStyle.Secondary);
  if (likes > 0) like.setLabel(String(likes));
  const comment = new ButtonBuilder().setCustomId(`pcomment:${platformKey}`).setEmoji('💬').setStyle(ButtonStyle.Secondary)
    .setLabel(Number.isFinite(comments) && comments > 0 ? `Comentar · ${compactCount(comments)}` : 'Comentar · Comment');
  return row(like, comment, link(open.label, open.emoji, open.url));
}

function profileCard(creator, likes) {
  const platform = PLATFORMS[creator.platform];
  const embed = new EmbedBuilder().setColor(COLORS.gold).setTitle(`${platform.emoji} RUSS │ ${platform.label.toUpperCase()} CREATOR`)
    .setDescription([
      `🇧🇷 Conheça o criador **${clean(creator.creator_name || creator.handle || creator.username, 100) || platform.label}**!`,
      `🇺🇸 Meet our creator **${clean(creator.creator_name || creator.handle || creator.username, 100) || platform.label}**!`,
      '',
      clean(creator.description, 450) || '🎷 Music • Experience • Community',
    ].join('\n'))
    .addFields(
      { name: 'Criador / Creator', value: clean(creator.creator_name || creator.handle || creator.username, 100) || '—', inline: true },
      { name: 'Seguidores / Followers', value: number(creator.followers), inline: true },
      { name: '💛 Curtidas / Likes', value: String(likes), inline: true },
    )
    .setFooter({ text: FOOTER }).setTimestamp(creator.reviewed_at || creator.created_at);
  if (isHttpsUrl(creator.avatar_url)) embed.setThumbnail(creator.avatar_url);
  if (isHttpsUrl(creator.image_url)) embed.setImage(creator.image_url);
  return {
    embeds: [embed],
    components: [row(
      button(`like:${creator.platform}:${creator.user_id}`, 'Curtir / Like', '💛', ButtonStyle.Secondary),
      ...(isHttpsUrl(creator.profile_url) ? [link('Abrir perfil / Open profile', platform.emoji, creator.profile_url)] : []),
    )],
    allowedMentions: { parse: [] },
  };
}

function reviewEmbed(creator) {
  const platform = PLATFORMS[creator.platform];
  if (creator.status === 'approved') {
    const by = creator.reviewed_by ? ` • aprovado por <@${creator.reviewed_by}>` : '';
    return new EmbedBuilder().setColor(COLORS.green).setTitle(`Aprovado • ${platform.label}`)
      .setDescription(`<@${creator.user_id}> • ${clean(creator.creator_name || creator.handle, 100) || '—'}${by}`)
      .setFooter({ text: `ID do membro: ${creator.user_id}` });
  }
  const embed = new EmbedBuilder().setColor(COLORS.black).setTitle(`🎷 Inscrição de criador • ${platform.label}`)
    .addFields(
      { name: 'Membro', value: `<@${creator.user_id}>`, inline: true },
      { name: 'Conta', value: clean(creator.creator_name || creator.handle, 100) || '—', inline: true },
      { name: 'Estado', value: STATUS[creator.status], inline: true },
      { name: 'Seguidores', value: creator.followers_verified ? `✅ ${number(creator.followers)} (verificado na plataforma)` : `⚠️ ${number(creator.followers)} (declarado, confira no perfil)` },
      { name: 'Titularidade', value: creator.ownership_verified ? '✅ Conta autorizada pelo próprio membro' : '⚠️ Não comprovada, confira antes de aprovar' },
      { name: 'Perfil', value: creator.profile_url || '—' },
      { name: 'Descrição', value: clean(creator.description, 450) || '—' },
      { name: 'Monitoramento', value: MONITORING[creator.monitoring] },
    )
    .setFooter({ text: `ID do membro: ${creator.user_id}` }).setTimestamp(creator.created_at);
  if (creator.bio_link) embed.addFields({ name: '🔗 Link na bio', value: `Abra o perfil e confira se o link do servidor está na bio e se os seguidores batem com o informado antes de aprovar.` });
  if (creator.proof_url) embed.addFields({ name: 'Comprovante', value: clip(creator.proof_url, 1000) });
  if (creator.reviewed_by) embed.addFields({ name: 'Última decisão', value: `<@${creator.reviewed_by}> em ${date(creator.reviewed_at)}` });
  if (creator.review_reason) embed.addFields({ name: 'Motivo', value: clean(creator.review_reason, 900) });
  return embed;
}

function adminButtons(creator) {
  const suffix = `${creator.platform}:${creator.user_id}`;
  const pending = creator.status === 'pending';
  const approved = creator.status === 'approved';
  const linked = !['disconnected', 'processing'].includes(creator.status);
  return [
    row(
      button(`review:approve:${suffix}`, 'Aprovar / Approve', '✅', ButtonStyle.Success, !pending),
      button(`review:reject:${suffix}`, 'Rejeitar / Reject', '❌', ButtonStyle.Danger, !pending),
      button(`review:changes:${suffix}`, 'Solicitar alterações / Request Changes', '🔄', ButtonStyle.Primary, !pending),
    ),
    row(
      button(`review:revoke:${suffix}`, 'Revogar aprovação / Revoke Approval', '🚫', ButtonStyle.Danger, !approved),
      button(`review:disconnect:${suffix}`, 'Desvincular conta / Disconnect Account', '🔗', ButtonStyle.Secondary, !linked),
      button(`review:profile:${suffix}`, 'Consultar perfil / View Profile', '🔍', ButtonStyle.Secondary),
    ),
  ];
}

function reviewMessage(creator) {
  return { embeds: [reviewEmbed(creator)], components: adminButtons(creator), allowedMentions: { parse: [] } };
}

const ACTIONS = {
  approved: 'Aprovado', rejected: 'Rejeitado', changes_requested: 'Alterações solicitadas', revoked: 'Aprovação revogada',
  disconnected: 'Conta desvinculada', submitted: 'Inscrição enviada', linked: 'Conta conectada', reconnected: 'Conta reconectada',
  authorization_lost: 'Autorização perdida',
};

function profileDetails(creator, { decisions, expiry }) {
  const history = decisions.map((item) => `${date(item.created_at)} • ${ACTIONS[item.action] || item.action}${item.actor_id ? ` por <@${item.actor_id}>` : ''}`);
  const embed = reviewEmbed(creator).addFields(
    { name: 'Identificador da conta', value: creator.external_id ? `\`${creator.external_id}\`` : '—' },
    { name: 'Autorização', value: AUTHORIZATION[creator.auth_state], inline: true },
    { name: 'Válida até', value: date(expiry?.refresh_expires_at || expiry?.access_expires_at), inline: true },
    { name: 'Última publicação', value: creator.latest_publication_id ? `\`${creator.latest_publication_id}\`` : '—', inline: true },
    { name: 'Histórico', value: clip(history.join('\n'), 1000) || '—' },
  );
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

const input = (id, style, { required = true, max = 200, placeholder } = {}) => {
  const field = new TextInputBuilder().setCustomId(id).setStyle(style).setRequired(required).setMaxLength(max);
  return placeholder ? field.setPlaceholder(placeholder) : field;
};
const label = (text, description) => {
  const item = new LabelBuilder().setLabel(text);
  return description ? item.setDescription(description) : item;
};

function applicationModal(platform, { needsUrl = true, followersKnown = false, extra = false } = {}) {
  const definition = PLATFORMS[platform];
  const social = platform === 'instagram' || platform === 'tiktok';
  const modal = new ModalBuilder().setCustomId(`${extra ? 'extra-modal' : 'application-modal'}:${platform}`).setTitle(`RUSS • ${definition.label}${extra ? ' • +1' : ''}`);
  if (needsUrl) {
    modal.addLabelComponents(social
      ? label('Nome de usuário / Username').setTextInputComponent(input('profile_url', TextInputStyle.Short, { max: 60, placeholder: '@seuperfil' }))
      : label('Link do canal / Channel link').setTextInputComponent(input('profile_url', TextInputStyle.Short, { placeholder: 'https://...' })));
  }
  if (!followersKnown) {
    modal.addLabelComponents(
      label('Seguidores / Followers', '1250 • 1.2k • 10k • 3M').setTextInputComponent(input('followers', TextInputStyle.Short, { max: 30, placeholder: '10k' })),
    );
  }
  if (!social) {
    modal.addLabelComponents(
      label('Descrição / Description', '1-2 frases / 1-2 sentences').setTextInputComponent(
        input('description', TextInputStyle.Paragraph, { required: false, max: 200, placeholder: 'Música, jazz, jogos...' }),
      ),
    );
  }
  return modal;
}

function channelRequestMessage(account, status = 'pending') {
  const embed = new EmbedBuilder().setColor(status === 'approved' ? COLORS.green : status === 'rejected' ? COLORS.red : COLORS.gold)
    .setTitle(`📺 Canal extra de YouTube • ${account.name}`)
    .setURL(account.profile_url)
    .setDescription(`Membro: <@${account.added_by}>\n${account.profile_url}`)
    .addFields(
      { name: 'Seguidores informados', value: account.followers === null || account.followers === undefined ? '—' : String(account.followers), inline: true },
      { name: 'Status', value: status === 'approved' ? '✅ Aprovado' : status === 'rejected' ? '❌ Rejeitado' : '⏳ Pendente', inline: true },
    );
  if (account.description) embed.addFields({ name: 'Descrição', value: account.description.slice(0, 200) });
  const components = status === 'pending'
    ? [row(button(`chan:approve:${account.id}`, 'Aprovar / Approve', '✅', ButtonStyle.Success), button(`chan:reject:${account.id}`, 'Rejeitar / Reject', '❌', ButtonStyle.Danger))]
    : [];
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

function ownerModal(platform) {
  const definition = PLATFORMS[platform];
  return new ModalBuilder().setCustomId(`owner-modal:${platform}`).setTitle(`Owners • ${definition.label}`)
    .addLabelComponents(
      label('Link do canal ou perfil', 'Pode cadastrar quantos quiser').setTextInputComponent(input('profile_url', TextInputStyle.Short, { max: 300, placeholder: 'https://...' })),
      label('Nome exibido (opcional)').setTextInputComponent(input('name', TextInputStyle.Short, { required: false, max: 100 })),
    );
}

const REASONS = { reject: 'Rejeitar inscrição', changes: 'Solicitar alterações', revoke: 'Revogar aprovação', disconnect: 'Desvincular conta' };

function reasonModal(action, platform, userId) {
  return new ModalBuilder().setCustomId(`reason-modal:${action}:${platform}:${userId}`).setTitle(REASONS[action])
    .addLabelComponents(label('Motivo / Reason').setTextInputComponent(input('reason', TextInputStyle.Paragraph, { max: 500 })));
}

function staffPanel(webUrl) {
  const embed = new EmbedBuilder().setColor(COLORS.black).setTitle('🛠️ RUSS │ Painel da Staff • Socials')
    .setDescription([
      'Use os botões abaixo para analisar e gerenciar os criadores.',
      '',
      '📋 **Pendentes**: inscrições esperando análise.',
      '✅ **Aprovados**: criadores ativos.',
      '🔍 **Buscar membro**: abre os cadastros de um membro.',
      '',
      'Instagram e TikTok: confira o perfil e os seguidores antes de aprovar. Depois de aprovado, o membro divulga cada post com `/share`.',
    ].join('\n'))
    .setFooter({ text: 'Somente Owners e Mods conseguem usar estes botões.' });
  const buttons = [
    button('staff:pending', 'Pendentes', '📋', ButtonStyle.Primary),
    button('staff:approved', 'Aprovados', '✅', ButtonStyle.Success),
    button('staff:lookup', 'Buscar membro', '🔍', ButtonStyle.Secondary),
  ];
  if (webUrl) buttons.push(link('Painel web', '🌐', webUrl));
  return { embeds: [embed], components: [row(...buttons)], allowedMentions: { parse: [] } };
}

function creatorPicker(creators, title) {
  if (!creators.length) return { content: `${title}: nenhum cadastro encontrado.`, components: [] };
  const menu = new StringSelectMenuBuilder().setCustomId('staff-pick').setPlaceholder('Escolha um cadastro para abrir')
    .addOptions(creators.slice(0, 25).map((creator) => ({
      label: clip(`${PLATFORMS[creator.platform].label} • ${creator.username || creator.user_id}`, 100),
      description: clip(`${STATUS[creator.status]} • ${creator.handle || creator.creator_name || '—'}`, 100),
      value: `${creator.platform}:${creator.user_id}`,
      emoji: PLATFORMS[creator.platform].emoji,
    })));
  const extra = creators.length > 25 ? ` (mostrando 25 de ${creators.length}; use o painel web para ver todos)` : '';
  return { content: `${title}: ${creators.length}${extra}`, components: [row(menu)] };
}

function memberPicker() {
  return { content: 'Escolha o membro:', components: [row(new UserSelectMenuBuilder().setCustomId('staff-user').setPlaceholder('Membro').setMaxValues(1))] };
}

module.exports = {
  COLORS, channelRequestMessage, creatorPicker, memberPicker, ownerModal, postButtons, staffPanel, STATUS, MONITORING, adminButtons, applicationModal, button, link, number, profileCard, profileDetails, publicationMessage, reasonModal, reviewMessage, row,
};
