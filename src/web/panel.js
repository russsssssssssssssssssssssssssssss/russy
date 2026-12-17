const crypto = require('node:crypto');
const { randomToken, safeEqual } = require('../lib/crypto');
const { PLATFORMS, PLATFORM_KEYS } = require('../platforms');
const { esc } = require('./pages');
const { layout, overview, number, feedDecisions, feedPublications } = require('./views');

const SESSION = 'russy_panel';
const STATE = 'russy_panel_state';
const AUTHORIZE = 'https://discord.com/oauth2/authorize';
const API = 'https://discord.com/api';
const ACTIONS = ['approve', 'reject', 'changes', 'revoke', 'disconnect'];
const STATUS_LABELS = {
  pending: '⏳ Pendente', approved: '✅ Aprovado', processing: '⏳ Processando', awaiting_details: '📝 Incompleto',
  rejected: '❌ Rejeitado', changes_requested: '🔄 Alterações', revoked: '🚫 Revogado', disconnected: '🔗 Desvinculado',
};
const ALLOWED = {
  approve: ['pending'], reject: ['pending'], changes: ['pending'], revoke: ['approved'],
  disconnect: ['awaiting_details', 'pending', 'approved', 'changes_requested', 'rejected', 'revoked'],
};

const PANEL_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://discord.com; base-uri 'none'; frame-ancestors 'none'",
};

