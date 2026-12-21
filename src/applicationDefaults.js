const SEP = '────────────────────────';

const NAME = '🎷 RUSS │ Staff Application • Candidatura à Equipe';

function defaultForm(config) {
  const apply = config.apply || {};
  return {
    key: 'staff',
    name: NAME,
    enabled: true,
    type: 'both',
    buttonLabel: 'Apply • Candidatar-se',
    pendingChannelId: apply.pendingChannelId || '',
    acceptedChannelId: apply.acceptedChannelId || '',
    deniedChannelId: apply.deniedChannelId || '',
    restrictedRoleIds: apply.restrictedRoleIds || [],
    restrictedMatch: 'all',
    requiredRoleIds: apply.requiredRoleIds || [],
    requiredMatch: 'all',
    acceptedRoleIds: apply.acceptedRoleIds || [],
    deniedRoleIds: apply.deniedRoleIds || [],
    pingRoleIds: apply.pingRoleIds || [],
    removalRoleIds: apply.removalRoleIds || [],
    acceptedMessage: {
      title: '🎷 RUSS │ SOLICITAÇÃO APROVADA',
      description: [
        '🇧🇷 Boas notícias! Sua solicitação para **{applicationName}** foi aprovada por {user}.', '',
        'Agradecemos pelo seu interesse e pela confiança em nossa comunidade. A equipe do RUSS entrará em contato caso sejam necessárias orientações sobre os próximos passos.', '',
        '🌙 Que este seja o começo de bons momentos no nosso lounge!', '',
        SEP, '',
        '🇺🇸 APPLICATION APPROVED', '',
        'Great news! Your application for **{applicationName}** has been approved by {user}.', '',
        'Thank you for your interest and trust in our community. The RUSS team will contact you if further guidance is needed.',
      ].join('\n'),
    },
    deniedMessage: {
      title: '🎷 RUSS │ SOLICITAÇÃO NÃO APROVADA',
      description: [
        '🇧🇷 Sua solicitação para **{applicationName}** foi avaliada por {user} e, desta vez, não foi aprovada.', '',
        'Agradecemos pelo seu tempo e interesse em nossos projetos. Caso tenha dúvidas sobre a decisão, entre em contato com a equipe responsável.', '',
        '🌙 Agradecemos por fazer parte da nossa comunidade.', '',
        SEP, '',
        '🇺🇸 APPLICATION NOT APPROVED', '',
        'Your application for **{applicationName}** was reviewed by {user} and was not approved this time.', '',
        'Thank you for your time and interest in our projects. If you have questions about the decision, please contact the responsible team.',
      ].join('\n'),
    },
    questions: [
      { type: 'text', text: '🇧🇷 Quanto tempo você pode dedicar à equipe do RUSS por semana?\n🇺🇸 How much time can you dedicate to the RUSS team each week?', options: [] },
      { type: 'text', text: '🇧🇷 Por que você deseja fazer parte da equipe do RUSS?\n🇺🇸 Why would you like to join the RUSS team?', options: [] },
      { type: 'text', text: '🇧🇷 Você já trabalhou na equipe de algum servidor do Discord? Se sim, conte-nos sobre sua experiência.\n🇺🇸 Have you been part of a Discord server team before? If so, tell us about your experience.', options: [] },
      { type: 'text', text: '🇧🇷 Se dois membros começarem uma discussão no servidor, como você lidaria com a situação?\n🇺🇸 If two members started arguing in the server, how would you handle the situation?', options: [] },
      { type: 'text', text: '🇧🇷 Como você acredita que pode contribuir para tornar o RUSS uma comunidade acolhedora e organizada?\n🇺🇸 How do you think you can help make RUSS a welcoming and organized community?', options: [] },
    ],
  };
}

function defaultPanel(config) {
  return {
    key: 'staff',
    channelId: (config.apply || {}).panelChannelId || '',
    title: '📝 RUSS │ APPLY HERE • CANDIDATE-SE AQUI',
    description: [
      '🇧🇷 QUER FAZER PARTE DA EQUIPE DO RUSS?', '',
      'Nossa comunidade é construída por pessoas que gostam de ajudar, acolher e criar experiências especiais.', '',
      'Para se candidatar, clique no botão abaixo, responda ao formulário com atenção e aguarde a avaliação da equipe responsável.', '',
      '🎷 Obrigado pelo interesse em fazer parte da história do RUSS!', '',
      SEP, '',
      '🇺🇸 WOULD YOU LIKE TO JOIN THE RUSS TEAM?', '',
      'Our community is built by people who enjoy helping, welcoming others and creating special experiences.', '',
      'To apply, click the button below, complete the form carefully and wait for the team to review your application.', '',
      '🎷 Thank you for your interest in becoming part of the RUSS story!',
    ].join('\n'),
    image: '',
    footer: '',
    color: 0x5DADE2,
    formKeys: ['staff'],
  };
}

module.exports = { defaultForm, defaultPanel };
