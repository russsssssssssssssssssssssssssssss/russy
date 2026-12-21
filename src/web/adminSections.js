const { parseQuestions, questionsToText } = require('../applications');
const { rewardsToText, bonusesToText } = require('../xp');
const { parseText: parseReasons, toText: reasonsToText } = require('../reasons');
const { parseRules, rulesToText } = require('../warnings');
const { parseEventLines, eventsToText, EVENT_KEYS: EVENT_NAMES, CHANNEL_NAMES } = require('../logs');
const { SLOTS: GREETING_SLOTS } = require('../goodday');

function createAdminSections({ config, access, giveaways, polls, applications, xp, reasons, notice, warnings, invites, logs, afk, tempVoice, goodday, ephemeral, hierarchy, esc, clip, when, form }) {
  const select = (name, values, current) => `<select name="${name}" style="width:100%;padding:9px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px">${values.map(([value, label]) => `<option value="${value}"${value === current ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  const check = (name, id, label, on) => `<div class="check"><input type="checkbox" name="${name}" value="1" id="${id}"${on ? ' checked' : ''}><label for="${id}" style="margin:0">${esc(label)}</label></div>`;
  const link = (href, label) => `<a href="${href}" style="color:#d4af37">${label}</a>`;
  const small = (session, action, fields, label) => form(session, action, Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${esc(value)}">`).join(''), label, true).replace('<form ', '<form class="inline" ');
  const ids = (list) => esc((list || []).join(', '));
  const colorText = (value) => String(value ?? '').replace('#', '');
  const colorOf = (value, fallback) => (/^[0-9a-f]{6}$/i.test(colorText(value)) ? parseInt(colorText(value), 16) : fallback);

  function accessSection(session) {
    return `<section><h2>Permissões: quem cria sorteios, enquetes e candidaturas</h2>${form(session, 'access-save', `<label>IDs dos cargos autorizados (vírgula ou uma linha por cargo)</label><textarea name="roles" style="min-height:70px">${esc(access.roles().join('\n'))}</textarea>`, 'Salvar cargos')}
<p class="muted">Vale na hora para /giveaway-*, /poll-*, /apply-*, o painel de sorteios e esta página. Padrão: 1583916581761851473 e 1583916359987892377. Quem decide candidaturas é este grupo mais a Staff.</p></section>`;
  }

  function giveawaySection(session) {
    const rows = giveaways.list().slice(-15).reverse().map((gw) => {
      const actions = gw.status === 'active'
        ? `${small(session, 'gw-end', { id: gw.id }, 'Encerrar agora')} ${small(session, 'gw-cancel', { id: gw.id }, 'Cancelar')}`
        : (gw.status === 'ended' ? small(session, 'gw-reroll', { id: gw.id }, 'Sortear de novo') : '');
      return `<tr><td>#${gw.id}</td><td>${esc(clip(gw.prize, 50))}</td><td>${esc(gw.channelId)}</td><td>${esc(gw.status)}</td><td>${when(gw.endsAt)}</td><td>${gw.entries.length}</td><td>${esc(gw.winnerIds.join(', ') || '—')}</td><td>${actions}</td></tr>`;
    }).join('');
    return `<section><h2>Sorteios</h2><table><tr><th>Nº</th><th>Prêmio</th><th>Canal</th><th>Situação</th><th>Termina</th><th>Partic.</th><th>Vencedores</th><th>Ações</th></tr>${rows || '<tr><td colspan="8">Nenhum sorteio.</td></tr>'}</table></section>
<section><h2>Criar sorteio</h2>${form(session, 'gw-create', `<div class="row"><div><label>ID do canal</label><input type="text" name="channelId" pattern="\\d+" required></div><div><label>Prêmio</label><input type="text" name="prize" maxlength="200" required></div>
<div><label>Duração (30m, 2h, 1d, 1w)</label><input type="text" name="duration" maxlength="20" required></div><div><label>Ganhadores (1 a 20)</label><input type="number" name="winners" min="1" max="20" value="1"></div>
<div><label>Cargo exigido (opcional)</label><input type="text" name="requiredRoleId" pattern="\\d*"></div><div><label>Imagem (link https, opcional)</label><input type="text" name="image"></div></div>
<label>Descrição (opcional)</label><textarea name="description" maxlength="1000"></textarea>`, 'Publicar sorteio')}</section>`;
  }

  function pollSection(session) {
    return `<section><h2>Criar enquete (nativa do Discord)</h2>${form(session, 'poll-create', `<div class="row"><div><label>ID do canal</label><input type="text" name="channelId" pattern="\\d+" required></div><div><label>Duração em horas (1 a 768)</label><input type="number" name="hours" min="1" max="768" value="24"></div></div>
<label>Pergunta</label><input type="text" name="question" maxlength="300" required><label>Opções (uma por linha, de 2 a 10)</label><textarea name="options" required></textarea>${check('multiple', 'pl1', 'Permitir mais de uma resposta', false)}`, 'Publicar enquete')}</section>`;
  }

  function formsSection(session, query) {
    const editing = query.get('form') ? applications.findForm(query.get('form')) : null;
    const rows = applications.listForms().map((item) => `<tr><td><code>${esc(item.key)}</code></td><td>${esc(clip(item.name, 50))}</td><td>${item.enabled ? 'aberta' : 'fechada'} · ${esc(item.type)}</td><td>${item.questions.length}</td><td>${applications.pendingCount(item.key)}</td><td>${link(`/admin?form=${encodeURIComponent(item.key)}#form-edit`, 'Editar')} ${small(session, 'form-toggle', { key: item.key }, item.enabled ? 'Fechar' : 'Abrir')} ${small(session, 'form-delete', { key: item.key }, 'Apagar')}</td></tr>`).join('');
    const value = (field, fallback = '') => esc(editing ? editing[field] ?? fallback : fallback);
    const match = (name, current) => select(name, [['all', 'Tem todos os cargos'], ['any', 'Tem algum dos cargos']], current || 'all');
    const message = (kind) => editing?.[kind] || { title: '', description: '' };
    return `<section><h2>Candidaturas: formulários</h2><table><tr><th>Chave</th><th>Nome</th><th>Situação</th><th>Perguntas</th><th>Pendentes</th><th>Ações</th></tr>${rows || '<tr><td colspan="6">Nenhuma.</td></tr>'}</table></section>
<section id="form-edit"><h2>${editing ? `Editar candidatura: ${esc(editing.key)}` : 'Criar candidatura'}</h2>${form(session, 'form-save', `<div class="row"><div><label>Chave (minúsculas, números, hífen)</label><input type="text" name="key" value="${value('key')}" ${editing ? 'readonly' : ''} required></div>
<div><label>Nome</label><input type="text" name="name" maxlength="100" value="${value('name')}" required></div><div><label>Como responder</label>${select('type', [['dm', 'Mensagem direta (DM)'], ['web', 'Site (link pessoal)'], ['both', 'DM e site']], editing?.type || 'both')}</div>
<div><label>Texto do botão (candidatura única no painel)</label><input type="text" name="buttonLabel" maxlength="80" value="${value('buttonLabel', 'Apply • Candidatar-se')}"></div></div>
${check('enabled', 'fm1', 'Candidatura aberta', editing ? editing.enabled : true)}
<div class="row"><div><label>Canal das pendentes (só Staff)</label><input type="text" name="pendingChannelId" value="${value('pendingChannelId')}" pattern="\\d*"></div><div><label>Canal das aprovadas</label><input type="text" name="acceptedChannelId" value="${value('acceptedChannelId')}" pattern="\\d*"></div><div><label>Canal das negadas</label><input type="text" name="deniedChannelId" value="${value('deniedChannelId')}" pattern="\\d*"></div></div>
<div class="row"><div><label>Cargos que impedem (IDs)</label><input type="text" name="restrictedRoleIds" value="${ids(editing?.restrictedRoleIds)}">${match('restrictedMatch', editing?.restrictedMatch)}</div><div><label>Cargos exigidos (IDs)</label><input type="text" name="requiredRoleIds" value="${ids(editing?.requiredRoleIds)}">${match('requiredMatch', editing?.requiredMatch)}</div></div>
<div class="row"><div><label>Cargos dados ao aprovar</label><input type="text" name="acceptedRoleIds" value="${ids(editing?.acceptedRoleIds)}"></div><div><label>Cargos dados ao negar</label><input type="text" name="deniedRoleIds" value="${ids(editing?.deniedRoleIds)}"></div><div><label>Cargos marcados a cada candidatura</label><input type="text" name="pingRoleIds" value="${ids(editing?.pingRoleIds)}"></div><div><label>Cargos removidos ao aprovar</label><input type="text" name="removalRoleIds" value="${ids(editing?.removalRoleIds)}"></div></div>
<label>Título da mensagem de aprovação</label><input type="text" name="acceptedTitle" maxlength="256" value="${esc(message('acceptedMessage').title)}"><label>Texto de aprovação (variáveis: {applicationName}, {user}, {applicant})</label><textarea name="acceptedDescription" maxlength="4000" style="min-height:170px">${esc(message('acceptedMessage').description)}</textarea>
<label>Título da mensagem de negativa</label><input type="text" name="deniedTitle" maxlength="256" value="${esc(message('deniedMessage').title)}"><label>Texto de negativa</label><textarea name="deniedDescription" maxlength="4000" style="min-height:170px">${esc(message('deniedMessage').description)}</textarea>
<label>Perguntas: cada uma começa com [text] ou [choice: opção A | opção B] numa linha, depois o texto; separe as perguntas com uma linha ---</label><textarea name="questions" style="min-height:260px" required>${esc(editing ? questionsToText(editing.questions) : '[text]\nSua primeira pergunta aqui')}</textarea>`, 'Salvar candidatura')}
<p class="muted">Até 15 perguntas, resposta de até 1000 caracteres. O bot só remove os cargos de remoção se houver cargo de aprovado configurado.</p></section>`;
  }

  function applicationPanelsSection(session, query) {
    const editing = query.get('apanel') ? applications.findPanel(query.get('apanel')) : null;
    const rows = applications.listPanels().map((panel) => `<tr><td><code>${esc(panel.key)}</code></td><td>${panel.channelId ? esc(panel.channelId) : '<em>sem canal</em>'}</td><td>${esc(panel.formKeys.join(', ') || '—')}</td><td>${panel.messageId ? 'publicado' : 'não publicado'}</td><td>${link(`/admin?apanel=${encodeURIComponent(panel.key)}#apanel-edit`, 'Editar')} ${small(session, 'apanel-publish', { key: panel.key }, 'Publicar')} ${small(session, 'apanel-delete', { key: panel.key }, 'Apagar')}</td></tr>`).join('');
    const value = (field, fallback = '') => esc(editing ? editing[field] ?? fallback : fallback);
    return `<section><h2>Candidaturas: painéis</h2><table><tr><th>Chave</th><th>Canal</th><th>Candidaturas</th><th>Situação</th><th>Ações</th></tr>${rows || '<tr><td colspan="5">Nenhum painel.</td></tr>'}</table></section>
<section id="apanel-edit"><h2>${editing ? `Editar painel: ${esc(editing.key)}` : 'Criar painel de candidatura'}</h2>${form(session, 'apanel-save', `<div class="row"><div><label>Chave</label><input type="text" name="key" value="${value('key')}" ${editing ? 'readonly' : ''} required></div><div><label>ID do canal do painel</label><input type="text" name="channelId" value="${value('channelId')}" pattern="\\d*"></div>
<div><label>Chaves das candidaturas ligadas (até 5, vírgula)</label><input type="text" name="formKeys" value="${esc(editing ? editing.formKeys.join(', ') : '')}"></div></div>
<label>Título</label><input type="text" name="title" maxlength="256" value="${value('title')}"><label>Descrição</label><textarea name="description" maxlength="4000" style="min-height:220px">${value('description')}</textarea>
<div class="row"><div><label>Imagem (link https)</label><input type="text" name="image" value="${value('image')}"></div><div><label>Rodapé</label><input type="text" name="footer" value="${value('footer')}"></div><div><label>Cor (hexadecimal)</label><input type="text" name="color" value="${esc(editing ? editing.color.toString(16).padStart(6, '0') : '5DADE2')}" pattern="[0-9a-fA-F]{6}"></div></div>`, 'Salvar e publicar')}</section>`;
  }


  const idsText = (list) => esc((list || []).join('\n'));

  function xpSection(session) {
    const s = xp.settings();
    const total = xp.totals('all');
    return `<section><h2>XP e níveis</h2><p class="muted">Nível = XP ÷ 1000. ${total.members} membro(s) com XP. Mensagens e call somam no mesmo total (XP unificado).</p>
${form(session, 'xp-save', `${check('enabled', 'xp1', 'Sistema de XP ligado', s.enabled)}
<div class="row"><div><label>XP mínimo por mensagem</label><input type="number" name="msgMin" min="0" max="1000" value="${s.message.min}"></div><div><label>XP máximo por mensagem</label><input type="number" name="msgMax" min="0" max="1000" value="${s.message.max}"></div>
<div><label>Intervalo entre mensagens que dão XP (segundos)</label><input type="number" name="cooldown" min="0" max="3600" value="${s.message.cooldownSeconds}"></div></div>
${check('voiceEnabled', 'xp2', 'XP em call ligado', s.voice.enabled)}${check('requireCompany', 'xp3', 'Só conta na call com pelo menos 2 pessoas (sem bots)', s.voice.requireCompany)}
<div class="row"><div><label>XP por minuto em call</label><input type="number" name="perMinute" min="0" max="1000" value="${s.voice.perMinute}"></div>
<div><label>Estilo das recompensas</label>${select('rewardMode', [['replace', 'Remover recompensas anteriores'], ['stack', 'Empilhar recompensas anteriores']], s.rewardMode)}</div></div>
<div class="row"><div><label>Canais ou categorias sem XP (IDs)</label><textarea name="blockedChannelIds">${idsText(s.blockedChannelIds)}</textarea></div><div><label>Cargos sem XP (IDs)</label><textarea name="blockedRoleIds">${idsText(s.blockedRoleIds)}</textarea></div>
<div><label>Calls ou categorias sem XP de call (IDs)</label><textarea name="blockedVoiceChannelIds">${idsText(s.blockedVoiceChannelIds)}</textarea></div></div>
<label>Bônus de XP (uma linha por bônus: role|channel ID multiplicador, ex.: role 123456789012345678 1.5; vale o maior)</label><textarea name="bonuses">${esc(bonusesToText(s.bonuses))}</textarea>
${check('lvEnabled', 'xp4', 'Mandar mensagem ao subir de nível', s.levelUp.enabled)}${check('lvOnlyRewards', 'xp5', 'Só avisar quando o nível der um cargo novo', s.levelUp.onlyRewards)}
<div class="row"><div><label>Onde avisar</label>${select('lvMode', [['same', 'No canal onde a pessoa falou'], ['channel', 'Em um canal fixo'], ['dm', 'Na DM']], s.levelUp.mode)}</div><div><label>Canal fixo (ID)</label><input type="text" name="lvChannel" value="${esc(s.levelUp.channelId)}" pattern="\\d*"></div></div>
<label>Mensagem (variáveis: {user}, {name}, {level}, {xp}, {role})</label><textarea name="lvMessage">${esc(s.levelUp.message)}</textarea>
<label>Recompensas por XP (uma por linha: XP IDdoCargo Nome; mesmo XP em várias linhas dá todos juntos)</label><textarea name="rewards" style="min-height:360px">${esc(rewardsToText(s.rewards))}</textarea>`, 'Salvar XP')}</section>
<section><h2>Painéis de XP</h2>${form(session, 'xp-panel', `<div class="row"><div><label>Painel</label>${select('kind', [['ranking', 'Ranking de XP'], ['active', 'Membros mais ativos']], 'ranking')}</div><div><label>ID do canal</label><input type="text" name="channelId" pattern="\\d+" required></div></div>`, 'Publicar ou atualizar painel')}
<p class="muted">Os dois painéis se atualizam sozinhos a cada 5 minutos. Também dá para usar /xp-panel no Discord.</p></section>
${hierarchy ? `<section><h2>Painel de hierarquia</h2>${form(session, 'hierarchy-save', `<label>ID do canal</label><input type="text" name="channelId" value="${esc(hierarchy.settings().channelId)}" pattern="\\d*">
<label>Cargos da Staff por ID (um por linha ou vírgula)</label><textarea name="staffRoleIds">${esc(hierarchy.settings().staffRoleIds.join('\n'))}</textarea>
<label>Cargos da Staff por nome (um por linha; só vale se houver exatamente um cargo com esse nome)</label><textarea name="staffRoleNames" style="min-height:200px">${esc(hierarchy.settings().staffRoleNames.join('\n'))}</textarea>`, 'Salvar e publicar hierarquia')}
<p class="muted">Mostra os cargos de nível do XP e a Staff, ordenada pela posição no Discord. Cargos apagados do Discord não aparecem. O painel de ranking de XP usa o canal ${esc(config.xp?.rankingChannelId || 'não definido')} (use "Publicar ou atualizar painel" acima para mudar).</p></section>` : ''}
<section><h2>Zerar XP</h2>${form(session, 'xp-reset-user', `<label>ID do membro</label><input type="text" name="userId" pattern="\\d{5,25}" required>`, 'Zerar XP deste membro')}
${form(session, 'xp-reset-activity', '', 'Zerar contadores de mensagens e tempo em call (mantém o XP)')}
${form(session, 'xp-reset-all', `<label>Para zerar o XP de TODOS digite RESET (não dá para desfazer)</label><input type="text" name="confirm" autocomplete="off" required>`, 'Zerar XP de todos')}
<p class="muted">Zerar o XP também tira os cargos de recompensa. Mensagens e call somam no mesmo XP, então não dá para zerar só um deles; os contadores de atividade (rankings de hoje, semana e mês) têm o botão próprio.</p></section>`;
  }

  function invitesSection(session) {
    const s = invites.settings();
    return `<section><h2>Bloqueador de convites</h2>${form(session, 'invites-save', `${check('enabled', 'iv1', 'Ligado', s.enabled)}${check('allowOwnServer', 'iv2', 'Permitir convites deste servidor', s.allowOwnServer)}${check('warn', 'iv3', 'Registrar um aviso (conta para as punições de avisos)', s.warn)}
<div class="row"><div><label>Cargos liberados (IDs)</label><textarea name="exemptRoleIds">${idsText(s.exemptRoleIds)}</textarea></div><div><label>Canais liberados (IDs)</label><textarea name="exemptChannelIds">${idsText(s.exemptChannelIds)}</textarea></div></div>
<label>Mensagem no canal (variável: {user}; vazio = não responde)</label><textarea name="message">${esc(s.message)}</textarea>
<label>Motivo do aviso (nome de um motivo predefinido ou texto livre)</label><input type="text" name="warnReason" maxlength="100" value="${esc(s.warnReason)}">`, 'Salvar bloqueador')}
<p class="muted">Staff e cargos autorizados nunca são bloqueados. Precisa de LOG_PRIVILEGED=true e da Message Content Intent ligada no portal do Discord.</p></section>`;
  }

  function noticeSection(session) {
    const s = notice.settings();
    return `<section><h2>Registro de punições</h2>${form(session, 'notice-save', `${check('dm', 'pn1', 'Mandar a mensagem na DM do punido (ban, kick, mute e aviso)', s.dm)}${check('showDetails', 'pn2', 'Incluir ação, duração e motivo na mensagem', s.showDetails)}
<div class="row"><div><label>Canal de punições (ID)</label><input type="text" name="channelId" value="${esc(s.channelId)}" pattern="\\d*"></div><div><label>Imagem da mensagem (link https)</label><input type="text" name="image" value="${esc(s.image)}"></div>
<div><label>Cor (hexadecimal)</label><input type="text" name="color" value="${esc(s.color.toString(16).padStart(6, '0'))}" pattern="[0-9a-fA-F]{6}"></div></div>
<div class="row">${['warn', 'ban', 'kick', 'mute', 'jail', 'unban', 'filter'].map((key) => `<div><label>Imagem: ${key === 'warn' ? 'aviso' : key === 'filter' ? 'filtro de chat' : key} (https; vazio usa a imagem padrão)</label><input type="text" name="image_${key}" value="${esc(s.images[key])}"></div>`).join('')}</div>
${ephemeral ? `<div class="row"><div><label>Minutos até apagar a DM de moderação (0 = não apagar)</label><input type="number" name="dmMinutes" min="0" max="10080" value="${ephemeral.settings().dmMinutes}"></div></div>` : ''}
<label>Título da mensagem</label><input type="text" name="title" maxlength="256" value="${esc(s.title)}">
<label>Texto da mensagem (variáveis: {user}, {reason}, {action}, {duration}, {staff}, {guild})</label><textarea name="description" style="min-height:260px">${esc(s.description)}</textarea>`, 'Salvar registro de punições')}<p class="muted">O Discord não avisa o bot quando a DM é lida: a mensagem de moderação é apagada depois do tempo acima, contado desde o envio.</p></section>`;
  }

  function warningRulesSection(session) {
    const s = warnings.settings();
    return `<section><h2>Punições de avisos</h2>${form(session, 'warnrules-save', `<label>Uma regra por linha: quantidade de avisos ativos, ação e duração. Ex.: 3 mute 1d, 5 jail 1d, 6 kick, 7 ban 3d. No ban, a duração é quantos dias de mensagens do membro apagar (até 7d); o ban é permanente. Vazio = só registra os avisos.</label><textarea name="rules" style="min-height:120px">${esc(rulesToText(s.rules))}</textarea>
<div class="row"><div><label>Minutos após o kick para reenviar o convite na DM (0 = não reenviar)</label><input type="number" name="reinviteMinutes" min="0" max="10080" value="${s.reinviteMinutes}"></div>
<div><label>Canal do convite (ID)</label><input type="text" name="inviteChannelId" value="${esc(s.inviteChannelId)}" pattern="\\d*"></div></div>`, 'Salvar regras')}
<p class="muted">Avisos: /warning-add, /warning-list, /warning-remove, /warning-clear. Mute e jail usam o cargo configurado em /jail-setup. A DM do convite só chega se o membro permitir DMs e dividir outro servidor com o bot.</p></section>`;
  }

  function reasonsSection(session) {
    return `<section><h2>Motivos de punição predefinidos</h2>${form(session, 'reasons-save', `<label>Um por linha: nome | duração | dias de mensagens apagadas (0 a 7) | texto. Aparecem na lista ao digitar o motivo em /russy-mod, /jail, /mute e /warning-add.</label><textarea name="reasons" style="min-height:300px">${esc(reasonsToText(reasons.list()))}</textarea>`, 'Salvar motivos')}</section>`;
  }

  function eventsSection(session) {
    const s = logs.eventSettings();
    const overrides = logs.typeOverrides();
    const report = logs.report();
    const rows = Object.keys(CHANNEL_NAMES).map((type) => {
      const found = report[type];
      const state = found?.status === 'found' ? `achado: #${esc(found.name)} (${esc(found.id)})` : found?.status === 'ambiguous' ? `ambíguo (${found.count} canais com ${esc(found.wanted)})` : `não achado (${esc(CHANNEL_NAMES[type])})`;
      return `<tr><td><code>${type}</code></td><td>${state}</td><td><input type="text" name="type_${type}" value="${esc(overrides[type] || '')}" pattern="\\d*" style="width:210px"></td></tr>`;
    }).join('');
    return `<section><h2>Registro de eventos</h2>${form(session, 'events-save', `<label>Canal padrão dos eventos sem canal próprio (ID, opcional)</label><input type="text" name="defaultChannelId" value="${esc(s.defaultChannelId)}" pattern="\\d*">
<table><tr><th>Tipo</th><th>Canal encontrado pelo nome</th><th>ID fixo (opcional, vence o nome)</th></tr>${rows}</table>
<label>Um evento por linha: nome on|off [IDdoCanal]. Eventos: ${esc(Object.keys(EVENT_NAMES).join(', '))}</label><textarea name="events" style="min-height:300px">${esc(eventsToText(s))}</textarea>`, 'Salvar registro de eventos')}
<p class="muted">Ordem: canal do evento, ID fixo do tipo, variável LOG_*, canal achado pelo nome, canal padrão. O bot procura os canais pelo nome ao ligar e só usa um se houver exatamente um com aquele nome; reinicie o bot depois de criar ou renomear canais. Sem canal, o registro daquele tipo não é enviado.</p></section>`;
  }

  function tempVoiceSection(session) {
    const s = tempVoice.settings();
    return `<section><h2>Calls temporárias</h2>${form(session, 'tempvoice-save', `${check('enabled', 'tv1', 'Criação de calls temporárias ligada', s.enabled)}
<div class="row"><div><label>Categoria das calls (ID; vazio = a do canal do painel)</label><input type="text" name="categoryId" value="${esc(s.categoryId)}" pattern="\\d*"></div>
<div><label>Modelo do nome (use {user})</label><input type="text" name="nameTemplate" maxlength="90" value="${esc(s.nameTemplate)}"></div>
<div><label>Limite padrão de pessoas (0 = sem limite)</label><input type="number" name="defaultLimit" min="0" max="99" value="${s.defaultLimit}"></div>
<div><label>Máximo de calls ao mesmo tempo</label><input type="number" name="maxRooms" min="1" max="200" value="${s.maxRooms}"></div></div>`, 'Salvar calls temporárias')}
${form(session, 'tempvoice-publish', `<div class="row"><div><label>Publicar</label>${select('kind', [['panel', 'Painel (botões)'], ['guide', 'Instruções']], 'panel')}</div><div><label>ID do canal (vazio = o configurado)</label><input type="text" name="channelId" pattern="\\d*"></div></div>`, 'Publicar ou atualizar')}
<p class="muted">Canais configurados: painel ${esc(config.tempVoice?.panelChannelId || 'nenhum')}, instruções ${esc(config.tempVoice?.guideChannelId || 'nenhum')}. O bot republica sozinho ao iniciar.</p></section>`;
  }

  function afkSection(session) {
    const s = afk.settings();
    return `<section><h2>AFK</h2>${form(session, 'afk-save', `${check('enabled', 'afk1', 'Mover quem fica parado para a call AFK', s.enabled)}
<div class="row"><div><label>ID da call AFK</label><input type="text" name="channelId" value="${esc(s.channelId)}" pattern="\\d*"></div>
<div><label>Minutos com microfone ou áudio desligado</label><input type="number" name="minutes" min="1" max="720" value="${s.minutes}"></div></div>
<label>Calls ou categorias liberadas (IDs)</label><textarea name="exemptChannelIds">${idsText(s.exemptChannelIds)}</textarea>
<label>Gifs do aviso na DM (um link https por linha; sorteia um)</label><textarea name="gifUrls" style="min-height:140px">${esc(s.gifUrls.join('\\n'))}</textarea>`, 'Salvar AFK')}
<p class="muted">O bot não ouve a voz de ninguém: ele conta quem fica com o microfone ou o áudio desligado (e sem transmitir tela ou câmera).</p></section>`;
  }

  function goodDaySection(session) {
    const s = goodday.settings();
    const slots = Object.entries(GREETING_SLOTS).map(([key, info]) => `<div class="row"><div>${check(`slot_${key}`, `gd_${key}`, `${info.label} ligado`, s.slots[key].enabled)}</div><div><label>Horário de ${esc(info.label)} (HH:MM, Brasília)</label><input type="text" name="time_${key}" value="${esc(s.slots[key].time)}" pattern="([01]\\d|2[0-3]):[0-5]\\d"></div></div>`).join('');
    return `<section><h2>Bom dia, boa tarde e boa noite</h2>${form(session, 'goodday-save', `${check('enabled', 'gd0', 'Cumprimentos automáticos ligados', s.enabled)}
<label>ID do canal dos cumprimentos</label><input type="text" name="channelId" value="${esc(s.channelId)}" pattern="\\d*">${slots}`, 'Salvar cumprimentos')}
${['morning', 'afternoon', 'night'].map((slot) => form(session, 'goodday-test', `<input type="hidden" name="slot" value="${slot}">`, `Publicar ${GREETING_SLOTS[slot].label} agora`, true).replace('<form ', '<form class="inline" ')).join(' ')}
<p class="muted">Mensagem bilíngue (português e inglês) no horário de Brasília. Sem canal definido nada é publicado. Se o bot estiver desligado no horário, o cumprimento daquele período é perdido (a janela é de 15 minutos).</p></section>`;
  }

  function submissionsSection() {
    const rows = applications.submissions(20).map((sub) => `<tr><td>#${sub.id}</td><td>${esc(clip(sub.formKey, 20))}</td><td>${esc(sub.userId)}</td><td>${esc(sub.status)}</td><td>${esc(sub.via)}</td><td>${when(sub.createdAt)}</td></tr>`).join('');
    return `<section><h2>Candidaturas recebidas (últimas 20)</h2><table><tr><th>Nº</th><th>Formulário</th><th>ID do membro</th><th>Situação</th><th>Via</th><th>Enviada</th></tr>${rows || '<tr><td colspan="6">Nenhuma ainda.</td></tr>'}</table><p class="muted">Aprovar e negar é feito pelos botões na mensagem do canal de pendentes no Discord. O link do formulário na web ${config.publicUrl ? 'está ativo' : 'depende de PUBLIC_BASE_URL (ausente)'}.</p></section>`;
  }

  function render(session, query) {
    const parts = [accessSection(session), giveawaySection(session), pollSection(session), formsSection(session, query), applicationPanelsSection(session, query), submissionsSection()];
    if (xp) parts.push(xpSection(session));
    if (warnings) parts.push(warningRulesSection(session));
    if (reasons) parts.push(reasonsSection(session));
    if (invites) parts.push(invitesSection(session));
    if (notice) parts.push(noticeSection(session));
    if (logs) parts.push(eventsSection(session));
    if (tempVoice) parts.push(tempVoiceSection(session));
    if (afk) parts.push(afkSection(session));
    if (goodday) parts.push(goodDaySection(session));
    return parts.join('\n');
  }

  async function act(action, body) {
    if (action === 'access-save') return `Cargos autorizados salvos: ${access.setRoles(body.get('roles')).length}.`;
    if (action === 'gw-create') {
      const gw = await giveaways.create({ channelId: body.get('channelId'), prize: body.get('prize'), duration: body.get('duration'), winners: body.get('winners'), requiredRoleId: body.get('requiredRoleId'), image: body.get('image'), description: body.get('description'), hostId: '' });
      return `Sorteio #${gw.id} publicado.`;
    }
    if (action === 'gw-end') return `Sorteio #${(await giveaways.end(Number(body.get('id')))).id} encerrado.`;
    if (action === 'gw-cancel') return `Sorteio #${(await giveaways.end(Number(body.get('id')), { cancel: true })).id} cancelado.`;
    if (action === 'gw-reroll') return `${(await giveaways.reroll(Number(body.get('id')))).length} novo(s) vencedor(es).`;
    if (action === 'poll-create') {
      await polls.create({ channelId: body.get('channelId'), question: body.get('question'), options: body.get('options'), hours: body.get('hours'), multiple: body.get('multiple') === '1' });
      return 'Enquete publicada.';
    }
    if (action === 'form-save') {
      const saved = applications.upsertForm({
        key: body.get('key'), name: body.get('name'), type: body.get('type'), buttonLabel: body.get('buttonLabel'), enabled: body.get('enabled') === '1',
        pendingChannelId: body.get('pendingChannelId'), acceptedChannelId: body.get('acceptedChannelId'), deniedChannelId: body.get('deniedChannelId'),
        restrictedRoleIds: body.get('restrictedRoleIds'), restrictedMatch: body.get('restrictedMatch'), requiredRoleIds: body.get('requiredRoleIds'), requiredMatch: body.get('requiredMatch'),
        acceptedRoleIds: body.get('acceptedRoleIds'), deniedRoleIds: body.get('deniedRoleIds'), pingRoleIds: body.get('pingRoleIds'), removalRoleIds: body.get('removalRoleIds'),
        acceptedMessage: { title: body.get('acceptedTitle'), description: body.get('acceptedDescription') }, deniedMessage: { title: body.get('deniedTitle'), description: body.get('deniedDescription') },
        questions: parseQuestions(body.get('questions')),
      });
      return `Candidatura "${saved.key}" salva.`;
    }
    if (action === 'form-toggle') {
      const current = applications.findForm(String(body.get('key') || ''));
      if (!current) return 'Candidatura não encontrada.';
      const next = applications.upsertForm({ key: current.key, enabled: !current.enabled });
      return `Candidatura "${next.key}" agora está ${next.enabled ? 'aberta' : 'fechada'}.`;
    }
    if (action === 'form-delete') return applications.removeForm(String(body.get('key') || ''));
    if (action === 'apanel-save') {
      const saved = applications.upsertPanel({
        key: body.get('key'), channelId: body.get('channelId'), formKeys: body.get('formKeys'), title: body.get('title'), description: body.get('description'),
        image: body.get('image'), footer: body.get('footer'), color: colorOf(body.get('color'), 0x5DADE2),
      });
      return applications.publishPanel(saved.key);
    }
    if (action === 'apanel-publish') return applications.publishPanel(String(body.get('key') || ''));
    if (action === 'apanel-delete') return applications.removePanel(String(body.get('key') || ''));
    if (xp && action === 'xp-save') {
      xp.save({
        enabled: body.get('enabled') === '1',
        message: { min: body.get('msgMin'), max: body.get('msgMax'), cooldownSeconds: body.get('cooldown') },
        voice: { enabled: body.get('voiceEnabled') === '1', requireCompany: body.get('requireCompany') === '1', perMinute: body.get('perMinute') },
        rewardMode: body.get('rewardMode'),
        blockedChannelIds: body.get('blockedChannelIds'), blockedRoleIds: body.get('blockedRoleIds'), blockedVoiceChannelIds: body.get('blockedVoiceChannelIds'),
        bonuses: body.get('bonuses'), rewards: body.get('rewards'),
        levelUp: { enabled: body.get('lvEnabled') === '1', onlyRewards: body.get('lvOnlyRewards') === '1', mode: body.get('lvMode'), channelId: body.get('lvChannel'), message: body.get('lvMessage') },
      });
      return 'Configuração de XP salva.';
    }
    if (xp && action === 'xp-panel') return xp.publishPanel(String(body.get('kind') || ''), String(body.get('channelId') || '').trim());
    if (invites && action === 'invites-save') {
      invites.save({
        enabled: body.get('enabled') === '1', allowOwnServer: body.get('allowOwnServer') === '1', warn: body.get('warn') === '1',
        exemptRoleIds: body.get('exemptRoleIds'), exemptChannelIds: body.get('exemptChannelIds'), message: body.get('message'), warnReason: body.get('warnReason'),
      });
      return 'Bloqueador de convites salvo.';
    }
    if (notice && action === 'notice-save') {
      notice.save({
        dm: body.get('dm') === '1', showDetails: body.get('showDetails') === '1', channelId: body.get('channelId'), image: body.get('image'),
        color: body.get('color'), title: body.get('title'), description: body.get('description'),
        images: Object.fromEntries(['warn', 'ban', 'kick', 'mute', 'jail', 'unban', 'filter'].map((key) => [key, body.get(`image_${key}`) || ''])),
      });
      if (ephemeral && body.get('dmMinutes') !== null) ephemeral.save({ dmMinutes: body.get('dmMinutes') });
      return 'Registro de punições salvo.';
    }
    if (warnings && action === 'warnrules-save') return `${warnings.saveRules(body.get('rules'), { reinviteMinutes: body.get('reinviteMinutes') ?? undefined, inviteChannelId: body.get('inviteChannelId') ?? undefined }).length} regra(s) de avisos salva(s).`;
    if (reasons && action === 'reasons-save') return `${reasons.save(parseReasons(body.get('reasons'))).length} motivo(s) salvo(s).`;
    if (logs && action === 'events-save') {
      const parsed = parseEventLines(body.get('events'));
      logs.saveEventSettings({ defaultChannelId: body.get('defaultChannelId'), events: parsed.events });
      logs.saveTypeOverrides(Object.fromEntries(Object.keys(CHANNEL_NAMES).map((type) => [type, body.get(`type_${type}`) || ''])));
      return 'Registro de eventos salvo.';
    }
    if (tempVoice && action === 'tempvoice-save') {
      tempVoice.save({ enabled: body.get('enabled') === '1', categoryId: body.get('categoryId'), nameTemplate: body.get('nameTemplate'), defaultLimit: body.get('defaultLimit'), maxRooms: body.get('maxRooms') });
      return 'Calls temporárias salvas.';
    }
    if (tempVoice && action === 'tempvoice-publish') {
      const kind = String(body.get('kind') || '');
      const channelId = String(body.get('channelId') || '').trim() || (kind === 'guide' ? config.tempVoice?.guideChannelId : config.tempVoice?.panelChannelId);
      return tempVoice.publish(kind, channelId);
    }
    if (hierarchy && action === 'hierarchy-save') {
      hierarchy.save({ channelId: body.get('channelId'), staffRoleIds: body.get('staffRoleIds'), staffRoleNames: body.get('staffRoleNames') });
      return hierarchy.publish();
    }
    if (xp && action === 'xp-reset-user') {
      const userId = String(body.get('userId') || '').trim();
      if (!/^\d{5,25}$/.test(userId)) return 'ID de membro inválido.';
      const inGuild = await xp.resetUserSynced(userId);
      return `XP de ${userId} zerado${inGuild ? ' e cargos de recompensa conferidos' : ' (o membro não está no servidor)'}.`;
    }
    if (xp && action === 'xp-reset-activity') {
      xp.resetActivity();
      return 'Contadores de mensagens e tempo em call zerados (o XP foi mantido).';
    }
    if (xp && action === 'xp-reset-all') {
      if (String(body.get('confirm') || '').trim() !== 'RESET') return 'Nada foi apagado: digite exatamente RESET para confirmar.';
      const done = await xp.resetAllSynced();
      return `XP de ${done.members} membro(s) zerado; ${done.stripped} perderam cargos de recompensa.`;
    }
    if (goodday && action === 'goodday-save') {
      goodday.save({
        enabled: body.get('enabled') === '1', channelId: body.get('channelId'),
        slots: Object.fromEntries(Object.keys(GREETING_SLOTS).map((key) => [key, { enabled: body.get(`slot_${key}`) === '1', time: body.get(`time_${key}`) }])),
      });
      return 'Cumprimentos salvos.';
    }
    if (goodday && action === 'goodday-test') {
      const slot = String(body.get('slot') || '');
      if (!GREETING_SLOTS[slot]) return 'Período inválido.';
      await goodday.post(slot);
      return `${GREETING_SLOTS[slot].label} publicado no canal configurado.`;
    }
    if (afk && action === 'afk-save') {
      afk.save({ enabled: body.get('enabled') === '1', channelId: body.get('channelId'), minutes: body.get('minutes'), exemptChannelIds: body.get('exemptChannelIds'), gifUrls: body.get('gifUrls') });
      return 'AFK salvo.';
    }
    return undefined;
  }

  return { render, act };
}

module.exports = { createAdminSections };