function readCookie(request, name) {
  const match = String(request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function createPanel({ config, http, staff, log, now = Date.now }) {
  const secret = config.panelSecret || (config.panel.clientSecret ? crypto.createHmac('sha256', config.panel.clientSecret).update('russy:staff-panel-session').digest('hex') : null);
  const missing = [!config.panel.clientSecret && 'DISCORD_CLIENT_SECRET', !config.publicUrl && 'PUBLIC_BASE_URL'].filter(Boolean);
  const enabled = Boolean(secret && config.publicUrl && config.panel.clientSecret && staff);
  const redirectUri = config.publicUrl ? `${config.publicUrl}/painel/callback` : null;
  const sign = (value) => crypto.createHmac('sha256', secret).update(value).digest('base64url');
  const cookie = (name, value, maxAge) => `${name}=${value}; Path=/painel; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

  function session(request) {
    const raw = readCookie(request, SESSION);
    if (!raw) return null;
    const [userId, expires, signature] = raw.split('.');
    if (!/^\d{5,25}$/.test(userId || '') || !(Number(expires) > now()) || !safeEqual(sign(`${userId}.${expires}`), signature || '')) return null;
    return { userId, raw, csrf: sign(`csrf:${raw}`) };
  }

  function page(title, body) {
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} • RUSS</title>
<style>body{margin:0;background:#0a0f1c;color:#f3ead2;font:15px/1.5 system-ui,sans-serif;padding:24px}
h1{color:#d4af37;font-size:1.4rem;margin:0 0 4px}a{color:#d4af37}nav a{margin-right:12px}
.msg{background:#0b1f3a;border:1px solid #d4af37;border-radius:8px;padding:10px 14px;margin:14px 0}
table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border-bottom:1px solid #1f3352;padding:8px;text-align:left;vertical-align:top}
th{color:#d4af37;font-weight:600}code{background:#1f3352;padding:1px 5px;border-radius:4px}
form{display:inline-block;margin:2px 4px 2px 0}input[type=text]{background:#0a0f1c;color:#f3ead2;border:1px solid #1f3352;border-radius:6px;padding:4px 6px;width:150px}
button{background:#d4af37;color:#0a0f1c;border:0;border-radius:6px;padding:5px 10px;font-weight:600;cursor:pointer}
button.danger{background:#b3413a;color:#fff}button.plain{background:#1f3352;color:#f3ead2}small{opacity:.75}</style></head>
<body><h1>🛠️ RUSS • Painel da Staff</h1>${body}</body></html>`;
  }

  function send(response, status, body, extra = {}) {
    response.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store', 'Strict-Transport-Security': 'max-age=31536000', ...PANEL_HEADERS, ...extra,
    });
    response.end(body);
  }

  const redirect = (response, location, extra = {}) => send(response, 303, '', { Location: location, ...extra });

  function login(response) {
    const state = randomToken(24);
    const url = new URL(AUTHORIZE);
    url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'identify', state, prompt: 'none' }).toString();
    return redirect(response, url.toString(), { 'Set-Cookie': cookie(STATE, state, 600) });
  }

  async function callback(request, response, url) {
    const state = readCookie(request, STATE);
    const code = url.searchParams.get('code');
    const clear = cookie(STATE, '', 0);
    if (!state || !code || !safeEqual(state, url.searchParams.get('state') || '')) {
      return send(response, 400, page('Erro', '<p class="msg">Login inválido ou expirado. <a href="/painel">Tente de novo</a>.</p>'), { 'Set-Cookie': clear });
    }
    const token = await http.request('Discord', `${API}/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.panel.clientSecret, grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
    });
    const user = await http.request('Discord', `${API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } });
    await http.request('Discord', `${API}/oauth2/token/revoke`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.panel.clientSecret, token: token.access_token, token_type_hint: 'access_token' }),
    }).catch((error) => log.warn('Token do painel não revogado:', error));
    if (!user?.id || !(await staff.isStaff(String(user.id)))) {
      return send(response, 403, page('Sem acesso', '<p class="msg">Esta conta do Discord não tem cargo de Owner ou Mod no servidor RUSS.</p>'), { 'Set-Cookie': clear });
    }
    const expires = now() + config.panel.sessionHours * 3_600_000;
    const value = `${user.id}.${expires}`;
    log.info(`Painel web: login de ${user.id}.`);
    return redirect(response, '/painel', { 'Set-Cookie': [clear, cookie(SESSION, `${value}.${sign(value)}`, config.panel.sessionHours * 3600)] });
  }

  function actionForms(creator, csrf) {
    const hidden = `<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="platform" value="${esc(creator.platform)}"><input type="hidden" name="user" value="${esc(creator.user_id)}">`;
    const forms = [];
    const form = (action, label, style, withReason) => `<form method="post" action="/painel/acao">${hidden}<input type="hidden" name="action" value="${action}">${withReason ? '<input type="text" name="reason" placeholder="Motivo" required minlength="3" maxlength="500">' : ''}<button class="${style}">${label}</button></form>`;
    if (ALLOWED.approve.includes(creator.status)) forms.push(form('approve', 'Aprovar', '', false));
    if (ALLOWED.reject.includes(creator.status)) forms.push(form('reject', 'Rejeitar', 'danger', true), form('changes', 'Pedir alterações', 'plain', true));
    if (ALLOWED.revoke.includes(creator.status)) forms.push(form('revoke', 'Revogar', 'danger', true));
    if (ALLOWED.disconnect.includes(creator.status)) forms.push(form('disconnect', 'Desvincular', 'plain', true));
    return forms.join('') || '—';
  }

  function extraSection(csrf) {
    const rows = (staff.extras ? staff.extras() : []).map((account) => {
      const form = (action, label, style) => `<form method="post" action="/painel/canal"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="id" value="${esc(account.id)}"><input type="hidden" name="action" value="${action}"><button class="${style}">${label}</button></form>`;
      return `<tr><td><code>${esc(account.added_by)}</code></td>
<td><a href="${esc(account.profile_url)}" target="_blank" rel="noopener noreferrer">${esc(account.name)}</a></td>
<td>${Number.isFinite(account.followers) ? esc(account.followers.toLocaleString('pt-BR')) : '—'}</td>
<td>${esc(account.description || '—')}</td>
<td>${form('approve', 'Aprovar', '')}${form('reject', 'Rejeitar', 'danger')}</td></tr>`;
    }).join('');
    if (!rows) return '';
    return `<div class="card" style="margin-bottom:16px"><h2>📺 Canais extras de YouTube pendentes</h2><div class="scroll"><table><thead><tr><th>Membro</th><th>Canal</th><th>Seguidores</th><th>Descrição</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }

  async function actChannel(request, response, current, readBody) {
    const form = new URLSearchParams((await readBody(request, 4096)).toString('utf8'));
    if (!safeEqual(form.get('csrf') || '', current.csrf)) return send(response, 403, page('Erro', '<p class="msg">Sessão inválida. <a href="/painel">Recarregue o painel</a>.</p>'));
    const action = form.get('action');
    const id = form.get('id') || '';
    if (!['approve', 'reject'].includes(action) || !/^\d{1,12}$/.test(id)) return redirect(response, '/painel?msg=Ação inválida.');
    const result = await staff.decideExtra(current.userId, action, id);
    return redirect(response, `/painel?msg=${encodeURIComponent(result)}`);
  }

  const emptyMetrics = () => ({
    perDay: [], statusTotals: {}, platformTotals: {}, channelTotals: {}, publicationsByPlatform: {}, top: [], recentPublications: [], recentDecisions: [],
    likes: 0, publicationsTotal: 0, publicationsWeek: 0,
  });

  function creatorRows(rows, csrf) {
    return rows.map((creator) => `<tr>
<td>${esc(creator.username || '—')}<br><small><code>${esc(creator.user_id)}</code></small></td>
<td>${PLATFORMS[creator.platform].emoji} ${PLATFORMS[creator.platform].label}</td>
<td>${creator.profile_url ? `<a href="${esc(creator.profile_url)}" target="_blank" rel="noopener noreferrer">${esc(creator.handle || creator.creator_name || 'perfil')}</a>` : esc(creator.handle || '—')}${creator.description ? `<br><small>${esc(creator.description)}</small>` : ''}</td>
<td>${Number.isFinite(creator.followers) ? esc(creator.followers.toLocaleString('pt-BR')) : '—'}<br><small>${creator.followers_verified ? 'verificado pela plataforma' : 'declarado'}</small></td>
<td>${creator.bio_code ? `<code>${esc(creator.bio_code)}</code>` : '—'}</td>
<td><span class="pill">${STATUS_LABELS[creator.status] || esc(creator.status)}</span>${creator.review_reason ? `<br><small>${esc(creator.review_reason)}</small>` : ''}</td>
<td>${actionForms(creator, csrf)}</td></tr>`).join('');
  }

  function approvalsView(current, url) {
    const status = Object.keys(STATUS_LABELS).includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'pending';
    const platform = PLATFORMS[url.searchParams.get('platform')] ? url.searchParams.get('platform') : null;
    const rows = staff.list({ status, platform });
    const base = '/painel/aprovacoes';
    const statusChips = ['pending', 'approved', 'changes_requested', 'rejected', 'revoked', 'disconnected']
      .map((key) => `<a class="${key === status ? 'on' : ''}" href="${base}?status=${key}${platform ? `&platform=${platform}` : ''}">${STATUS_LABELS[key]}</a>`).join('');
    const platformChips = [`<a class="${platform ? '' : 'on'}" href="${base}?status=${status}">Todas</a>`,
      ...Object.entries(PLATFORMS).map(([key, item]) => `<a class="${key === platform ? 'on' : ''}" href="${base}?status=${status}&platform=${key}">${item.emoji} ${item.label}</a>`)].join('');
    const modes = ['instagram', 'tiktok'].map((key) => `${PLATFORMS[key].label}: ${esc(staff.mode(key))}`).join(' • ');
    const body = `${extraSection(current.csrf)}<div class="card"><div class="chips">${statusChips}</div><div class="chips">${platformChips}</div>
<p class="mute">Modo: ${modes}. Instagram e TikTok: abra o perfil e confira se o <b>código na bio</b> aparece e se os seguidores batem com o informado antes de aprovar.</p>
<div class="scroll"><table><thead><tr><th>Membro</th><th>Rede</th><th>Perfil</th><th>Seguidores</th><th>Código na bio</th><th>Estado</th><th>Ações</th></tr></thead>
<tbody>${creatorRows(rows, current.csrf) || '<tr><td colspan="7" class="empty">Nenhum cadastro neste filtro.</td></tr>'}</tbody></table></div></div>`;
    return layout('approvals', 'Aprovações', 'Cadastros de criadores e canais extras', body, current.userId, url.searchParams.get('msg'));
  }

  function overviewView(current, url) {
    const metrics = staff.metrics ? staff.metrics() : emptyMetrics();
    const pending = staff.list({ status: 'pending' });
    const extras = staff.extras ? staff.extras() : [];
    const queue = (pending.length || extras.length)
      ? `${extraSection(current.csrf)}${pending.length ? `<div class="card" style="margin-bottom:16px"><h2>⏳ Cadastros pendentes <span class="tag">${pending.length}</span></h2><div class="scroll"><table><thead><tr><th>Membro</th><th>Rede</th><th>Perfil</th><th>Seguidores</th><th>Código na bio</th><th>Estado</th><th>Ações</th></tr></thead><tbody>${creatorRows(pending.slice(0, 5), current.csrf)}</tbody></table></div>${pending.length > 5 ? '<p><a href="/painel/aprovacoes?status=pending">Ver todos os pendentes →</a></p>' : ''}</div>` : ''}`
      : '<div class="card" style="margin-bottom:16px"><span class="mute">✅ Nada aguardando análise.</span></div>';
    return layout('overview', 'Visão geral', 'Métricas em tempo real do programa de criadores', overview(metrics, pending.length, extras, queue), current.userId, url.searchParams.get('msg'), 60);
  }

  function channelsView(current, url) {
    const accounts = staff.accounts ? staff.accounts() : [];
    const approved = staff.list({ status: 'approved' });
    const accountRows = accounts.map((account) => `<tr><td>${PLATFORMS[account.platform].emoji} ${PLATFORMS[account.platform].label}</td>
<td><a href="${esc(account.profile_url)}" target="_blank" rel="noopener noreferrer">${esc(account.name)}</a></td>
<td>${account.added_by ? `<code>${esc(account.added_by)}</code>` : '—'}</td>
<td>${Number.isFinite(account.followers) ? esc(account.followers.toLocaleString('pt-BR')) : '—'}</td>
<td><span class="pill">${account.status === 'pending' ? '⏳ Pendente' : '✅ Ativo'}</span></td></tr>`).join('');
    const creatorTable = approved.map((creator) => `<tr><td>${PLATFORMS[creator.platform].emoji} ${PLATFORMS[creator.platform].label}</td>
<td>${creator.profile_url ? `<a href="${esc(creator.profile_url)}" target="_blank" rel="noopener noreferrer">${esc(creator.creator_name || creator.handle || 'perfil')}</a>` : esc(creator.creator_name || '—')}</td>
<td><code>${esc(creator.user_id)}</code></td><td>${Number.isFinite(creator.followers) ? esc(creator.followers.toLocaleString('pt-BR')) : '—'}</td>
<td><span class="pill">${esc(creator.monitoring)}</span></td></tr>`).join('');
    const body = `<div class="card" style="margin-bottom:16px"><h2>Canais dos Owners e canais extras</h2><div class="scroll"><table><thead><tr><th>Rede</th><th>Canal</th><th>Cadastrado por</th><th>Seguidores</th><th>Estado</th></tr></thead><tbody>${accountRows || '<tr><td colspan="5" class="empty">Nenhum canal cadastrado.</td></tr>'}</tbody></table></div></div>
<div class="card"><h2>Criadores aprovados</h2><div class="scroll"><table><thead><tr><th>Rede</th><th>Perfil</th><th>Membro</th><th>Seguidores</th><th>Monitoramento</th></tr></thead><tbody>${creatorTable || '<tr><td colspan="5" class="empty">Nenhum criador aprovado.</td></tr>'}</tbody></table></div></div>`;
    return layout('channels', 'Canais', 'Tudo que o bot monitora ou divulga', body, current.userId, url.searchParams.get('msg'));
  }

  const MOD_LABELS = {
    ban: 'Banimento', unban: 'Desbanimento', kick: 'Expulsão', mute: 'Mute', unmute: 'Fim do mute', move: 'Movido de call',
    disconnect: 'Desconectado', vmute: 'Mute de voz', vunmute: 'Voz liberada',
  };

  async function moderationView(current, url) {
    const channels = staff.voice ? await staff.voice().catch(() => []) : [];
    const history = staff.modHistory ? staff.modHistory() : [];
    const hidden = `<input type="hidden" name="csrf" value="${esc(current.csrf)}">`;
    const options = channels.map((channel) => `<option value="${esc(channel.id)}">${channel.stage ? '🎤' : '🔊'} ${esc(channel.name)}</option>`).join('');
    const small = (user, action, label, style = 'plain', extra = '') => `<form method="post" action="/painel/mod">${hidden}<input type="hidden" name="user" value="${esc(user)}"><input type="hidden" name="action" value="${action}">${extra}<button class="${style}">${label}</button></form>`;
    const voiceRows = channels.filter((channel) => channel.members.length).map((channel) => `<div class="card" style="margin-bottom:14px"><h2>${channel.stage ? '🎤' : '🔊'} ${esc(channel.name)} <span class="tag">${channel.members.length}</span></h2><div class="scroll"><table><tbody>${channel.members.map((member) => `<tr>
<td><b>${esc(member.name)}</b> ${member.muted ? '<span class="tag">🔇 mutado</span>' : ''}<br><small><code>${esc(member.id)}</code></small></td>
<td><form method="post" action="/painel/mod">${hidden}<input type="hidden" name="user" value="${esc(member.id)}"><input type="hidden" name="action" value="move"><select name="channel">${options}</select> <button>Mover</button></form>
${small(member.id, 'disconnect', 'Desconectar')}${small(member.id, member.muted ? 'vunmute' : 'vmute', member.muted ? 'Liberar voz' : 'Silenciar voz')}
${small(member.id, 'mute', 'Mutar 10 min', 'plain', '<input type="hidden" name="minutes" value="10">')}${small(member.id, 'kick', 'Expulsar', 'danger')}</td></tr>`).join('')}</tbody></table></div></div>`).join('');
    const history_ = history.map((item) => `<tr><td>${esc(new Date(item.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }))}</td><td><span class="pill">${esc(MOD_LABELS[item.action] || item.action)}</span></td><td><code>${esc(item.target_id)}</code></td><td><code>${esc(item.actor_id)}</code></td><td>${esc(item.reason || '—')}</td></tr>`).join('');
    const body = `<div class="card" style="margin-bottom:16px"><h2>Ação manual</h2>
