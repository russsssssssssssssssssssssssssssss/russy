const crypto = require('node:crypto');
const { Events, MessageFlags } = require('discord.js');
const { ApiError } = require('./lib/http');
const { RateLimiter } = require('./lib/rateLimiter');
const { OAuthError } = require('./oauth/service');
const { suggestComments } = require('./captions');
const { PLATFORMS, parseProfile, parsePostUrl, parseYouTubeLink, validateProfileUrl } = require('./platforms');
const { parseCount } = require('./counts');
const {
  applicationModal, channelRequestMessage, creatorPicker, memberPicker, ownerModal, postButtons, profileCard, profileDetails, publicationMessage, reasonModal, reviewMessage, staffPanel,
} = require('./discord/embeds');
const { buildInfluencerPanel } = require('./panel');

const EPHEMERAL = MessageFlags.Ephemeral;
const MAX_YOUTUBE_CHANNELS = 5;
const DAY = 86_400_000;
const live = (creator) => ['pending', 'processing', 'approved'].includes(creator?.status);

const DECISIONS = {
  reject: { from: ['pending'], to: 'rejected', title: 'rejeitada / rejected' },
  changes: { from: ['pending'], to: 'changes_requested', title: 'devolvida para alterações / sent back for changes' },
  revoke: { from: ['approved'], to: 'revoked', title: 'revogada / revoked' },
  disconnect: { from: ['awaiting_details', 'pending', 'approved', 'changes_requested', 'rejected', 'revoked'], to: 'disconnected', title: 'desvinculada / disconnected' },
};

class App {
  constructor({ client, config, store, providers, accounts, oauth, http, monitor, log }) {
    Object.assign(this, { client, config, store, providers, accounts, oauth, http, monitor, log });
    this.extraStatus = [];
    this.applyLimiter = new RateLimiter({ limit: 6, windowMs: 60_000 });
    this.reviewing = new Set();
  }

  async member(userId) {
    return this.client.guilds.cache.get(this.config.guildId)?.members.fetch(userId).catch(() => null) ?? null;
  }

  async isStaff(userId) {
    const member = await this.member(userId);
    return Boolean(member && this.config.staffRoleIds.some((role) => member.roles.cache.has(role)));
  }

  async isOwner(interaction) {
    if (interaction.guildId !== this.config.guildId) return false;
    return this.isStaff(interaction.user.id);
  }

  async isOwnerRole(interaction) {
    if (interaction.guildId !== this.config.guildId) return false;
    const member = await this.member(interaction.user.id);
    return Boolean(member?.roles.cache.has(this.config.ownerRoleId));
  }

  isAuto(platform) {
    return PLATFORMS[platform].needsAuthorization && this.config.autoPlatforms.includes(platform);
  }

  isManual(platform) {
    return PLATFORMS[platform].needsAuthorization && !this.isAuto(platform);
  }

  bioCode(userId, platform) {
    return `RUSS-${crypto.createHmac('sha256', this.config.token).update(`bio:${userId}:${platform}`).digest('hex').slice(0, 6).toUpperCase()}`;
  }

  withCode(creator) {
    return this.isManual(creator.platform) && !creator.ownership_verified && this.config.inviteUrl ? { ...creator, bio_link: this.config.inviteUrl } : creator;
  }

  review(creator) {
    return reviewMessage(this.withCode(creator));
  }

  webPanelUrl() {
    return this.config.publicUrl && this.config.panel.clientSecret ? `${this.config.publicUrl}/painel` : null;
  }

  async channel(id) {
    const channel = await this.client.channels.fetch(id);
    if (!channel?.isTextBased()) throw new Error(`Canal ${id} não é de texto.`);
    return channel;
  }

  async dm(userId, content) {
    try {
      const user = await this.client.users.fetch(userId);
      await user.send({ content, allowedMentions: { parse: [] } });
    } catch {
      return false;
    }
    return true;
  }

  async record(content) {
    const channelId = this.config.logChannels?.social;
    if (!channelId) return;
    try {
      await (await this.channel(channelId)).send({ content, allowedMentions: { parse: [] } });
    } catch (error) {
      this.log.warn('Canal de registros indisponível:', error);
    }
  }

  async syncReview(creator) {
    if (!creator.review_channel_id || !creator.review_message_id) return;
    try {
      const message = await (await this.channel(creator.review_channel_id)).messages.fetch(creator.review_message_id);
      await message.edit(this.review(this.store.getCreator(creator.user_id, creator.platform)));
    } catch (error) {
      this.log.warn('Mensagem de análise não atualizada:', error);
    }
  }

  async removeCard(creator) {
    if (!creator.card_message_id) return;
    try {
      await (await (await this.channel(creator.card_channel_id)).messages.fetch(creator.card_message_id)).delete();
    } catch (error) {
      this.log.warn('Card de divulgação não removido:', error);
    }
    this.store.saveCreator(creator.user_id, creator.platform, { card_channel_id: null, card_message_id: null });
  }

  async removeRole(creator, reason) {
    const member = await this.member(creator.user_id);
    if (!member) return true;
    return member.roles.remove(this.config.roleIds[creator.platform], reason).then(() => true, (error) => {
      this.log.warn('Cargo não removido:', error);
      return false;
    });
  }

  async publish(creator, item) {
    const platform = PLATFORMS[creator.platform];
    let message = publicationMessage(creator, item);
    if (item.attachImage && item.imageUrl) {
      try {
        const image = await this.http.downloadImage(item.imageUrl);
        message = { ...publicationMessage(creator, item, `attachment://${image.name}`), files: [{ attachment: image.buffer, name: image.name }] };
      } catch (error) {
        this.log.warn(`Imagem de ${platform.label} indisponível; seguindo sem anexo:`, error);
        message = publicationMessage(creator, { ...item, imageUrl: null });
      }
    }
    const sent = await (await this.channel(this.config.channelIds[creator.platform])).send(message);
    return sent.id;
  }

  async authorizationLost(creator, state) {
    const fresh = this.store.getCreator(creator.user_id, creator.platform);
    if (!fresh || fresh.status !== 'approved' || fresh.monitoring !== 'active') return;
    this.store.deleteTokens(creator.user_id, creator.platform);
    this.store.saveCreator(creator.user_id, creator.platform, { auth_state: state, monitoring: 'needs_authorization' });
    this.store.addDecision(creator.user_id, creator.platform, 'authorization_lost', null, state);
    await this.syncReview(creator);
    const label = PLATFORMS[creator.platform].label;
    await this.dm(creator.user_id, `🎷 RUSS: a autorização do seu ${label} expirou ou foi revogada, então pausei suas divulgações. Para retomar, toque no botão ${label} no canal de inscrição e reconecte (leva segundos).\n🇺🇸 Your ${label} authorization expired or was revoked, so announcements are paused. Tap the ${label} button in the signup channel to reconnect.`);
    await this.record(`🟡 ${label}: autorização de <@${creator.user_id}> perdida (${state}); monitoramento pausado.`);
  }

