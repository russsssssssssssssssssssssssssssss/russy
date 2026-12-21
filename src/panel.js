const path = require('node:path');
const { AttachmentBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { COLORS, button, row } = require('./discord/embeds');
const { PLATFORMS, PLATFORM_KEYS } = require('./platforms');

const BANNER_FILE = 'influencer-banner.png';
const BANNER_PATH = path.join(__dirname, '..', 'assets', BANNER_FILE);

function buildInfluencerPanel(channelIds = {}, stats = {}) {
  const counts = stats.counts || {};
  const total = PLATFORM_KEYS.reduce((sum, platform) => sum + (counts[platform] || 0), 0);
  const embed = new EmbedBuilder()
    .setColor(COLORS.gold)
    .setAuthor({ name: 'RUSS • Creator Program' })
    .setTitle('Seja Influencer  •  Become an Influencer')
    .setDescription([
      '🇧🇷  Divulgue seu conteúdo e faça parte da comunidade de criadores do RUSS.',
      '🇺🇸  Share your content and join the RUSS creator community.',
      '',
      '**1 ›** Escolha a plataforma  •  Pick a platform',
      '**2 ›** Preencha o formulário  •  Fill in the form',
      '**3 ›** Aguarde a aprovação  •  Wait for approval',
      '**4 ›** Receba o cargo e divulgue  •  Get your role and share',
      '',
      '🔒 Exige o cargo **Verificado +18**  •  Requires the **Verified 18+** role',
    ].join('\n'));
  for (const platform of PLATFORM_KEYS) {
    const count = counts[platform] || 0;
    const channel = channelIds[platform] ? `<#${channelIds[platform]}>` : '—';
    embed.addFields({ name: `${PLATFORMS[platform].emoji} ${PLATFORMS[platform].label}`, value: `**${count}** ${count === 1 ? 'criador' : 'criadores'}\n${channel}`, inline: true });
  }
  embed
    .setImage(`attachment://${BANNER_FILE}`)
    .setFooter({ text: total > 0 ? `${total} criadores na comunidade • Community creators` : 'RUSS • Music • Networking • Art • Culture' });
  if (stats.updatedAt) embed.setTimestamp(stats.updatedAt);
  const buttons = PLATFORM_KEYS.map((platform) => button(`apply:${platform}`, PLATFORMS[platform].label, PLATFORMS[platform].emoji, ButtonStyle.Primary));
  return { embeds: [embed], components: [row(...buttons)], files: [new AttachmentBuilder(BANNER_PATH, { name: BANNER_FILE })], attachments: [] };
}

module.exports = { buildInfluencerPanel };