<form method="post" action="/painel/mod">${hidden}
<select name="action"><option value="ban">Banir</option><option value="unban">Desbanir</option><option value="kick">Expulsar</option><option value="mute">Mutar (castigo)</option><option value="unmute">Tirar mute</option><option value="move">Mover de call</option><option value="disconnect">Desconectar da call</option><option value="vmute">Silenciar voz</option><option value="vunmute">Liberar voz</option></select>
<input type="text" name="user" placeholder="ID do usuário" required pattern="\d{5,25}" inputmode="numeric">
<input type="text" name="minutes" placeholder="Minutos (mute)" style="width:120px">
<input type="text" name="days" placeholder="Apagar msgs (0-7 dias)" style="width:150px">
<select name="channel"><option value="">Destino (mover)</option>${options}</select>
<input type="text" name="reason" placeholder="Motivo" maxlength="400" style="width:260px"> <button>Executar</button></form>
<p class="mute">Dica: ative o Modo Desenvolvedor no Discord para copiar o ID (clique direito no membro &gt; Copiar ID).</p></div>
<h2>🔊 Quem está em call agora</h2>${voiceRows || '<div class="card"><span class="mute">Ninguém em call neste momento.</span></div>'}
<div class="card" style="margin-top:16px"><h2>Histórico de moderação</h2><div class="scroll"><table><thead><tr><th>Quando</th><th>Ação</th><th>Alvo</th><th>Por</th><th>Motivo</th></tr></thead><tbody>${history_ || '<tr><td colspan="5" class="empty">Nenhuma ação ainda.</td></tr>'}</tbody></table></div></div>`;
    return layout('moderation', 'Moderação', 'Banir, expulsar, mutar e mover membros entre calls e palcos', body, current.userId, url.searchParams.get('msg'));
  }

  async function actModeration(request, response, current, readBody) {
    const form = new URLSearchParams((await readBody(request, 4096)).toString('utf8'));
    if (!safeEqual(form.get('csrf') || '', current.csrf)) return send(response, 403, page('Erro', '<p class="msg">Sessão inválida. <a href="/painel">Recarregue o painel</a>.</p>'));
    const action = form.get('action');
    if (!staff.moderate || !MOD_LABELS[action]) return redirect(response, '/painel/moderacao?msg=Ação inválida.');
    let result;
    try {
      result = await staff.moderate(current.userId, action, {
        userId: (form.get('user') || '').trim(), reason: (form.get('reason') || '').trim(), minutes: form.get('minutes'), deleteDays: form.get('days'), channelId: form.get('channel'),
      });
    } catch (error) {
      log.warn('Moderação pelo painel falhou:', error);
      result = `Não consegui executar: ${String(error.message || error).slice(0, 160)}`;
    }
    return redirect(response, `/painel/moderacao?msg=${encodeURIComponent(result)}`);
  }

  function activityView(current, url) {
    const metrics = staff.metrics ? staff.metrics() : emptyMetrics();
    const body = `<div class="grid three"><div class="card"><h2>Decisões da Staff</h2>${feedDecisions(metrics.recentDecisions)}</div>