  async submitForReview(creator, proof = null) {
    const channel = await this.channel(this.config.reviewChannelId);
    const message = { content: `📥 Nova inscrição de <@${creator.user_id}>.`, ...this.review({ ...creator, status: 'pending' }) };
    if (proof) message.files = [{ attachment: proof.buffer, name: `comprovante-${creator.platform}.${proof.name.split('.').pop()}` }];
    const sent = await channel.send(message);
    const saved = this.store.saveCreator(creator.user_id, creator.platform, {
      status: 'pending', review_channel_id: channel.id, review_message_id: sent.id, proof_url: proof ? 'anexo na mensagem de análise' : creator.proof_url,
    });
    this.store.addDecision(creator.user_id, creator.platform, 'submitted', creator.user_id);
    await this.syncReview(saved);
    return saved;
  }

  async onLinked({ session, profile, tokens }) {
    const { platform, user_id: userId } = session;
    const member = await this.member(userId);
    if (!member?.roles.cache.has(this.config.verifiedRoleId)) throw new OAuthError('not_eligible');
    const existing = this.store.getCreator(userId, platform);
    if (existing && ['pending', 'processing'].includes(existing.status)) throw new OAuthError('not_eligible');
    if (this.store.findConflict(platform, userId, { externalId: profile.externalId, handle: profile.handle })) throw new OAuthError('duplicate');

    if (existing?.status === 'approved') {
      if (existing.external_id && existing.external_id !== profile.externalId) throw new OAuthError('not_eligible');
      this.store.transaction(() => {
        this.store.saveTokens(userId, platform, tokens);
        this.store.saveCreator(userId, platform, { auth_state: 'active', monitoring: 'active', external_id: profile.externalId });
        this.store.addDecision(userId, platform, 'reconnected', userId);
      });
      await this.syncReview(existing);
      await this.record(`🟢 ${PLATFORMS[platform].label}: <@${userId}> reconectou a conta.`);
      return { kind: 'reconnected' };
    }
    if (profile.followers !== null && profile.followers < this.config.minimumFollowers) throw new OAuthError('low_followers');

    const known = profile.followers !== null;
    const keepTokens = !this.providers[platform].identityOnly;
    if (!keepTokens) await this.providers[platform].revoke(tokens).catch((error) => this.log.warn('Revogação não confirmada (twitch):', error));
    let creator;
    this.store.transaction(() => {
      creator = this.store.saveCreator(userId, platform, {
        username: session.username, external_id: profile.externalId, external_alt_id: profile.externalAltId, creator_name: profile.name, handle: profile.handle,
        profile_url: profile.url, avatar_url: profile.avatarUrl || null, followers: profile.followers, followers_verified: known, ownership_verified: true,
        status: 'awaiting_details', monitoring: 'inactive', auth_state: keepTokens ? 'active' : 'none', description: existing?.description ?? null, image_url: null, proof_url: null,
        reviewed_by: null, reviewed_at: null, review_reason: null, review_channel_id: null, review_message_id: null, card_channel_id: null, card_message_id: null,
        latest_publication_id: null, monitor_since: null,
      });
      if (keepTokens) this.store.saveTokens(userId, platform, tokens);
      this.store.addDecision(userId, platform, 'linked', userId);
    });
    if (!known) return { kind: 'continue' };
    try {
      await this.submitForReview(creator);
    } catch (error) {
      this.store.deleteCreator(userId, platform);
      throw error;
    }
    return { kind: 'success' };
  }

  async onDeauthorized(platform, externalId, { deleteData = true } = {}) {
    for (const creator of this.store.findByExternal(platform, externalId)) {
      await this.accounts.discard(creator.user_id, platform);
      if (creator.status === 'approved') {
        await this.removeRole(creator, 'RUSS: autorização removida pelo membro');
        await this.removeCard(creator);
      }
      const reason = deleteData ? 'dados excluídos a pedido do titular' : 'acesso revogado pelo titular';
      this.store.saveCreator(creator.user_id, platform, { status: 'disconnected', monitoring: 'inactive', auth_state: 'revoked' });
      this.store.addDecision(creator.user_id, platform, 'disconnected', null, reason);
      await this.syncReview(creator);
      if (deleteData) {
        this.store.deleteCreator(creator.user_id, platform);
      }
      await this.record(`🔗 ${PLATFORMS[platform].label}: <@${creator.user_id}> desvinculado (${reason}).`);
    }
    if (platform === 'twitch') await this.monitor.syncTwitchEvents();
  }

  async startApplication(interaction, platform) {
    if (!this.applyLimiter.allow(interaction.user.id)) return interaction.reply({ content: 'Muitas tentativas. Aguarde um minuto. / Too many attempts, wait a minute.', flags: EPHEMERAL });
    const member = await this.member(interaction.user.id);
    if (member?.roles.cache.has(this.config.ownerRoleId)) return interaction.showModal(ownerModal(platform));
    if (!member?.roles.cache.has(this.config.verifiedRoleId)) {
      return interaction.reply({ content: '🔒 É necessário o cargo Verificado +18.\n🇺🇸 The Verified 18+ role is required.', flags: EPHEMERAL });
    }
    const existing = this.store.getCreator(interaction.user.id, platform);
    const label = PLATFORMS[platform].label;
    if (platform === 'youtube' && existing?.status === 'approved') {
      if (this.store.countMemberChannels(interaction.user.id, platform) >= MAX_YOUTUBE_CHANNELS) {
        return interaction.reply({ content: `Você já atingiu o limite de ${MAX_YOUTUBE_CHANNELS} canais do YouTube.\n🇺🇸 You reached the limit of ${MAX_YOUTUBE_CHANNELS} YouTube channels.`, flags: EPHEMERAL });
      }
      return interaction.showModal(applicationModal(platform, { extra: true }));
    }
    if (existing?.status === 'pending' || existing?.status === 'processing') {
      return interaction.reply({ content: `Sua inscrição de ${label} já está em análise.\n🇺🇸 Your ${label} application is already under review.`, flags: EPHEMERAL });
    }
    const auto = this.isAuto(platform);
    const viaOAuth = this.oauth.available(platform) && auto;
    if (existing?.status === 'approved') {
      if (this.isManual(platform)) {
        return interaction.reply({ content: `Seu ${label} já está aprovado. Sempre que postar algo novo, use \`/share\` aqui no servidor.\n🇺🇸 Your ${label} is already approved. Whenever you post something new, use \`/share\` here.`, flags: EPHEMERAL });
      }
      if (!auto || !viaOAuth || existing.auth_state === 'active') {
        return interaction.reply({ content: `Seu ${label} já está aprovado e sendo divulgado automaticamente.\n🇺🇸 Your ${label} is already approved and shared automatically.`, flags: EPHEMERAL });
      }
    }
    if (auto && !viaOAuth) {
      return interaction.reply({ content: `A conexão com ${label} ainda não está habilitada neste servidor. Avise os Owners.\n🇺🇸 ${label} connection is not enabled yet. Please tell the Owners.`, flags: EPHEMERAL });
    }
    if (existing?.status === 'awaiting_details' && existing.ownership_verified && !existing.followers_verified) {
      return interaction.showModal(applicationModal(platform, { needsUrl: false }));
    }
    if (viaOAuth) {
      const url = this.oauth.createLink({ userId: interaction.user.id, username: interaction.user.username, platform });
      const { ActionRowBuilder } = require('discord.js');
      const { link } = require('./discord/embeds');
      return interaction.reply({
        content: `🔐 Conecte sua conta ${label} (o link vale 10 minutos e é só seu):\n🇺🇸 Connect your ${label} account (link valid for 10 minutes, just for you):`,
        components: [new ActionRowBuilder().addComponents(link(`Conectar ${label} / Connect`, PLATFORMS[platform].emoji, url))],
        flags: EPHEMERAL,
      });
    }
    return interaction.showModal(applicationModal(platform));
  }

