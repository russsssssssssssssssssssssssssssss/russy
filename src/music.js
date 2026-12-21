const path = require('node:path');
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const GOLD = 0xD4AF37;
const BANNER = { name: 'russ-notificacoes.jpg', path: path.join(__dirname, '..', 'assets', 'banner-notif.jpg') };
const TICK_MS = 60_000;
const CONCURRENCY = 4;
const ENRICH_CHUNK = 8;
const PAUSE_MS = 1500;
const BATCH_SIZE = 10;
const MAX_ROUNDS = 10;
const MAX_PER_ARTIST = 2;

const GENRES = {
  jazz: { label: 'Jazz', names: ['jazz'], tags: ['jazz'], playlists: ['jazz'], spotify: 'jazz' },
  classical: { label: 'Música clássica / Classical', names: ['classic', 'classica', 'classical', 'erudit'], tags: ['classical'], playlists: ['classical music'], spotify: 'classical' },
  instrumental: { label: 'Instrumental', names: ['instrumental'], tags: ['instrumental'], playlists: ['instrumental music'], spotify: null },
  bossa: { label: 'Bossa Nova', names: ['bossa'], tags: ['bossa nova'], playlists: ['bossa nova'], spotify: 'bossa nova' },
  blues: { label: 'Blues', names: ['blues'], tags: ['blues'], playlists: ['blues'], spotify: 'blues' },
  soul: { label: 'Soul', names: ['soul'], tags: ['soul'], playlists: ['soul'], spotify: 'soul' },
  pop: { label: 'Pop', names: ['pop'], tags: ['pop'], playlists: ['pop hits'], spotify: 'pop' },
  indie: { label: 'Indie', names: ['indie'], tags: ['indie'], playlists: ['indie'], spotify: 'indie' },
  rock: { label: 'Rock', names: ['rock'], tags: ['rock'], playlists: ['rock'], spotify: 'rock' },
  metal: { label: 'Metal', names: ['metal'], tags: ['metal'], playlists: ['metal'], spotify: 'metal' },
  phonk: { label: 'Phonk', names: ['phonk'], tags: ['phonk'], playlists: ['phonk'], spotify: 'phonk' },
  funk: { label: 'Funk', names: ['funk'], tags: ['funk carioca', 'funk'], playlists: ['funk brasil', 'funk'], spotify: 'funk' },
  rap: { label: 'Rap / Trap', names: ['rap', 'trap', 'hiphop'], tags: ['rap', 'trap', 'hip-hop'], playlists: ['rap', 'trap'], spotify: 'hip hop' },
  latin: { label: 'Latin', names: ['latin', 'latino', 'latina'], tags: ['latin'], playlists: ['latin music'], spotify: 'latin' },
  mpb: { label: 'MPB', names: ['mpb'], tags: ['mpb'], playlists: ['mpb'], spotify: 'mpb' },
  samba: { label: 'Samba', names: ['samba'], tags: ['samba'], playlists: ['samba'], spotify: 'samba' },
  gospel: { label: 'Gospel e Louvor / Worship', names: ['gospel', 'louvor', 'worship', 'cristao', 'gospel'], tags: ['gospel', 'louvor', 'worship', 'christian', 'gospel brasileiro'], playlists: ['gospel', 'louvor', 'worship', 'louvores', 'christian music'], spotify: 'gospel' },
  country: { label: 'Country e Sertanejo', names: ['country', 'sertanej', 'sertaneja', 'modao'], tags: ['sertanejo raiz', 'sertanejo raiz', 'sertanejo raiz', 'musica caipira', 'moda de viola', 'sertanejo', 'sertanejo universitario', 'country', 'country'], playlists: ['sertanejo raiz', 'sertanejo raiz', 'sertanejo raiz', 'modao sertanejo', 'moda de viola', 'sertanejo', 'sertanejo universitario', 'sertanejo universitario', 'country americano', 'country'], spotify: 'sertanejo' },
  pagode: { label: 'Pagode', names: ['pagode'], tags: ['pagode'], playlists: ['pagode'], spotify: 'pagode' },
};

const plain = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const clip = (value, size) => (String(value).length > size ? `${String(value).slice(0, size - 1)}…` : String(value));

