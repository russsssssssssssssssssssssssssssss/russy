const path = require('node:path');
const { AttachmentBuilder, EmbedBuilder, Events, MessageType } = require('discord.js');

const COLOR = 13938487;
const WELCOME_BANNER = { name: 'russ-welcome.jpg', path: path.join(__dirname, '..', 'assets', 'banner-welcome.jpg') };
const SEPARATOR = '────────────────────────';
const FOOTER = 'Todos os direitos reservados. │ All rights reserved. │ ©︎ RUSS';
const BOOST_TYPES = new Set([MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3]);

const TEMPLATES = {
  join: {
    title: '🎷 ENTRADA / JOIN │ RUSS',
    image: 'attachment',
    lines: [
      '🇧🇷 **BEM-VINDO(A) AO RUSS!** 🎷🌙', '',
      '👋 Olá, **${usermention}**! Seja muito bem-vindo(a) à nossa comunidade!', '',
      '🥂 Aqui, a música, as amizades e as boas conversas se encontram.', '',
      '🎶 Explore nossos canais, escolha seus cargos e conheça novas pessoas!', '',
      '✨ Sinta-se em casa! Você agora faz parte da família RUSS.', '',
      SEPARATOR, '',
      '🇺🇸 **WELCOME TO RUSS!** 🎷🌙', '',
      '👋 Hello, **${usermention}**! Welcome to our community!', '',
      '🥂 A place where music, friendships, and great conversations come together.', '',
      '🎶 Explore our channels, choose your roles, and meet new friends!', '',
      '✨ Make yourself at home! You\'re now part of the RUSS family.', '',
      SEPARATOR, '',
      '🎷 **RUSS • THE MUSIC NEVER ENDS.**',
    ],
  },
  dm: {
    title: '🎷 BEM-VINDO(A) / WELCOME │ RUSS',
    image: 'attachment',
    lines: [
      '🇧🇷 **SEJA BEM-VINDO(A) AO RUSS!** 🎷🌙', '',
      '👋 Olá, **${usermention}**! Que bom ter você com a gente.', '',
      '🥂 O RUSS é um lugar onde a música, as amizades e as boas conversas se encontram.', '',
      '🎶 Explore os canais, escolha seus cargos e conheça novas pessoas. Qualquer dúvida, chame a equipe no servidor.', '',
      SEPARATOR, '',
      '🇺🇸 **WELCOME TO RUSS!** 🎷🌙', '',
      '👋 Hello, **${usermention}**! We are glad to have you with us.', '',
      '🥂 RUSS is a place where music, friendships, and great conversations come together.', '',
      '🎶 Explore the channels, choose your roles, and meet new people. If you have any questions, reach out to the staff in the server.', '',
      SEPARATOR, '',
      '🎷 **RUSS • THE MUSIC NEVER ENDS.**',
    ],
  },
  leave: {
    title: '🎷 SAÍDA / EXIT │ RUSS',
    image: 'https://i.ibb.co/Cstcv2vR/35.png',
    lines: [
      '🇧🇷 **DESPEDIDA DO RUSS!** 🎷🌙', '',
      '👋 **${usermention}** acaba de deixar o **RUSS!**', '',
      '🥂 Foi um prazer ter você conosco! Sua presença fez parte da nossa história.', '',
      '💛 Agradecemos pelos momentos compartilhados. As portas estarão sempre abertas!', '',
      '🌙 **Até logo! Que a música acompanhe você!**', '',
      SEPARATOR, '',
      '🇺🇸 **FAREWELL FROM RUSS!** 🎷🌙', '',
      '👋 **${usermention}** has just left **RUSS!**', '',
      '🥂 It was a pleasure having you here! You were part of our story.', '',
      '💛 Thank you for the memories. Our doors will always be open!', '',
      '🌙 **Goodbye for now! May the music always be with you!**', '',
      SEPARATOR, '',
      '🎷 **RUSS • THE MUSIC NEVER ENDS.**',
    ],
  },
  boost: {
    title: '👑 BOOST │ RUSS',
    image: 'https://i.ibb.co/gZHj088b/34.png',
    footer: 'Todos os direitos reservados. │ All rights reserved. │ © RUSS',
    lines: [
      '🇧🇷 **OBRIGADO PELO BOOST!** 👑💎', '',
      '💎 **${usermention}, valeu pelo BOOST!** Agradecemos imensamente por impulsionar o RUSS!', '',
      '🥂 Seu apoio contribui diretamente para o crescimento da nossa comunidade, permitindo que ofereçamos novas experiências, melhorias e benefícios exclusivos aos nossos membros.', '',
      '🎷 Mais do que um BOOST, sua contribuição representa confiança, dedicação e apreço por tudo aquilo que estamos construindo juntos.', '',
      '✨ É uma honra ter você fazendo parte da nossa história.', '',
      SEPARATOR, '',
      '🇺🇸 **THANK YOU FOR THE BOOST!** 👑💎', '',
      '💎 **${usermention}, thank you for the BOOST!** We truly appreciate your support for RUSS!', '',
      '🥂 Your support directly contributes to the growth of our community, allowing us to offer new experiences, improvements, and exclusive benefits to our members.', '',
      '🎷 Your contribution represents more than a BOOST. It reflects your trust, dedication, and appreciation for everything we are building together.', '',
      '✨ It is an honor to have you as part of our story.', '',
      SEPARATOR, '',
      '👑 **RUSS • YOUR SUPPORT KEEPS THE JAZZ ALIVE.**',
    ],
  },
};