  async resolveManual(platform, rawUrl) {
    let value = String(rawUrl || '').trim();
    if ((platform === 'instagram' || platform === 'tiktok') && /^@?[A-Za-z0-9._]{2,30}$/.test(value)) {
      const handle = value.replace(/^@/, '');
      value = platform === 'instagram' ? `https://www.instagram.com/${handle}/` : `https://www.tiktok.com/@${handle}`;
    }
    const parsed = parseProfile(platform, value);
    if (!parsed.ok) return { error: parsed.message };
    if (platform === 'instagram' || platform === 'tiktok') {
      return { ...parsed, externalId: null, name: parsed.handle, followers: null, avatarUrl: null };
    }
    if (platform === 'youtube') {
      const channel = await this.providers.youtube.resolveChannel(parsed);
      if (!channel?.externalId) {
        return { error: 'Não encontrei esse canal. Use o link https://www.youtube.com/channel/UC... ou configure a chave da API no servidor.' };
      }
      return { ...parsed, externalId: channel.externalId, name: channel.name || parsed.handle || channel.externalId, handle: channel.handle || parsed.handle, followers: channel.followers, avatarUrl: channel.avatarUrl || null, url: channel.url || parsed.url };
    }
    const users = await this.providers.twitch.findUsers([parsed.handle]);
    const user = users.get(parsed.handle);
    if (!user) return { error: 'Não encontrei esse canal da Twitch.' };
    return { ...parsed, ...user, followers: null };
  }

  async submitApplication(interaction, platform) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const reply = (content) => interaction.editReply({ content });
    const userId = interaction.user.id;
    const member = await this.member(userId);
    if (!member?.roles.cache.has(this.config.verifiedRoleId)) return reply('🔒 É necessário o cargo Verificado +18. / Verified 18+ role required.');
    const existing = this.store.getCreator(userId, platform);
    if (live(existing)) return reply('Você já possui uma inscrição ativa nesta plataforma. / You already have an active application here.');

    const fields = interaction.fields;
    const text = (id) => { try { return fields.getTextInputValue(id).trim(); } catch { return ''; } };

    let identity;
    if (existing?.status === 'awaiting_details' && existing.ownership_verified) {
      identity = { externalId: existing.external_id, followers: existing.followers_verified ? existing.followers : null };
    } else {
      identity = await this.resolveManual(platform, text('profile_url')).catch((error) => {
        this.log.warn(`Consulta ${platform} falhou:`, error);
        return { error: 'Não consegui consultar a plataforma agora. Tente novamente em alguns minutos.' };
      });
      if (identity.error) return reply(identity.error);
      if (this.store.findConflict(platform, userId, { externalId: identity.externalId, handle: identity.handle })) {
        return reply('Esse perfil já foi cadastrado por outro membro. Fale com os Owners. / This profile is already registered by another member.');
      }
    }