function detectGenres(channelName) {
  const tokens = plain(channelName).split(/[^a-z0-9]+/).filter(Boolean);
  const found = [];
  for (const [key, genre] of Object.entries(GENRES)) {
    if (genre.names.some((name) => tokens.some((token) => (name.length <= 4 ? token === name : token.startsWith(name))))) found.push(key);
  }
  return found;
}

function trackKey(title, artist) {
  const cleanTitle = plain(title).replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s*-\s*(remaster|remastered|live|ao vivo|version|radio edit).*$/i, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  const first = plain(artist).split(/,|&| feat\.? | ft\.? | x /)[0].replace(/[^a-z0-9]+/g, ' ').trim();
  return `${first}|${cleanTitle}`;
}

function parseOverrides(list) {
  const map = new Map();
  for (const entry of list) {
    const [id, genres] = entry.split(':');
    const keys = String(genres || '').split('+').map((item) => item.trim().toLowerCase()).filter((item) => GENRES[item]);
    if (/^\d{5,25}$/.test(id || '') && keys.length) map.set(id, keys);
  }
  return map;
}

function createMusic({ client, config, store, providers, isStaff, logs = null, log, now = Date.now, random = Math.random, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const settings = config.music;
  const overrides = parseOverrides(settings.overrides);
  let busy = false;
  let timer = null;
  let lastReport = { at: 0, channels: [] };

  const pick = (list) => list[Math.floor(random() * list.length)];
  const shuffle = (list) => list.map((item) => [random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);

  async function resolveChannels() {
    const resolved = [];
    const skipped = [];
    const listed = [];
    for (const id of settings.channelIds) {
      const channel = await client.channels.fetch(id).catch(() => null);
      if (!channel?.send || channel.guildId !== config.guildId) {
        skipped.push({ id, why: 'canal não encontrado ou fora do servidor configurado' });
        continue;
      }
      const genres = overrides.get(id) || detectGenres(channel.name);
      listed.push({ id, name: channel.name, genres });
      if (!genres.length) skipped.push({ id, name: channel.name, why: 'gênero não reconhecido pelo nome; use MUSIC_GENRE_OVERRIDES' });
      else resolved.push({ id, name: channel.name, genres, channel });
    }
    lastReport = { at: now(), channels: resolved.map((item) => ({ id: item.id, name: item.name, genres: item.genres })), skipped };
    return { resolved, skipped, listed };
  }

  async function candidates(genreKey) {
    const genre = GENRES[genreKey];
    const jobs = [];
    if (providers.lastfm.enabled) jobs.push(providers.lastfm.topTracks(pick(genre.tags), 1 + Math.floor(random() * 5)));
    jobs.push(providers.deezer.playlistTracks(pick(genre.playlists), random));
    if (providers.spotify.enabled && genre.spotify) jobs.push(providers.spotify.byGenre(genre.spotify, Math.floor(random() * 5) * 10));
    const settled = await Promise.allSettled(jobs);
    const list = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') list.push(...result.value);
      else log.warn('Música: fonte indisponível:', result.reason);
    }
    return shuffle(list);
  }

  async function enrich(track) {
    const merged = { ...track, links: { ...track.links } };
    const attempts = [];
    if (providers.spotify.enabled && !merged.links.spotify) attempts.push(providers.spotify.findTrack(merged.title, merged.artist));
    if (!merged.links.deezer) attempts.push(providers.deezer.findTrack(merged.title, merged.artist));
    for (const result of await Promise.allSettled(attempts)) {
      if (result.status === 'rejected') {
        log.warn('Música: busca complementar falhou:', result.reason);
        continue;
      }
      const found = result.value;
      if (!found) continue;
      Object.assign(merged.links, Object.fromEntries(Object.entries(found.links).filter(([, url]) => url)));
      merged.album = merged.album || found.album;
      merged.image = merged.image || found.image;
      if (merged.explicit === null || merged.explicit === undefined) merged.explicit = found.explicit;
      else if (found.explicit === true) merged.explicit = true;
    }
    return merged;
  }

  async function collect(entry, genreKey, need) {
    const picked = [];
    const keys = new Set();
    const perArtist = new Map();
    let rounds = 0;
    while (picked.length < need && rounds < MAX_ROUNDS) {
      rounds += 1;
      let list;
      try {
        list = await candidates(genreKey);
      } catch (error) {
        log.warn('Música: candidatos indisponíveis:', error);
        break;
      }
      if (!list.length) break;
      const fresh = [];
      for (const raw of list) {
        if (!raw.title || !raw.artist) continue;
        const key = trackKey(raw.title, raw.artist);
        if (keys.has(key) || store.musicSeen(entry.id, key)) continue;
        fresh.push({ raw, key });
      }
      for (let start = 0; start < fresh.length && picked.length < need; start += ENRICH_CHUNK) {
        const chunk = fresh.slice(start, start + ENRICH_CHUNK);
        const enriched = await Promise.all(chunk.map((item) => enrich(item.raw).catch(() => null)));
        for (let index = 0; index < chunk.length; index += 1) {
          if (picked.length >= need) break;
          const track = enriched[index];
          const { key } = chunk[index];
          const artist = plain(chunk[index].raw.artist).split(',')[0].trim().toLowerCase();
          if (!track || keys.has(key) || (perArtist.get(artist) || 0) >= MAX_PER_ARTIST) continue;
          if (!settings.allowExplicit && track.explicit !== false) continue;
          if (!track.links.spotify && !track.links.deezer && !track.links.lastfm) continue;
          keys.add(key);
          perArtist.set(artist, (perArtist.get(artist) || 0) + 1);
          picked.push({ ...track, key, genreKey });
        }
      }
    }
    return picked;
  }

  function messageFor(genreKeys, tracks, ids = []) {
    const labels = [...new Set(genreKeys.map((key) => GENRES[key].label))].join(' + ');
    const lines = tracks.map((track, index) => {
      const query = encodeURIComponent(`${track.title} ${track.artist}`);
      const links = [];
      if (track.links.spotify) links.push(`[Spotify](${track.links.spotify})`);
      if (track.links.deezer) links.push(`[Deezer](${track.links.deezer})`);
      if (track.links.lastfm) links.push(`[Last.fm](${track.links.lastfm})`);
      links.push(`[YouTube](${track.links.youtube || `https://www.youtube.com/results?search_query=${query}`})`);
      return `**${index + 1}. ${clip(track.title, 90)}**${track.artist ? ` — ${clip(track.artist, 70)}` : ''}\n${links.join(' · ')}`;
    });
    const sources = [...new Set(tracks.flatMap((track) => [track.source, ...Object.keys(track.links).map((name) => ({ spotify: 'Spotify', deezer: 'Deezer', lastfm: 'Last.fm', youtube: 'YouTube' })[name])]).filter(Boolean))];
    const embed = new EmbedBuilder().setColor(GOLD)
      .setTitle('RUSS │ DESCOBERTA MUSICAL / MUSIC DISCOVERY')
      .setDescription([
        `Sugestões de **${labels}** para a comunidade. Toque em Curtir se gostou da lista.`,
        `**${labels}** picks for the community. Tap Like if you enjoyed the list.`,
        '',
        ...lines,
        '',
        'Curtidas: **0**',
      ].join('\n'))
      .setFooter({ text: `Fontes / Sources: ${sources.join(' • ')}` });
    const image = tracks.find((track) => track.image)?.image;
    if (image) embed.setThumbnail(image);
    const components = ids.length ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`music:like:${ids[0]}`).setStyle(ButtonStyle.Secondary).setEmoji('💛').setLabel('Curtir / Like'))] : [];
    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  function mentionsFor(entry) {
    const users = store.musicSubs(entry.id);
    const chunks = [];
    for (let start = 0; start < users.length; start += 80) chunks.push(users.slice(start, start + 80));
    return { chunks, role: settings.pingRoleId || null };
  }

  async function deliver(entry, batch, { ping = false } = {}) {
    const stored = [];
    for (const track of batch) {
      const added = store.addMusic({ channelId: entry.id, genre: track.genreKey, trackKey: track.key, title: track.title, artist: track.artist || '', source: track.source, messageId: null });
      if (added) stored.push({ track, id: store.musicId(entry.id, track.key) });
    }
    if (!stored.length) return [];
    const payload = messageFor(stored.map((item) => item.track.genreKey), stored.map((item) => item.track), stored.map((item) => item.id));
    const mentions = ping ? mentionsFor(entry) : { chunks: [], role: null };
    if (ping && (mentions.chunks.length || mentions.role)) {
      const first = mentions.chunks[0] || [];
      payload.content = [mentions.role ? `<@&${mentions.role}>` : '', ...first.map((id) => `<@${id}>`)].filter(Boolean).join(' ');
      payload.allowedMentions = { users: first, roles: mentions.role ? [mentions.role] : [] };
    }
    let sent;
    try {
      sent = await entry.channel.send(payload);
    } catch (error) {
      store.deleteMusic(stored.map((item) => item.id));
      throw error;
    }
    store.setMusicMessage(stored.map((item) => item.id), sent.id);
    for (const chunk of mentions.chunks.slice(1)) {
      await pause(PAUSE_MS);
      await entry.channel.send({ content: chunk.map((id) => `<@${id}>`).join(' '), allowedMentions: { users: chunk } }).catch((error) => log.warn('Música: aviso aos inscritos falhou:', error));
    }
    return stored.map((item) => item.track);
  }

  async function recommend(entry) {
    const total = settings.perChannel;
    const rotation = store.musicCount(entry.id);
    const order = entry.genres.map((_, index) => entry.genres[(rotation + index) % entry.genres.length]);
    const share = Math.ceil(total / order.length);
    const groups = [];
    for (const genreKey of order) groups.push(await collect(entry, genreKey, share));
    const mixed = [];
    for (let index = 0; index < share; index += 1) for (const group of groups) if (group[index]) mixed.push(group[index]);
    const tracks = mixed.slice(0, total);
    const posted = [];
    for (let start = 0; start < tracks.length; start += BATCH_SIZE) {
      if (start) await pause(PAUSE_MS);
      posted.push(...await deliver(entry, tracks.slice(start, start + BATCH_SIZE), { ping: start === 0 }));
    }
    return posted;
  }

  async function cycle({ force = false, channelId = null } = {}) {
    if (busy) return { busy: true, posted: [], failed: [], skipped: [] };
    busy = true;
    const posted = [];
    const failed = [];
    try {
      const { resolved, skipped } = await resolveChannels();
      const queue = resolved.filter((entry) => {
        if (channelId && entry.id !== channelId) return false;
        const last = store.musicLast(entry.id);
        return force || !last || now() - last.posted_at >= settings.intervalMs;
      });
      const work = async () => {
        while (queue.length) {
          const entry = queue.shift();
          try {
            const tracks = await recommend(entry);
            for (const track of tracks) posted.push({ id: entry.id, name: entry.name, genre: track.genreKey, title: track.title, artist: track.artist });
            if (!tracks.length) failed.push({ id: entry.id, name: entry.name, why: 'nenhuma música inédita e adequada encontrada agora' });
            else if (tracks.length < settings.perChannel) failed.push({ id: entry.id, name: entry.name, why: `só ${tracks.length} de ${settings.perChannel} faixas inéditas encontradas` });
          } catch (error) {
            log.warn(`Música: falha em #${entry.name}:`, error);
            failed.push({ id: entry.id, name: entry.name, why: clip(error.message || error, 120) });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, work));
      return { busy: false, posted, failed, skipped };
    } finally {
      busy = false;
    }
  }

  function sourcesText() {
    return [
      `Last.fm: ${providers.lastfm.enabled ? 'chave configurada' : 'sem chave (LASTFM_API_KEY)'}`,
      'Deezer: API pública (sem chave)',
      `Spotify: ${providers.spotify.enabled ? 'credenciais configuradas' : 'sem credenciais (SPOTIFY_CLIENT_ID/SECRET)'}`,
    ].join(' | ');
  }

  async function statusText() {
    const { resolved, skipped } = await resolveChannels();
    const lines = [`**Recomendações musicais** (${settings.enabled ? 'ligadas' : 'desligadas: MUSIC_ENABLED=false'}) a cada ${Math.round(settings.intervalMs / 60_000)} min, até ${settings.perChannel} faixas por canal`, sourcesText()];
    lines.push(`Explícitas: ${settings.allowExplicit ? 'permitidas' : 'bloqueadas (só entram faixas confirmadas como não explícitas)'}`);
    for (const entry of resolved) {
      const last = store.musicLast(entry.id);
      lines.push(`• <#${entry.id}> → ${entry.genres.map((key) => GENRES[key].label).join(' + ')}${last ? ` | última <t:${Math.floor(last.posted_at / 1000)}:R>` : ' | ainda sem postagem'}`);
    }
    for (const item of skipped) lines.push(`⚠️ ${item.id}${item.name ? ` (#${item.name})` : ''}: ${item.why}`);
    return clip(lines.join('\n'), 1950);
  }

  async function memberOf(userId) {
    const guild = await client.guilds.fetch(config.guildId).catch(() => null);
    return guild ? guild.members.fetch(userId).catch(() => null) : null;
  }

  const HIDEABLE = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum]);
  const HIDE_PER_MENU = 25;
  const HIDE_MENUS = 3;

  async function hideableChannels() {
    const { listed } = await resolveChannels();
    const guild = await client.guilds.fetch(config.guildId).catch(() => null);
    const excluded = new Set([config.punish?.jailChannelId, settings.panelChannelId, ...(config.punish?.muteAllowChannelIds || [])].filter(Boolean));
    const viewers = [settings.memberRoleId, ...settings.panelVerifiedRoleIds, guild?.id].map((id) => guild?.roles?.cache?.get?.(id)).filter(Boolean);
    const rows = new Map();
    for (const channel of guild?.channels?.cache?.values?.() || []) {
      if (!HIDEABLE.has(channel.type) || excluded.has(channel.id)) continue;
      const visible = viewers.length && channel.permissionsFor ? viewers.some((role) => Boolean(channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel))) : true;
      if (!visible) continue;
      rows.set(channel.id, { id: channel.id, type: channel.type, name: channel.name, category: channel.parent?.name || 'Sem categoria', order: [channel.parent?.rawPosition ?? -1, channel.rawPosition ?? 0] });
    }
    for (const entry of listed) {
      if (!rows.has(entry.id) && !excluded.has(entry.id)) rows.set(entry.id, { id: entry.id, name: entry.name, category: 'Música', order: [1e9, 0] });
    }
    return [...rows.values()].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.name.localeCompare(b.name));
  }

  async function panelPayload() {
    const { listed } = await resolveChannels();
    if (!listed.length) return null;
    const embed = new EmbedBuilder().setColor(GOLD)
      .setDescription([
        '## Notificações · Notifications',
        'Escolha como o RUSS avisa você quando sai música nova. Vale só para você.',
        '-# Choose how RUSS alerts you when new music is posted. It only affects you.',
        '',
        '\u200b',
      ].join('\n'))
      .addFields(
        { name: 'Ativar tudo · Turn all on', value: 'Você é marcado (@) em **todos** os canais de música e recebe a notificação do Discord na hora.\n-# You get @mentioned in **every** music channel and notified right away.\n\u200b' },
        { name: 'Desativar tudo · Turn all off', value: 'Você deixa de ser marcado em qualquer canal. As músicas continuam aparecendo, só não notificam.\n-# No mentions anywhere. Songs still appear, they just will not notify you.\n\u200b' },
        { name: 'Bom saber · Good to know', value: 'O bot posta a cada 10 minutos em cada canal. Com tudo ativado, você pode receber muitas notificações.\n-# The bot posts every 10 minutes per channel, so expect plenty of notifications with everything on.\n\u200b' },
      )
      .setImage(`attachment://${BANNER.name}`)
      .setFooter({ text: 'Só para quem tem o cargo Membro · Member role only  •  Você recebe uma confirmação só sua · Private confirmation' });
    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('music:panel:on').setStyle(ButtonStyle.Success).setEmoji('🔔').setLabel('Ativar tudo / Turn all on'),
      new ButtonBuilder().setCustomId('music:panel:off').setStyle(ButtonStyle.Danger).setEmoji('🔕').setLabel('Desativar tudo / Turn all off'),
    );
    return { embeds: [embed], components: [buttons], files: [new AttachmentBuilder(BANNER.path, { name: BANNER.name })], allowedMentions: { parse: [] } };
  }

  async function hideSummary() {
    const rows = await hideableChannels();
    const count = (...types) => rows.filter((row) => types.includes(row.type)).length;
    const shown = Math.min(rows.length, HIDE_MENUS * HIDE_PER_MENU);
    return `\nCanais para esconder: ${shown} de ${rows.length} (texto ${count(ChannelType.GuildText, ChannelType.GuildAnnouncement)}, voz ${count(ChannelType.GuildVoice)}, palco ${count(ChannelType.GuildStageVoice)}, fórum ${count(ChannelType.GuildForum)}).${rows.length > shown ? ` Passa do limite de ${HIDE_MENUS * HIDE_PER_MENU}: ${rows.length - shown} ficaram de fora.` : ''}`;
  }

  async function publishPanel(channelId) {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) return 'Canal do painel não encontrado neste servidor.';
    const payload = await panelPayload();
    if (!payload) return 'Nenhum canal de música reconhecido para listar no painel.';
    const key = `music_panel:${channel.id}`;
    const knownId = store.getMeta(key);
    const known = knownId && channel.messages?.fetch ? await channel.messages.fetch(knownId).catch(() => null) : null;
    if (known) {
      await known.edit({ ...payload, attachments: [] });
      return `Painel atualizado em <#${channel.id}>.`;
    }
    const sent = await channel.send(payload);
    store.setMeta(key, sent.id);
    return `Painel publicado em <#${channel.id}>.`;
  }

  const channelNames = (ids, resolved) => ids.map((id) => `<#${id}>`).join(', ') || 'nenhum';

  async function applySubs(interaction, wanted) {
    const member = await memberOf(interaction.user.id);
    if (!member || !member.roles.cache.has(settings.memberRoleId)) return interaction.reply({ content: 'Só quem tem o cargo Membro pode escolher. / Only members with the Member role can choose.', flags: EPHEMERAL });
    const { listed } = await resolveChannels();
    const scope = listed.map((entry) => entry.id);
    const chosen = wanted.filter((id) => scope.includes(id));
    store.musicSetSubs(interaction.user.id, chosen, scope);
    await logs?.notice({
      title: chosen.length ? 'Notificações musicais atualizadas' : 'Notificações musicais desativadas',
      description: `<@${interaction.user.id}> (\`${interaction.user.id}\`)\nCargo Membro: ✅ <@&${settings.memberRoleId}>\nCanais: ${channelNames(chosen)}`,
    }).catch((error) => log.warn('Música: log de notificações falhou:', error));
    return interaction.reply({
      content: chosen.length ? `Você será marcado em: ${channelNames(chosen)}\nYou will be mentioned in the channels above.` : 'Você não será marcado em nenhum canal de música.\nYou will not be mentioned in any music channel.',
      flags: EPHEMERAL, allowedMentions: { parse: [] },
    });
  }

  async function onLike(interaction) {
    const id = Number(interaction.customId.split(':')[2]);
    const result = Number.isInteger(id) ? store.musicToggleBatchLike(id, interaction.user.id) : null;
    if (!result) return interaction.reply({ content: 'Essa lista não está mais no registro.', flags: EPHEMERAL });
    const base = interaction.message.embeds?.[0];
    if (!base) return interaction.deferUpdate();
    const embed = EmbedBuilder.from(base);
    const description = String(base.description || '').replace(/Curtidas: \*\*\d+\*\*$/, `Curtidas: **${result.count}**`);
    embed.setDescription(description);
    return interaction.update({ embeds: [embed], components: interaction.message.components });
  }

  async function onComponent(interaction) {
    if (interaction.guildId !== config.guildId) return;
    const id = String(interaction.customId || '');
    if (interaction.isButton?.() && id.startsWith('music:like:')) return onLike(interaction);
    if (interaction.isStringSelectMenu?.() && id === 'music:panel:select') return applySubs(interaction, interaction.values || []);
    if (interaction.isStringSelectMenu?.() && /^music:panel:hide(:\d+)?$/.test(id)) return applyHidden(interaction, interaction.values || [], Number(id.split(':')[3] || 0));
    if (interaction.isButton?.() && id === 'music:panel:off') return applySubs(interaction, []);
    if (interaction.isButton?.() && id === 'music:panel:on') return applySubs(interaction, (await resolveChannels()).listed.map((entry) => entry.id));
    if (interaction.isButton?.() && id === 'music:panel:mine') {
      const mine = store.musicSubsOf(interaction.user.id);
      return interaction.reply({ content: mine.length ? `Você é marcado em: ${channelNames(mine)}` : 'Você não escolheu nenhum canal ainda.', flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
    return undefined;
  }

  async function applyHidden(interaction, wanted, page = 0) {
    const member = await memberOf(interaction.user.id);
    const isMember = Boolean(member?.roles.cache.has(settings.memberRoleId));
    const isVerified = !settings.panelVerifiedRoleIds.length || settings.panelVerifiedRoleIds.some((id) => member?.roles.cache.has(id));
    if (!isMember || !isVerified) return interaction.reply({ content: 'Para esconder canais é preciso ter o cargo Membro e ser Verificado (+18 ou -18). / Hiding channels needs the Member role and Verified (18+ or under 18).', flags: EPHEMERAL });
    const all = await hideableChannels();
    const scope = all.slice(page * HIDE_PER_MENU, (page + 1) * HIDE_PER_MENU);
    const hidden = [];
    const failed = [];
    for (const entry of scope) {
      const channel = await client.channels.fetch(entry.id).catch(() => null);
      const overwrites = channel?.permissionOverwrites;
      if (!overwrites?.edit) { failed.push(entry.id); continue; }
      const hide = wanted.includes(entry.id);
      try {
        const current = overwrites.cache?.get(interaction.user.id);
        const isHiddenNow = Boolean(current?.deny?.has?.(PermissionFlagsBits.ViewChannel));
        if (hide && !isHiddenNow) await overwrites.edit(interaction.user.id, { ViewChannel: false }, { reason: 'Escolha do membro no painel de canais' });
        if (!hide && isHiddenNow) await overwrites.edit(interaction.user.id, { ViewChannel: null }, { reason: 'Escolha do membro no painel de canais' });
        if (hide) hidden.push(entry.id);
      } catch (error) {
        log.warn(`Painel: não consegui ajustar a visibilidade de ${entry.id}:`, error);
        failed.push(entry.id);
      }
    }
    if (hidden.length) {
      const { listed } = await resolveChannels();
      const keep = store.musicSubsOf(interaction.user.id).filter((id) => !hidden.includes(id));
      store.musicSetSubs(interaction.user.id, keep, listed.map((entry) => entry.id));
    }
    await logs?.notice({
      title: hidden.length ? 'Canais escondidos por membro' : 'Canais visíveis para membro',
      description: `<@${interaction.user.id}> (\`${interaction.user.id}\`)\nCargo Membro: <@&${settings.memberRoleId}>\nEscondidos nesta lista: ${channelNames(hidden)}`,
    }).catch((error) => log.warn('Painel: log de visibilidade falhou:', error));
    const lines = [hidden.length ? `Escondidos para você: ${channelNames(hidden)}. / Hidden for you.` : 'Nenhum canal desta lista escondido; todos visíveis para você. / No channel from this list hidden.'];
    if (failed.length) lines.push(`Não consegui ajustar: ${channelNames(failed)}. O bot precisa de Gerenciar Cargos e acesso a esses canais.`);
    return interaction.reply({ content: lines.join('\n'), flags: EPHEMERAL, allowedMentions: { parse: [] } });
  }

  async function canShare(userId) {
    const guild = await client.guilds.fetch(config.guildId).catch(() => null);
    const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
    return Boolean(member && settings.shareRoleIds.some((id) => member.roles.cache.has(id)));
  }

  async function share(userId, rawUrl, channelId) {
    if (!(await canShare(userId))) return 'Somente Creators, Secretariat e o cargo autorizado podem enviar músicas.';
    const { resolved } = await resolveChannels();
    const entry = resolved.find((item) => item.id === channelId);
    if (!entry) return 'Use este comando em um canal de música ou escolha o canal na opção `canal`.';
    let found;
    try {
      found = await providers.describeLink(rawUrl);
    } catch (error) {
      log.warn('Música: link não pôde ser lido:', error);
      return `Não consegui ler esse link agora: ${clip(error.message || error, 150)}`;
    }
    if (!found) return 'Link não reconhecido. Aceito: faixa do Spotify, faixa do Deezer, YouTube / YouTube Music (https).';
    const genreKey = entry.genres[0];
    const track = { ...found, artist: found.artist || '', genreKey, key: trackKey(found.title, found.artist || '') };
    const delivered = await deliver(entry, [track], { ping: true });
    if (!delivered.length) return 'Essa faixa já foi postada neste canal.';
    return `Postado em <#${entry.id}>: ${clip(track.title, 80)}`;
  }

  async function onShare(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      const target = interaction.options.getChannel('channel');
      const reply = await share(interaction.user.id, interaction.options.getString('link', true), target?.id || interaction.channelId);
      return await interaction.editReply({ content: reply, allowedMentions: { parse: [] } });
    } catch (error) {
      log.error('Música:', error);
      return interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
  }

  async function onCommand(interaction) {
    if (!interaction.isChatInputCommand() || interaction.guildId !== config.guildId) return;
    if (interaction.commandName === 'music-submit') return onShare(interaction);
    if (interaction.commandName === 'music-panel') {
      await interaction.deferReply({ flags: EPHEMERAL });
      if (!(await isStaff(interaction.user.id))) return interaction.editReply({ content: 'Somente a Staff pode usar isso.' });
      try {
        return await interaction.editReply({ content: await publishPanel(interaction.options.getChannel('channel')?.id || settings.panelChannelId), allowedMentions: { parse: [] } });
      } catch (error) {
        log.error('Música:', error);
        return interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
      }
    }
    if (!['music-status', 'music-recommend'].includes(interaction.commandName)) return;
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!(await isStaff(interaction.user.id))) return interaction.editReply({ content: 'Somente a Staff pode usar isso.' });
    try {
      if (interaction.commandName === 'music-status') return await interaction.editReply({ content: await statusText(), allowedMentions: { parse: [] } });
      const target = interaction.options.getChannel('channel');
      const result = await cycle({ force: true, channelId: target?.id || null });
      if (result.busy) return await interaction.editReply({ content: 'Já existe um ciclo de recomendações em andamento.' });
      const counts = new Map();
      for (const item of result.posted) counts.set(item.id, (counts.get(item.id) || 0) + 1);
      const lines = [`Postadas: ${result.posted.length}.`, ...[...counts].map(([id, total]) => `• <#${id}>: ${total} faixas`)];
      for (const item of result.failed) lines.push(`⚠️ <#${item.id}>: ${item.why}`);
      for (const item of result.skipped) lines.push(`⚠️ ${item.id}: ${item.why}`);
      return await interaction.editReply({ content: clip(lines.join('\n'), 1950), allowedMentions: { parse: [] } });
    } catch (error) {
      log.error('Música:', error);
      return interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
  }

  async function wipeChannel(channel) {
    const botId = client.user?.id;
    let removed = 0;
    let before;
    for (let page = 0; page < 10; page += 1) {
      const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      if (!batch.size) break;
      before = batch.last().id;
      const own = [...batch.values()].filter((message) => message.author?.id === botId);
      const recent = own.filter((message) => now() - message.createdTimestamp < 13 * 86_400_000);
      if (recent.length > 1) removed += (await channel.bulkDelete(recent, true)).size;
      else if (recent.length === 1) { await recent[0].delete(); removed += 1; }
      for (const message of own.filter((item) => !recent.includes(item))) {
        await message.delete().catch(() => null);
        removed += 1;
      }
      if (batch.size < 100) break;
    }
    return removed;
  }

  async function cleanStart() {
    const { resolved } = await resolveChannels();
    let removed = 0;
    for (const entry of resolved) {
      try {
        removed += await wipeChannel(entry.channel);
      } catch (error) {
        log.warn(`Música: limpeza de #${entry.name} falhou:`, error);
      }
    }
    return removed;
  }

  async function start() {
    const wipe = settings.enabled && settings.cleanOnStart;
    const run = () => (settings.enabled ? cycle().catch((error) => log.error('Recomendações musicais:', error)) : undefined);
    if (settings.panelChannelId) await publishPanel(settings.panelChannelId).catch((error) => log.warn('Música: painel de notificações não publicado:', error));
    if (wipe) {
      const removed = await cleanStart().catch((error) => { log.warn('Música: limpeza inicial falhou:', error); return 0; });
      log.info(`Música: ${removed} mensagens antigas do bot removidas dos canais de recomendação.`);
      await (settings.enabled ? cycle({ force: true }).catch((error) => log.error('Recomendações musicais:', error)) : undefined);
    } else await run();
    timer = setInterval(run, TICK_MS);
    timer.unref?.();
  }

  return {
    cycle, cleanStart, share, statusText, onCommand, onComponent, publishPanel, start, stop: () => clearInterval(timer), report: () => lastReport,
    attach: () => client.on(Events.InteractionCreate, (interaction) => {
      const run = interaction.isChatInputCommand?.() ? onCommand(interaction) : onComponent(interaction);
      return run.catch((error) => log.error('Música:', error));
    }),
  };
}

module.exports = { createMusic, detectGenres, trackKey, parseOverrides, GENRES };