function render(kind, user, boostRoleId = '') {
  const template = TEMPLATES[kind];
  const fill = (text) => text.replaceAll('${usermention}', `<@${user.id}>`).replaceAll('${useravatarurl}', user.displayAvatarURL?.({ size: 256 }) || '');
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(template.title)
    .setDescription(fill(template.lines.join('\n')))
    .setImage(template.image === 'attachment' ? `attachment://${WELCOME_BANNER.name}` : template.image)
    .setFooter({ text: template.footer || FOOTER });
  const avatar = fill('${useravatarurl}');
  if (avatar) embed.setThumbnail(avatar);
  const body = { embeds: [embed], allowedMentions: { parse: [] } };
  if (template.image === 'attachment') body.files = [new AttachmentBuilder(WELCOME_BANNER.path, { name: WELCOME_BANNER.name })];
  if (kind === 'join') {
    body.content = `👋 <@${user.id}>`;
    body.allowedMentions = { users: [user.id] };
  }
  if (kind === 'boost') {
    body.content = `💎 <@${user.id}>${boostRoleId ? ` <@&${boostRoleId}>` : ''}`;
    body.allowedMentions = { users: [user.id], roles: boostRoleId ? [boostRoleId] : [] };
  }
  return body;
}

function createGreetings({ client, config, log }) {
  const channelId = config.greetings.channelId;

  async function post(kind, user) {
    if (!channelId || !user || user.bot) return false;
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) {
      log.warn('Boas-vindas: canal não encontrado ou fora do servidor configurado.');
      return false;
    }
    await channel.send(render(kind, user, config.greetings.boostRoleId)).catch((error) => log.warn(`Boas-vindas (${kind}) não enviada:`, error));
    return true;
  }

  async function welcomeDm(user) {
    if (!user || user.bot) return false;
    try {
      await user.send(render('dm', user));
      return true;
    } catch (error) {
      log.warn('Boas-vindas na DM não enviada (DM fechada ou bloqueada):', error);
      return false;
    }
  }

  const sameGuild = (guildId) => guildId === config.guildId;

  function attach() {
    client.on(Events.GuildMemberAdd, (member) => { if (!sameGuild(member.guild?.id)) return; post('join', member.user); if (config.greetings.dm !== false) welcomeDm(member.user); });
    client.on(Events.GuildMemberRemove, (member) => { if (sameGuild(member.guild?.id)) post('leave', member.user); });
    client.on(Events.MessageCreate, (message) => {
      if (sameGuild(message.guildId) && BOOST_TYPES.has(message.type)) post('boost', message.author);
    });
  }

  return { attach, post, welcomeDm, render };
}

module.exports = { createGreetings, render, TEMPLATES };