<div class="card"><h2>Últimas divulgações</h2>${feedPublications(metrics.recentPublications)}</div>
<div class="card"><h2>Divulgações por plataforma</h2>${PLATFORM_KEYS.map((key) => `<div class="hbar"><div class="row"><span>${PLATFORMS[key].emoji} ${PLATFORMS[key].label}</span><b>${number(metrics.publicationsByPlatform[key] || 0)}</b></div></div>`).join('')}</div></div>`;
    return layout('activity', 'Atividade', 'Histórico recente de decisões e divulgações', body, current.userId, url.searchParams.get('msg'), 60);
  }

  async function act(request, response, current, readBody) {
    const form = new URLSearchParams((await readBody(request, 8192)).toString('utf8'));
    if (!safeEqual(form.get('csrf') || '', current.csrf)) return send(response, 403, page('Erro', '<p class="msg">Sessão inválida. <a href="/painel">Recarregue o painel</a>.</p>'));
    const action = form.get('action');
    const platform = form.get('platform');
    const userId = form.get('user') || '';
    const reason = (form.get('reason') || '').trim().slice(0, 500);
    if (!ACTIONS.includes(action) || !PLATFORMS[platform] || !/^\d{5,25}$/.test(userId)) return redirect(response, '/painel?msg=Ação inválida.');
    if (action !== 'approve' && reason.length < 3) return redirect(response, '/painel?msg=Escreva o motivo.');
    const result = action === 'approve'
      ? await staff.approve(current.userId, platform, userId)
      : await staff.decide(current.userId, action, platform, userId, reason);
    return redirect(response, `/painel?msg=${encodeURIComponent(result)}`);
  }

  async function handle(request, response, url, readBody) {
    if (!enabled) {
      const list = missing.map((name) => `<code>${name}</code>`).join(' e ') || 'as variáveis do painel';
      return send(response, 503, page('Painel desativado', `<p class="msg">Painel web desativado: o bot não encontrou ${list} no Railway. Confira se o nome está exatamente assim, sem espaços, e clique em Deploy depois de salvar.</p>`));
    }
    if (url.pathname === '/painel/callback') return callback(request, response, url);
    if (url.pathname === '/painel/sair') return redirect(response, '/', { 'Set-Cookie': cookie(SESSION, '', 0) });
    const current = session(request);
    if (!current || !(await staff.isStaff(current.userId))) {
      if (request.method !== 'GET') return send(response, 403, page('Erro', '<p class="msg">Faça login de novo.</p>'));
      return login(response);
    }
    if (request.method === 'POST' && url.pathname === '/painel/acao') return act(request, response, current, readBody);
    if (request.method === 'POST' && url.pathname === '/painel/canal') return actChannel(request, response, current, readBody);
    if (request.method === 'GET' && url.pathname === '/painel') {
      return send(response, 200, url.searchParams.has('status') || url.searchParams.has('platform') ? approvalsView(current, url) : overviewView(current, url));
    }
    if (request.method === 'GET' && url.pathname === '/painel/aprovacoes') return send(response, 200, approvalsView(current, url));
    if (request.method === 'GET' && url.pathname === '/painel/canais') return send(response, 200, channelsView(current, url));
    if (request.method === 'GET' && url.pathname === '/painel/moderacao') return send(response, 200, await moderationView(current, url));
    if (request.method === 'POST' && url.pathname === '/painel/mod') return actModeration(request, response, current, readBody);
    if (request.method === 'GET' && url.pathname === '/painel/atividade') return send(response, 200, activityView(current, url));
    return send(response, 404, page('Não encontrado', '<p class="msg">Página não encontrada. <a href="/painel">Voltar</a>.</p>'));
  }

  return { handle, enabled };
}

module.exports = { createPanel };