    const verified = Number.isSafeInteger(identity.followers);
    const declared = parseCount(text('followers'));
    if (!verified && !Number.isSafeInteger(declared)) {
      return reply('Não entendi o número de seguidores. Use por exemplo 1250, 1,2 mil, 10k ou 3 mi.\n🇺🇸 Could not read the follower count. Try 1250, 1.2k, 10k or 3M.');
    }
    const followers = verified ? identity.followers : declared;
    if (followers < this.config.minimumFollowers) {
      return reply(`São necessários pelo menos ${this.config.minimumFollowers} seguidores. / At least ${this.config.minimumFollowers} followers are required.`);
    }
    const description = text('description') || existing?.description || null;
    const base = existing?.status === 'awaiting_details' && existing.ownership_verified ? {} : {
      username: interaction.user.username, external_id: identity.externalId, creator_name: (platform === 'instagram' || platform === 'tiktok') ? (member.displayName || interaction.user.username) : identity.name, handle: identity.handle, profile_url: identity.url,
      avatar_url: identity.avatarUrl || null, ownership_verified: false, auth_state: 'none',
    };
    const creator = this.store.saveCreator(userId, platform, {
      ...base, description, followers, followers_verified: verified, status: 'awaiting_details', monitoring: 'inactive',
      reviewed_by: null, reviewed_at: null, review_reason: null, card_channel_id: null, card_message_id: null,
    });
    try {
      await this.submitForReview(creator);
    } catch (error) {
      this.log.error('Inscrição não enviada:', error);
      return reply('Não consegui enviar sua inscrição aos Owners agora. Tente novamente em alguns minutos.');
    }
    if (this.isManual(platform)) {
      const label = PLATFORMS[platform].label;
      const lines = ['✅ Inscrição enviada! Status: **pendente**. A Staff vai analisar em breve.', '🇺🇸 Application sent! Status: **pending**. The Staff will review it soon.'];
      if (this.config.inviteUrl) {
        lines.splice(1, 0, `Para agilizar, coloque o link do servidor na bio do seu ${label} até a análise: ${this.config.inviteUrl}`);
        lines.push(`To speed things up, put the server link in your ${label} bio until it is reviewed: ${this.config.inviteUrl}`);
      }
      return reply(lines.join('\n'));
    }
    return reply('✅ Inscrição enviada! Aguarde a análise dos Owners.\n🇺🇸 Application sent! Please wait for the Owners to review it.');
  }

  async approve(interaction, platform, userId) {
    await interaction.deferReply({ flags: EPHEMERAL });
    return interaction.editReply(await this.approveAs(interaction.user.id, platform, userId));
  }

  async approveAs(actorId, platform, userId) {
    const key = `${userId}:${platform}`;
    if (this.reviewing.has(key)) return 'Esta inscrição já está sendo analisada.';
    if (!this.store.changeStatus(userId, platform, 'pending', 'processing')) return 'Esta inscrição já foi analisada ou não existe.';
    this.reviewing.add(key);
    const creator = this.store.getCreator(userId, platform);
    const roleId = this.config.roleIds[platform];
    const viaOAuth = this.isAuto(platform);
    let roleAdded = false;
    let step = 'buscar o membro';
    try {
      const member = await this.member(userId);
      if (!member) throw new Error('O membro não está mais no servidor.');
      if (!member.roles.cache.has(this.config.verifiedRoleId)) throw new Error('O membro perdeu o cargo Verificado +18.');
      if (viaOAuth && !this.store.getTokens(userId, platform)) throw new Error('A autorização do membro não existe mais. Peça para ele reconectar a conta.');
      step = `dar o cargo ${roleId}`;
      if (!member.roles.cache.has(roleId)) {
        await member.roles.add(roleId, 'RUSS: criador aprovado');
        roleAdded = true;
      }
      step = `abrir o canal ${this.config.channelIds[platform]}`;
      const channel = await this.channel(this.config.channelIds[platform]);
      step = `publicar o perfil no canal ${this.config.channelIds[platform]}`;
      const card = await channel.send(profileCard(creator, this.store.countLikes(userId, platform)));
      this.store.saveCreator(userId, platform, {
        status: 'approved', monitoring: 'active', monitor_since: Date.now(), reviewed_by: actorId, reviewed_at: Date.now(), review_reason: null,
        card_channel_id: channel.id, card_message_id: card.id, auth_state: viaOAuth ? 'active' : 'none',
      });
      this.store.addDecision(userId, platform, 'approved', actorId);
    } catch (error) {
      if (roleAdded) await this.removeRole(creator, 'RUSS: aprovação não concluída');
      this.store.changeStatus(userId, platform, 'processing', 'pending');
      this.log.error(`Aprovação não concluída ao ${step}:`, error);
      this.reviewing.delete(key);
      return `Não foi possível concluir a aprovação ao ${step}: ${error.message}`;
    }
    this.reviewing.delete(key);
    const approved = this.store.getCreator(userId, platform);
    await this.syncReview(approved);
    const label = PLATFORMS[platform].label;
    const how = this.isManual(platform)
      ? `Sempre que postar algo novo, use \`/share\` no servidor com o link do post.\n🇺🇸 Your ${label} application was approved! Whenever you post something new, use \`/share\` in the server with the post link.`
      : `Suas novas publicações serão divulgadas automaticamente.\n🇺🇸 Your ${label} application was approved! New posts will be shared automatically.`;
    await this.dm(userId, `✅ Seu cadastro ${label} no RUSS foi aprovado! ${how}`);
    await this.record(`✅ ${label}: <@${userId}> aprovado por <@${actorId}>.`);
    await this.refreshPanel();
    if (platform === 'twitch') await this.monitor.syncTwitchEvents();
    return this.isManual(platform)
      ? 'Inscrição aprovada, cargo entregue e perfil publicado. O membro divulga cada post com /share.'
      : 'Inscrição aprovada, cargo entregue, perfil publicado e monitoramento ativo.';
  }

  async decide(interaction, action, platform, userId, reason) {
    return interaction.editReply(await this.decideAs(interaction.user.id, action, platform, userId, reason));
  }

  async decideAs(actorId, action, platform, userId, reason) {
    const rule = DECISIONS[action];
    const creator = this.store.getCreator(userId, platform);
    if (!creator || !this.store.changeStatus(userId, platform, rule.from, rule.to)) return 'Ação indisponível para o estado atual do cadastro.';
    const wasApproved = creator.status === 'approved';
    await this.accounts.discard(userId, platform);
    this.store.saveCreator(userId, platform, {
      monitoring: 'inactive', auth_state: 'none', reviewed_by: actorId, reviewed_at: Date.now(), review_reason: reason,
    });
    this.store.addDecision(userId, platform, rule.to, actorId, reason);
    if (wasApproved || creator.card_message_id) await this.removeCard(creator);
    const roleOk = await this.removeRole(creator, `RUSS: ${rule.to}`);
    await this.syncReview(this.store.getCreator(userId, platform));
    const label = PLATFORMS[platform].label;
    await this.dm(userId, `🎷 RUSS • ${label}: sua inscrição foi ${rule.title}.\nMotivo / Reason: ${reason}`);
    await this.record(`${action === 'revoke' ? '🚫' : action === 'disconnect' ? '🔗' : action === 'changes' ? '🔄' : '❌'} ${label}: <@${userId}> ${rule.title} por <@${actorId}>.`);
    if (platform === 'twitch') await this.monitor.syncTwitchEvents();
    return roleOk ? 'Ação concluída.' : 'Ação concluída, mas não consegui remover o cargo. Confira a hierarquia de cargos do Russy.';
  }

  async handleReviewButton(interaction, action, platform, userId) {
    if (!(await this.isOwner(interaction))) return interaction.reply({ content: 'Somente Owners e Mods podem usar este painel.', flags: EPHEMERAL });
    const creator = this.store.getCreator(userId, platform);
    if (!creator) return interaction.reply({ content: 'Cadastro não encontrado.', flags: EPHEMERAL });
    if (action === 'profile') {
      return interaction.reply({ ...profileDetails(this.withCode(creator), { decisions: this.store.listDecisions(userId, platform), expiry: this.store.getTokenExpiry(userId, platform) }), flags: EPHEMERAL });
    }
    if (action === 'approve') return this.approve(interaction, platform, userId);
    const rule = DECISIONS[action];
    if (!rule || !rule.from.includes(creator.status)) return interaction.reply({ content: 'Ação indisponível para o estado atual do cadastro.', flags: EPHEMERAL });
    return interaction.showModal(reasonModal(action, platform, userId));
  }

  async handleReasonModal(interaction, action, platform, userId) {
    if (!(await this.isOwner(interaction)) || !DECISIONS[action]) return interaction.reply({ content: 'Somente Owners e Mods podem usar este painel.', flags: EPHEMERAL });
    await interaction.deferReply({ flags: EPHEMERAL });
    return this.decide(interaction, action, platform, userId, interaction.fields.getTextInputValue('reason').trim());
  }

  async handleLike(interaction, platform, userId) {
    const creator = this.store.getCreator(userId, platform);
    if (!creator || creator.status !== 'approved') return interaction.reply({ content: 'Perfil não encontrado / Profile not found.', flags: EPHEMERAL });
    this.store.toggleLike(userId, platform, interaction.user.id);
    return interaction.update(profileCard(creator, this.store.countLikes(userId, platform)));
  }

  async handleCommand(interaction) {
    if (interaction.commandName === 'share') return this.share(interaction);
    if (interaction.commandName === 'russy-channel' || interaction.commandName === 'russy-post') {
      if (!(await this.isOwnerRole(interaction))) return interaction.reply({ content: 'Somente Owners.', flags: EPHEMERAL });
      return interaction.commandName === 'russy-channel' ? this.manageAccounts(interaction) : this.ownerPost(interaction);
    }
    if (!(await this.isOwner(interaction))) return interaction.reply({ content: 'Somente Owners e Mods.', flags: EPHEMERAL });
    if (interaction.commandName === 'russy-panel') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const channel = await this.channel(this.config.reviewChannelId);
      await channel.send(staffPanel(this.webPanelUrl()));
      return interaction.editReply(`✅ Painel da Staff publicado em <#${channel.id}>.`);
    }
    if (interaction.commandName === 'russy-setup') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const channel = await this.channel(this.config.applicationChannelId);
      const oldId = this.store.getMeta('panel_message_id');
      if (oldId && this.store.getMeta('panel_channel_id') === channel.id) {
        try {
          await (await channel.messages.fetch(oldId)).edit(buildInfluencerPanel(this.config.channelIds, this.panelStats()));
          return interaction.editReply(`✅ Painel atualizado em <#${channel.id}>.`);
        } catch (error) {
          this.log.warn('Painel anterior indisponível:', error);
        }
      }
      const sent = await channel.send(buildInfluencerPanel(this.config.channelIds, this.panelStats()));
      this.store.setMeta('panel_message_id', sent.id);
      this.store.setMeta('panel_channel_id', channel.id);
      return interaction.editReply(`✅ Painel publicado em <#${channel.id}>.`);
    }
    if (interaction.commandName === 'russy-status') return interaction.reply({ content: this.statusText(), flags: EPHEMERAL });
    if (interaction.commandName === 'russy-profile') {
      const user = interaction.options.getUser('member', true);
      const platform = interaction.options.getString('platform', true);
      const creator = this.store.getCreator(user.id, platform);
      if (!creator) return interaction.reply({ content: 'Cadastro não encontrado.', flags: EPHEMERAL });
      return interaction.reply({ ...this.review(creator), flags: EPHEMERAL });
    }
    return null;
  }

  async share(interaction) {
    const platform = interaction.options.getString('platform', true);
    const note = (interaction.options.getString('text') || '').trim();
    const picture = interaction.options.getAttachment?.('imagem') ?? null;
    const label = PLATFORMS[platform]?.label;
    if (!label || !['instagram', 'tiktok'].includes(platform)) return interaction.reply({ content: 'O /share só aceita Instagram ou TikTok.\n🇺🇸 /share only accepts Instagram or TikTok.', flags: EPHEMERAL });
    if (!this.isManual(platform)) {
      return interaction.reply({ content: `O ${label} é divulgado automaticamente; não precisa usar /share.\n🇺🇸 ${label} is shared automatically.`, flags: EPHEMERAL });
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    const reply = (content) => interaction.editReply(content);
    const userId = interaction.user.id;
    const creator = this.store.getCreator(userId, platform);
    const member = await this.member(userId);
    if (!creator || creator.status !== 'approved' || !member?.roles.cache.has(this.config.roleIds[platform])) {
      return reply(`Só criadores ${label} aprovados podem divulgar. Inscreva-se em <#${this.config.applicationChannelId}>.\n🇺🇸 Only approved ${label} creators can share posts.`);
    }
    if (this.store.countRecentPublications(platform, userId, Date.now() - DAY) >= this.config.dailyPostLimit) {
      return reply(`Limite de ${this.config.dailyPostLimit} divulgações de ${label} por dia atingido. Tente amanhã.\n🇺🇸 Daily limit reached.`);
    }
    let parsed = parsePostUrl(platform, interaction.options.getString('link', true));
    if (!parsed.ok) return reply(parsed.message);
    let details = null;
    if (platform === 'tiktok') {
      try {
        details = await this.providers.tiktok.oembed(parsed.url);
      } catch (error) {
        this.log.warn('TikTok oEmbed indisponível:', error);
      }
      if (parsed.short) {
        const canonical = details?.canonicalUrl ? parsePostUrl('tiktok', details.canonicalUrl) : null;
        if (!canonical?.ok) return reply('Não consegui abrir esse link curto. Cole o link completo do vídeo: https://www.tiktok.com/@perfil/video/...');
        parsed = canonical;
      }
    }
    const author = details?.handle || parsed.handle;
    if (author && creator.handle && author !== creator.handle) {
      return reply(`Esse post é do perfil @${author}, mas o seu cadastro é @${creator.handle}. Só é possível divulgar posts do seu próprio perfil.`);
    }
    if (this.store.getPublication(platform, parsed.id)) return reply('Esse post já foi divulgado. / This post was already shared.');
    if (picture && (!String(picture.contentType || '').startsWith('image/') || picture.size > 8 * 1024 * 1024)) {
      return reply('A imagem precisa ser PNG, JPG ou WEBP de até 8 MB.\n🇺🇸 The image must be PNG, JPG or WEBP up to 8 MB.');
    }
    const frame = picture?.url || details?.thumbnailUrl || null;
    const item = {
      kind: 'post', id: parsed.id, url: parsed.url, title: details?.title || null, text: note || null,
      imageUrl: frame, attachImage: Boolean(frame), publishedAt: Date.now(),
    };
    const sent = await this.monitor.announce(creator, item);
    if (!sent) return reply('Não consegui publicar agora. Tente de novo em alguns minutos.');
    await this.record(`📢 ${label}: <@${userId}> divulgou ${parsed.url}`);
    return reply(`✅ Divulgado em <#${this.config.channelIds[platform]}>!\n🇺🇸 Shared!`);
  }

  async registerAccount(platform, link, customName, actorId) {
    const identity = await this.resolveManual(platform, link).catch((error) => {
      this.log.warn(`Consulta ${platform} falhou:`, error);
      return { error: 'Não consegui consultar a plataforma agora. Tente novamente em alguns minutos.' };
    });
    if (identity.error) return identity.error;
    const found = this.store.findAccount(platform, { handle: identity.handle || null, externalId: identity.externalId || null });
    if (found) return `**${found.name}** já está cadastrado.`;
    const name = (customName || '').trim() || identity.name || identity.handle || PLATFORMS[platform].label;
    const account = this.store.addAccount({
      platform, handle: identity.handle || null, externalId: identity.externalId || null, name: name.slice(0, 100),
      profileUrl: identity.url, avatarUrl: identity.avatarUrl || null, addedBy: actorId,
    });
    if (!account) return 'Esse canal já está cadastrado.';
    if (platform === 'twitch') await this.monitor.syncTwitchEvents();
    await this.record(`➕ ${PLATFORMS[platform].label}: canal **${account.name}** cadastrado por <@${actorId}>.`);
    const auto = platform === 'youtube' || platform === 'twitch';
    return auto
      ? `✅ **${account.name}** cadastrado. ${platform === 'twitch' ? 'As lives' : 'Vídeos novos e lives'} saem sozinhos em <#${this.config.channelIds[platform]}>.`
      : `✅ **${account.name}** cadastrado. Para divulgar um post use \`/russy-post\`.`;
  }

  async submitOwnerAccount(interaction, platform) {
    if (!(await this.isOwnerRole(interaction))) return interaction.reply({ content: 'Somente Owners.', flags: EPHEMERAL });
    await interaction.deferReply({ flags: EPHEMERAL });
    const text = (id) => { try { return interaction.fields.getTextInputValue(id).trim(); } catch { return ''; } };
    return interaction.editReply(await this.registerAccount(platform, text('profile_url'), text('name'), interaction.user.id));
  }

  async manageAccounts(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const accounts = this.store.listAccounts();
      const lines = accounts.map((account) => `${PLATFORMS[account.platform].emoji} **${account.name}** • ${account.profile_url}${['youtube', 'twitch'].includes(account.platform) ? ' • automático' : ' • use /russy-post'}`);
      return interaction.reply({ content: lines.length ? lines.join('\n').slice(0, 1900) : 'Nenhum canal cadastrado.', flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
    const platform = interaction.options.getString('platform', true);
    const link = interaction.options.getString('link', true);
    await interaction.deferReply({ flags: EPHEMERAL });
    const reply = (content) => interaction.editReply(content);
    const identity = await this.resolveManual(platform, link).catch((error) => {
      this.log.warn(`Consulta ${platform} falhou:`, error);
      return { error: 'Não consegui consultar a plataforma agora. Tente novamente em alguns minutos.' };
    });
    if (identity.error) return reply(identity.error);
    const found = this.store.findAccount(platform, { handle: identity.handle || null, externalId: identity.externalId || null });
    if (sub === 'remove') {
      if (!found) return reply('Esse canal não está cadastrado.');
      this.store.removeAccount(found.id);
      if (platform === 'twitch') await this.monitor.syncTwitchEvents();
      await this.record(`🗑️ ${PLATFORMS[platform].label}: canal **${found.name}** removido por <@${interaction.user.id}>.`);
      return reply(`🗑️ **${found.name}** removido.`);
    }
    return reply(await this.registerAccount(platform, link, interaction.options.getString('name'), interaction.user.id));
  }

  async ownerPost(interaction) {
    const platform = interaction.options.getString('platform', true);
    const note = (interaction.options.getString('text') || '').trim();
    const target = interaction.options.getUser('member');
    const label = PLATFORMS[platform].label;
    await interaction.deferReply({ flags: EPHEMERAL });
    const reply = (content) => interaction.editReply(content);
    const raw = interaction.options.getString('link', true);
    let parsed;
    let kind = 'post';
    let details = null;
    let recognized = false;
    if (platform === 'instagram' || platform === 'tiktok') {
      parsed = parsePostUrl(platform, raw);
    } else {
      const youtube = platform === 'youtube' ? parseYouTubeLink(raw) : null;
      recognized = Boolean(youtube);
      if (youtube?.type === 'post') {
        parsed = { ok: true, id: youtube.id, url: youtube.url, handle: null };
        kind = 'communityPost';
      } else if (youtube) {
        parsed = { ok: true, id: youtube.id, url: youtube.url, handle: null };
        kind = youtube.type === 'short' ? 'short' : 'post';
        const info = await this.providers.youtube.videoDetails(youtube.id, youtube.url).catch((error) => {
          this.log.warn('Detalhes do vídeo indisponíveis:', error);
          return null;
        });
        if (info) {
          details = { title: info.title, authorName: info.channelName, thumbnailUrl: info.imageUrl };
          if (info.live) kind = 'live';
        }
      } else {
        const check = validateProfileUrl(platform, raw.trim());
        parsed = check.ok ? { ok: true, id: `url:${check.url}`, url: check.url, handle: null } : check;
      }
    }
    if (!recognized && (!parsed.ok || platform === 'twitch' || platform === 'youtube')) {
      const profile = parseProfile(platform, raw);
      if (profile.ok) {
        parsed = { ok: true, id: `profile:${profile.url}`, url: profile.url, handle: profile.handle };
        kind = 'profile';
      } else if (!parsed.ok) {
        return reply(`Link inválido. Use o link de um post/vídeo ou de um perfil do ${label}.`);
      }
    }
    if (platform === 'tiktok') {
      details = await this.providers.tiktok.oembed(parsed.url).catch((error) => {
        this.log.warn('TikTok oEmbed indisponível:', error);
        return null;
      });
      if (parsed.short) {
        const canonical = details?.canonicalUrl ? parsePostUrl('tiktok', details.canonicalUrl) : null;
        if (!canonical?.ok) return reply('Não consegui abrir esse link curto. Cole o link completo do vídeo: https://www.tiktok.com/@perfil/video/...');
        parsed = canonical;
      }
    }
    if (kind !== 'profile' && this.store.getPublication(platform, parsed.id)) return reply('Esse post já foi divulgado.');
    if (kind === 'profile') parsed.id = `${parsed.id}:${Date.now()}`;
    const handle = details?.handle || parsed.handle;
    const account = handle ? this.store.findAccount(platform, { handle }) : null;
    const name = (interaction.options.getString('name') || '').trim() || account?.name || details?.authorName || (handle ? `@${handle}` : label);
    const creator = { platform, user_id: target ? target.id : `owner:${interaction.user.id}`, creator_name: name.slice(0, 100), handle };
    const item = {
      kind, id: parsed.id, url: parsed.url, title: details?.title || null, text: note || null,
      imageUrl: details?.thumbnailUrl || null, attachImage: Boolean(details?.thumbnailUrl), publishedAt: Date.now(),
    };
    if (!(await this.monitor.announce(creator, item))) return reply('Não consegui publicar agora. Confira as permissões do bot no canal e tente de novo.');
    await this.record(`📢 ${label}: <@${interaction.user.id}> divulgou ${parsed.url}`);
    return reply(`✅ Divulgado em <#${this.config.channelIds[platform]}>!`);
  }

  async submitExtraChannel(interaction, platform) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const reply = (content) => interaction.editReply({ content });
    const userId = interaction.user.id;
    const member = await this.member(userId);
    if (!member?.roles.cache.has(this.config.verifiedRoleId)) return reply('🔒 É necessário o cargo Verificado +18. / Verified 18+ role required.');
    if (platform !== 'youtube' || this.store.getCreator(userId, platform)?.status !== 'approved') return reply('Seu primeiro canal precisa estar aprovado antes de adicionar outro. / Your first channel must be approved first.');
    if (this.store.countMemberChannels(userId, platform) >= MAX_YOUTUBE_CHANNELS) return reply(`Limite de ${MAX_YOUTUBE_CHANNELS} canais do YouTube atingido. / Limit of ${MAX_YOUTUBE_CHANNELS} YouTube channels reached.`);
    const text = (id) => { try { return interaction.fields.getTextInputValue(id).trim(); } catch { return ''; } };
    const identity = await this.resolveManual(platform, text('profile_url')).catch((error) => {
      this.log.warn(`Consulta ${platform} falhou:`, error);
      return { error: 'Não consegui consultar a plataforma agora. Tente novamente em alguns minutos.' };
    });
    if (identity.error) return reply(identity.error);
    if (this.store.findConflict(platform, userId, { externalId: identity.externalId, handle: identity.handle }) || this.store.findAccount(platform, { handle: identity.handle, externalId: identity.externalId })) {
      return reply('Esse canal já está cadastrado. Fale com os Owners. / This channel is already registered.');
    }
    const verified = Number.isSafeInteger(identity.followers);
    const followers = verified ? identity.followers : parseCount(text('followers'));
    if (!Number.isSafeInteger(followers)) return reply('Não entendi o número de seguidores. Use por exemplo 1250, 1,2 mil ou 10k.\n🇺🇸 Could not read the follower count. Try 1250, 1.2k or 10k.');
    if (followers < this.config.minimumFollowers) return reply(`São necessários pelo menos ${this.config.minimumFollowers} seguidores. / At least ${this.config.minimumFollowers} followers are required.`);
    const account = this.store.addPendingAccount({
      platform, handle: identity.handle, externalId: identity.externalId, name: identity.name, profileUrl: identity.url, avatarUrl: identity.avatarUrl,
      addedBy: userId, followers, description: text('description') || null,
    });
    if (!account) return reply('Esse canal já está cadastrado. Fale com os Owners. / This channel is already registered.');
    try {
      const channel = await this.channel(this.config.reviewChannelId);
      const sent = await channel.send(channelRequestMessage(account));
      this.store.setAccountReview(account.id, channel.id, sent.id);
    } catch (error) {
      this.log.error('Canal extra não enviado:', error);
      this.store.removeAccount(account.id);
      return reply('Não consegui enviar o pedido à Staff agora. Tente novamente em alguns minutos.');
    }
    return reply(`✅ Canal enviado para aprovação da Staff! Você pode ter até ${MAX_YOUTUBE_CHANNELS} canais do YouTube.\n🇺🇸 Channel sent for Staff approval! You can have up to ${MAX_YOUTUBE_CHANNELS} YouTube channels.`);
  }

  async decideChannelAs(actorId, action, id) {
    const account = this.store.getAccount(Number(id));
    if (!account || account.status !== 'pending') return { text: 'Esse pedido já foi decidido.', account: null };
    if (action === 'approve') {
      const approved = this.store.approveAccount(account.id);
      await this.dm(account.added_by, `✅ Seu canal extra do YouTube **${account.name}** foi aprovado! As novas publicações serão divulgadas automaticamente.\n🇺🇸 Your extra YouTube channel **${account.name}** was approved! New posts will be shared automatically.`);
      await this.record(`✅ YouTube extra: **${account.name}** de <@${account.added_by}> aprovado por <@${actorId}>.`);
      await this.refreshPanel();
      return { text: `Canal ${account.name} aprovado.`, account: approved, status: 'approved' };
    }
    this.store.removeAccount(account.id);
    await this.dm(account.added_by, `❌ Seu canal extra do YouTube **${account.name}** não foi aprovado pela Staff.\n🇺🇸 Your extra YouTube channel **${account.name}** was not approved by the Staff.`);
    await this.record(`❌ YouTube extra: **${account.name}** de <@${account.added_by}> rejeitado por <@${actorId}>.`);
    return { text: `Canal ${account.name} rejeitado.`, account, status: 'rejected' };
  }

  async handleChannelReview(interaction, action, id) {
    if (!(await this.isOwner(interaction))) return interaction.reply({ content: 'Somente a Staff pode decidir.', flags: EPHEMERAL });
    const result = await this.decideChannelAs(interaction.user.id, action, id);
    if (!result.account) return interaction.reply({ content: result.text, flags: EPHEMERAL });
    await interaction.update(channelRequestMessage(result.account, result.status));
    return null;
  }

  async decideChannelFromWeb(actorId, action, id) {
    const before = this.store.getAccount(Number(id));
    const result = await this.decideChannelAs(actorId, action, id);
    if (result.account && before?.review_channel_id && before.review_message_id) {
      try {
        const message = await (await this.channel(before.review_channel_id)).messages.fetch(before.review_message_id);
        await message.edit(channelRequestMessage(result.account, result.status));
      } catch (error) {
        this.log.warn('Mensagem do pedido de canal não atualizada:', error);
      }
    }
    return result.text;
  }

  commentCountOf(message) {
    const label = message.components.flatMap((item) => item.components || []).find((item) => /^Comentar/.test(item.label || ''))?.label || '';
    const match = label.match(/· ([\d.]+)(k|M)?$/);
    if (!match) return null;
    return Math.round(Number(match[1]) * ({ k: 1000, M: 1_000_000 }[match[2]] || 1));
  }

  async refreshYoutubeComments() {
    const provider = this.providers.youtube;
    if (!provider?.hasKey) return;
    const since = Date.now() - this.config.maxPublicationAgeMs;
    const rows = this.store.sql("SELECT publication_id, message_id FROM publications WHERE platform = 'youtube' AND state = 'sent' AND message_id IS NOT NULL AND created_at > ?").all(since)
      .filter((row) => /^[A-Za-z0-9_-]{11}$/.test(row.publication_id));
    if (!rows.length) return;
    const counts = await provider.commentCounts(rows.map((row) => row.publication_id));
    const channel = await this.channel(this.config.channelIds.youtube);
    for (const row of rows) {
      const total = counts.get(row.publication_id);
      if (total === undefined) continue;
      try {
        const message = await channel.messages.fetch(row.message_id);
        if (this.commentCountOf(message) === total) continue;
        const open = message.components.flatMap((item) => item.components || []).filter((item) => item.url).at(-1);
        if (!open) continue;
        const emoji = open.emoji?.id ? { id: open.emoji.id, name: open.emoji.name } : open.emoji?.name;
        await message.edit({ components: [postButtons('youtube', this.store.countPostLikes(message.id), { label: open.label, emoji, url: open.url }, total)] });
      } catch (error) {
        this.log.warn('Contagem de comentários não atualizada:', error);
      }
    }
  }

  async handlePostComment(interaction, platform) {
    const { message } = interaction;
    const open = message.components.flatMap((item) => item.components || []).filter((item) => item.url).at(-1);
    if (!open) return interaction.deferUpdate();
    const options = suggestComments(`${message.id}:${interaction.user.id}:${Date.now()}`, 4);
    const content = [
      '💬 **Comentário pronto / Ready-made comment** — escolha um, copie, edite e cole lá:',
      ...options.flatMap(([pt, en], index) => [`**${index + 1}**`, '```', pt, '```', '```', en, '```']),
      `${PLATFORMS[platform].emoji} ${open.url}`,
    ].join('\n');
    return interaction.reply({ content, flags: EPHEMERAL, allowedMentions: { parse: [] } });
  }

  async handlePostLike(interaction, platform) {
    const { message } = interaction;
    this.store.togglePostLike(message.id, interaction.user.id);
    const open = message.components.flatMap((item) => item.components || []).filter((item) => item.url).at(-1);
    if (!open) return interaction.deferUpdate();
    const emoji = open.emoji?.id ? { id: open.emoji.id, name: open.emoji.name } : open.emoji?.name;
    return interaction.update({ components: [postButtons(platform, this.store.countPostLikes(message.id), { label: open.label, emoji, url: open.url }, this.commentCountOf(message))] });
  }

  async handleStaffButton(interaction, action) {
    if (!(await this.isOwner(interaction))) return interaction.reply({ content: 'Somente Owners e Mods podem usar este painel.', flags: EPHEMERAL });
    if (action === 'lookup') return interaction.reply({ ...memberPicker(), flags: EPHEMERAL });
    const status = action === 'approved' ? 'approved' : 'pending';
    const title = status === 'approved' ? '✅ Aprovados' : '📋 Pendentes';
    return interaction.reply({ ...creatorPicker(this.store.listCreators({ status }), title), flags: EPHEMERAL });
  }

  async handleStaffSelect(interaction, kind) {
    if (!(await this.isOwner(interaction))) return interaction.reply({ content: 'Somente Owners e Mods podem usar este painel.', flags: EPHEMERAL });
    const value = interaction.values?.[0] || '';
    if (kind === 'staff-user') {
      return interaction.reply({ ...creatorPicker(this.store.listCreatorsOf(value), `Cadastros de <@${value}>`), allowedMentions: { parse: [] }, flags: EPHEMERAL });
    }
    const [platform, userId] = value.split(':');
    const creator = PLATFORMS[platform] ? this.store.getCreator(userId, platform) : null;
    if (!creator) return interaction.reply({ content: 'Cadastro não encontrado.', flags: EPHEMERAL });
    return interaction.reply({ ...this.review(creator), flags: EPHEMERAL });
  }

  statusText() {
    const { config, providers, oauth } = this;
    const counts = this.store.countByStatus();
    const sum = (platform, field, value) => counts.filter((row) => row.platform === platform && row[field] === value).reduce((total, row) => total + Number(row.total), 0);
    const lines = ['Russy V11 online ✅', `Instagram: ${this.isManual('instagram') ? 'modo manual (/share)' : 'automático'} | TikTok: ${this.isManual('tiktok') ? 'modo manual (/share)' : 'automático'}`, config.publicUrl ? `Callbacks: ${config.publicUrl}` : '⚠️ PUBLIC_BASE_URL ausente: conexões OAuth desativadas.'];
    for (const platform of Object.keys(PLATFORMS)) {
      const provider = providers[platform];
      const credentials = provider.credentials ? 'credenciais ok' : 'SEM credenciais';
      const connect = PLATFORMS[platform].needsAuthorization ? (oauth.available(platform) ? 'conexão disponível' : 'conexão indisponível') : '';
      lines.push(`${PLATFORMS[platform].emoji} ${PLATFORMS[platform].label}: ${credentials}${connect ? `, ${connect}` : ''} | aprovados ${sum(platform, 'status', 'approved')} | pendentes ${sum(platform, 'status', 'pending')} | monitorando ${sum(platform, 'monitoring', 'active')} | reconectar ${sum(platform, 'monitoring', 'needs_authorization')}`);
    }
    for (const platform of ['youtube', 'twitch']) {
      const info = this.monitor?.stats?.[platform];
      const when = info?.at ? `última checagem ${Math.round((Date.now() - info.at) / 60000)} min atrás` : 'ainda não checou';
      lines.push(`🔎 ${PLATFORMS[platform].label}: ${when} | canais vigiados ${info?.watching ?? 0} | anúncios enviados ${info?.announced ?? 0} | erros ${info?.errors ?? 0}${info?.lastError ? ` (${info.lastError})` : ''}`);
    }
    for (const extra of this.extraStatus) {
      try {
        lines.push(extra());
      } catch (error) {
        this.log.warn('Status extra:', error);
      }
    }
    lines.push(config.encryptionKey ? '🔐 Criptografia de tokens ativa.' : '⚠️ TOKEN_ENCRYPTION_KEY ausente: Instagram e TikTok desativados.');
    return lines.join('\n');
  }

  async checkMembership() {
    const guild = this.client.guilds.cache.get(this.config.guildId);
    const rows = this.store.sql("SELECT * FROM creators WHERE status = 'approved' AND monitoring IN ('active','member_left','needs_authorization')").all();
    for (const creator of rows) {
      let member = null;
      try {
        member = await guild.members.fetch(creator.user_id);
      } catch (error) {
        if (error.code !== 10007) {
          this.log.warn('Verificação de membro adiada:', error);
          continue;
        }
      }
      if (!member && creator.monitoring !== 'member_left') this.store.saveCreator(creator.user_id, creator.platform, { monitoring: 'member_left' });
      if (member && creator.monitoring === 'member_left') {
        await member.roles.add(this.config.roleIds[creator.platform], 'RUSS: criador aprovado retornou').catch((error) => this.log.warn('Cargo não restaurado:', error));
        const needsLink = this.isAuto(creator.platform) && creator.auth_state !== 'active';
        this.store.saveCreator(creator.user_id, creator.platform, { monitoring: needsLink ? 'needs_authorization' : 'active', monitor_since: Date.now() });
      }
    }
  }

  panelStats() {
    const counts = {};
    for (const row of this.store.sql("SELECT platform, COUNT(*) AS total FROM creators WHERE status = 'approved' GROUP BY platform").all()) counts[row.platform] = row.total;
    for (const row of this.store.sql("SELECT platform, COUNT(*) AS total FROM accounts WHERE status = 'approved' GROUP BY platform").all()) counts[row.platform] = (counts[row.platform] || 0) + row.total;
    return { counts, updatedAt: Date.now() };
  }

  async refreshPanel() {
    const messageId = this.store.getMeta('panel_message_id');
    const channelId = this.store.getMeta('panel_channel_id');
    if (!messageId || !channelId) return;
    try {
      const channel = await this.channel(channelId);
      await (await channel.messages.fetch(messageId)).edit(buildInfluencerPanel(this.config.channelIds, this.panelStats()));
    } catch (error) {
      this.log.warn('Painel não atualizado:', error);
    }
  }

  async maintenance() {
    for (const creator of this.store.staleDetails(Date.now() - DAY)) {
      await this.accounts.discard(creator.user_id, creator.platform);
      this.store.deleteCreator(creator.user_id, creator.platform);
      this.log.info(`Inscrição incompleta expirada (${creator.platform}).`);
    }
    this.store.prune();
    for (const platform of ['instagram', 'tiktok'].filter((item) => this.isManual(item))) {
      this.store.sql("UPDATE creators SET monitoring = 'active' WHERE platform = ? AND status = 'approved' AND monitoring = 'needs_authorization'").run(platform);
    }
    await this.checkMembership();
    await this.refreshPanel();
    await this.refreshYoutubeComments().catch((error) => this.log.warn('Comentários do YouTube:', error));
    for (const row of this.store.sql("SELECT user_id, platform FROM creators WHERE status = 'approved' AND monitoring = 'active' AND auth_state = 'active'").all().filter((item) => !this.isManual(item.platform))) {
      try {
        await this.accounts.valid(row.user_id, row.platform);
      } catch (error) {
        if (error.name === 'AuthorizationLostError') await this.authorizationLost(row, error.state);
        else this.log.warn('Renovação de autorização falhou:', error);
      }
    }
  }

  async onInteraction(interaction) {
    try {
      if (!interaction.guild || interaction.guildId !== this.config.guildId) return;
      if (interaction.isChatInputCommand()) return await this.handleCommand(interaction);
      const [kind, a, b, c] = String(interaction.customId || '').split(':');
      if (interaction.isButton()) {
        if (kind === 'like' && PLATFORMS[a]) return await this.handleLike(interaction, a, b);
        if (kind === 'apply' && PLATFORMS[a]) return await this.startApplication(interaction, a);
        if (kind === 'review' && PLATFORMS[b]) return await this.handleReviewButton(interaction, a, b, c);
        if (kind === 'staff') return await this.handleStaffButton(interaction, a);
        if (kind === 'chan' && b) return await this.handleChannelReview(interaction, a, b);
        if (kind === 'plike' && PLATFORMS[a]) return await this.handlePostLike(interaction, a);
        if (kind === 'pcomment' && PLATFORMS[a]) return await this.handlePostComment(interaction, a);
      }
      if ((interaction.isStringSelectMenu?.() && kind === 'staff-pick') || (interaction.isUserSelectMenu?.() && kind === 'staff-user')) {
        return await this.handleStaffSelect(interaction, kind);
      }
      if (interaction.isModalSubmit()) {
        if (kind === 'application-modal' && PLATFORMS[a]) return await this.submitApplication(interaction, a);
        if (kind === 'extra-modal' && PLATFORMS[a]) return await this.submitExtraChannel(interaction, a);
        if (kind === 'owner-modal' && PLATFORMS[a]) return await this.submitOwnerAccount(interaction, a);
        if (kind === 'reason-modal' && PLATFORMS[b]) return await this.handleReasonModal(interaction, a, b, c);
      }
    } catch (error) {
      this.log.error('Erro ao processar interação:', error);
      const reply = { content: 'Ocorreu um erro ao processar essa ação. Tente novamente.', flags: EPHEMERAL };
      await (interaction.deferred || interaction.replied ? interaction.followUp(reply) : interaction.reply(reply)).catch(() => {});
    }
  }

  attach() {
    this.client.on(Events.InteractionCreate, (interaction) => this.onInteraction(interaction));
  }
}

module.exports = { App, DECISIONS, ApiError };
