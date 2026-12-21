const crypto = require('node:crypto');
const { RateLimiter } = require('../lib/rateLimiter');
const { randomToken, safeEqual } = require('../lib/crypto');
const { parseEntryLines, entriesToLines, MODES } = require('../panels');
const { createAdminSections } = require('./adminSections');

const COOKIE = 'russy_admin';
const SESSION_MS = 8 * 3_600_000;
const PASS_KEY = 'admin_panel_password';
const MUSIC_KEY = 'admin_music_settings';
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Robots-Tag': 'noindex',
};

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const when = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 32).toString('hex')}`;
}

function checkHash(stored, password) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  return safeEqual(crypto.scryptSync(password, salt, 32).toString('hex'), hash);
}

function createAdmin({ config, store, music, counter, announce, panels, verification, access, giveaways, polls, applications, xp, reasons, notice, warnings, invites, logs, afk, tempVoice, goodday, ephemeral, hierarchy, log, now = Date.now }) {
  const sessions = new Map();
  const loginLimiter = new RateLimiter({ limit: 8, windowMs: 15 * 60_000, now });
  const settings = config.music;
  const user = () => config.admin.user;

  function loadMusicSettings() {
    let saved;
    try {
      saved = JSON.parse(store.getMeta(MUSIC_KEY) || 'null');
    } catch {
      saved = null;
    }
    if (!saved) return;
    if (typeof saved.enabled === 'boolean') settings.enabled = saved.enabled;
    if (Number.isFinite(saved.intervalMinutes)) settings.intervalMs = Math.min(1440, Math.max(5, saved.intervalMinutes)) * 60_000;
    if (Number.isFinite(saved.perChannel)) settings.perChannel = Math.min(100, Math.max(1, Math.floor(saved.perChannel)));
    if (typeof saved.pingRoleId === 'string' && /^\d{0,25}$/.test(saved.pingRoleId)) settings.pingRoleId = saved.pingRoleId;
  }

  const usingDefault = () => !store.getMeta(PASS_KEY);

  function passwordOk(password) {
    const stored = store.getMeta(PASS_KEY);
    if (stored) return checkHash(stored, password);
    return safeEqual(password, config.admin.password);
  }

  const clientIp = (request) => String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || '').split(',').pop().trim();

  function sessionOf(request) {
    const raw = String(request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
    const token = raw ? raw.slice(COOKIE.length + 1) : null;
    const session = token ? sessions.get(token) : null;
    if (!session) return null;
    if (session.expires < now()) {
      sessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function send(response, status, body, extra = {}) {
    response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...HEADERS, ...extra });
    response.end(body);
  }

  const redirect = (response, extra = {}) => {
    response.writeHead(303, { Location: '/admin', ...HEADERS, ...extra });
    response.end('');
  };

  const STYLE = `<style>*{box-sizing:border-box}body{margin:0;background:#0d1117;color:#e6edf3;font:15px/1.5 system-ui,Segoe UI,sans-serif}
header{display:flex;justify-content:space-between;align-items:center;padding:14px 24px;border-bottom:1px solid #30363d;background:#161b22}
h1{font-size:1.05rem;margin:0;letter-spacing:.04em}h2{font-size:1rem;margin:0 0 12px;color:#d4af37}main{max-width:1000px;margin:0 auto;padding:24px;display:grid;gap:18px}
section{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:18px}label{display:block;margin:10px 0 4px;color:#9da7b3;font-size:.85rem}
input[type=text],input[type=password],input[type=number],textarea{width:100%;padding:9px 10px;border-radius:6px;border:1px solid #30363d;background:#0d1117;color:#e6edf3;font:inherit}
textarea{min-height:90px}button{padding:9px 16px;border-radius:6px;border:1px solid #d4af37;background:#d4af37;color:#111;font-weight:600;cursor:pointer;margin-top:12px}
button.ghost{background:transparent;color:#d4af37}table{width:100%;border-collapse:collapse;font-size:.9rem}td,th{padding:6px 8px;border-bottom:1px solid #30363d;text-align:left}
th{color:#9da7b3;font-weight:500}.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}.flash{padding:10px 14px;border-radius:8px;background:#12261a;border:1px solid #2ea043}
.warn{padding:10px 14px;border-radius:8px;background:#2d1517;border:1px solid #f85149;color:#ffb4ae}.muted{color:#9da7b3;font-size:.85rem}.inline{display:inline}.inline button{margin:0}
.check{display:flex;gap:8px;align-items:center;margin-top:10px}.check input{width:auto}</style>`;

  const shell = (title, body) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>${STYLE}</head><body>${body}</body></html>`;

  function loginPage(message = '') {
    return shell('RUSS Admin', `<main style="max-width:380px;margin-top:80px"><section><h2>RUSS · Admin</h2>${message ? `<div class="warn">${esc(message)}</div>` : ''}
<form method="post" action="/admin/login"><label>Usuário</label><input type="text" name="user" autocomplete="username" required>
<label>Senha</label><input type="password" name="password" autocomplete="current-password" required><button type="submit">Entrar</button></form></section></main>`);
  }

  function form(session, action, inner, label, ghost = false) {
    return `<form method="post" action="/admin/${action}"><input type="hidden" name="csrf" value="${esc(session.csrf)}">${inner}<button type="submit"${ghost ? ' class="ghost"' : ''}>${esc(label)}</button></form>`;
  }

  function panelsSection(session, editKey) {
    const all = panels ? panels.list() : [];
    const editing = editKey ? all.find((panel) => panel.key === editKey) : null;
    const rows = all.map((panel) => `<tr><td><code>${esc(panel.key)}</code></td><td>${esc(panel.mode)}${panel.single ? ' (1 escolha)' : ''}</td><td>${panel.channelId ? esc(panel.channelId) : '<em>sem canal</em>'}</td><td>${panel.messageId ? 'publicado' : 'não publicado'}</td><td><a href="/admin?edit=${encodeURIComponent(panel.key)}" style="color:#d4af37">Editar</a> ${form(session, 'panel-publish', `<input type="hidden" name="key" value="${esc(panel.key)}">`, 'Publicar', true).replace('<form ', '<form class="inline" ')} ${form(session, 'panel-delete', `<input type="hidden" name="key" value="${esc(panel.key)}">`, 'Apagar', true).replace('<form ', '<form class="inline" ')}</td></tr>`).join('');
    const value = (field, fallback = '') => esc(editing ? editing[field] ?? fallback : fallback);
    const status = verification ? verification.status() : { tracked: 0, enabled: false };
    return `<section><h2>Painéis de cargos e verificação</h2><table><tr><th>Chave</th><th>Modo</th><th>Canal</th><th>Situação</th><th>Ações</th></tr>${rows || '<tr><td colspan="5">Nenhum painel.</td></tr>'}</table>
<div style="margin-top:12px">${form(session, 'panel-publish-all', '', 'Publicar todos os painéis', true)}</div>
<p class="muted">Verificação: ${status.enabled ? 'ligada' : 'desligada'}, ${status.tracked} membro(s) recebendo lembretes por DM.</p></section>
<section><h2>${editing ? `Editar painel: ${esc(editing.key)}` : 'Criar painel'}</h2>${form(session, 'panel-save', `<div class="row"><div><label>Chave (minúsculas, números, hífen)</label><input type="text" name="key" value="${value('key')}" ${editing ? 'readonly' : ''} required></div>
<div><label>ID do canal</label><input type="text" name="channelId" value="${value('channelId')}" pattern="\\d*"></div>
<div><label>Modo</label><select name="mode" style="width:100%;padding:9px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px">${MODES.map((mode) => `<option value="${mode}"${editing?.mode === mode ? ' selected' : ''}>${mode}</option>`).join('')}</select></div>
<div><label>Cargo exigido (opcional)</label><input type="text" name="requireRoleId" value="${value('requireRoleId')}" pattern="\\d*"></div></div>
<label>Título</label><input type="text" name="title" maxlength="256" value="${value('title')}">
<label>Descrição</label><textarea name="description" maxlength="4000" style="min-height:200px">${value('description')}</textarea>
<div class="row"><div><label>Imagem (link https)</label><input type="text" name="image" value="${value('image')}"></div><div><label>Rodapé</label><input type="text" name="footer" value="${value('footer')}"></div><div><label>Cor (hexadecimal)</label><input type="text" name="color" value="${esc(editing ? editing.color.toString(16).padStart(6, '0') : 'D4AF37')}" pattern="[0-9a-fA-F]{6}"></div><div><label>Texto do menu</label><input type="text" name="placeholder" value="${value('placeholder')}"></div></div>
<label>Cargos, uma linha por opção: emoji|nome|ID do cargo</label><textarea name="entries">${esc(editing ? entriesToLines(editing.entries) : '')}</textarea>
<div class="check"><input type="checkbox" name="single" value="1" id="pn1"${editing?.single ? ' checked' : ''}><label for="pn1" style="margin:0">Permitir só uma escolha</label></div>
<div class="check"><input type="checkbox" name="mention" value="1" id="pn2"${editing?.mentionNewMembers ? ' checked' : ''}><label for="pn2" style="margin:0">Marcar cada membro novo neste canal e apagar a marcação quando ele usar o painel</label></div>`, 'Salvar e publicar')}
<p class="muted">Salvar já publica ou atualiza a mensagem no canal.</p></section>`;
  }

  let sections = null;

  function dashboard(session, editKey, query = new URLSearchParams()) {
    const report = music.report();
    const topLikes = store.sql(`SELECT h.title, h.artist, h.channel_id, COUNT(l.user_id) AS likes FROM music_likes l JOIN music_history h ON h.id = l.history_id GROUP BY l.history_id ORDER BY likes DESC, h.id DESC LIMIT 10`).all();
    const totals = {
      tracks: Number(store.sql('SELECT COUNT(*) total FROM music_history').get().total),
      likes: Number(store.sql('SELECT COUNT(*) total FROM music_likes').get().total),
      subscribers: Number(store.sql('SELECT COUNT(DISTINCT user_id) total FROM music_subs').get().total),
    };
    const channels = (report.channels || []).map((entry) => {
      const last = store.musicLast(entry.id);
      return `<tr><td>#${esc(entry.name)}</td><td>${esc(entry.genres.join(' + '))}</td><td>${store.musicCount(entry.id)}</td><td>${store.musicSubs(entry.id).length}</td><td>${last ? when(last.posted_at) : '—'}</td></tr>`;
    }).join('');
    const punishments = ['jail', 'mute'].flatMap((kind) => store.listActivePunishments(kind).map((row) => `<tr><td>${kind === 'jail' ? 'Prisão' : 'Mute'}</td><td>${esc(row.user_id)}</td><td>${row.expires_at ? when(row.expires_at) : 'sem prazo'}</td><td>${esc(clip(row.reason || '—', 80))}</td></tr>`)).join('');
    const flash = session.flash ? `<div class="flash">${esc(session.flash)}</div>` : '';
    const live = sessions.get(session.token);
    if (live) live.flash = null;
    const warn = usingDefault() ? '<div class="warn"><strong>Senha padrão em uso (admin / 1234).</strong> Qualquer pessoa que descobrir este endereço consegue entrar. Troque a senha abaixo agora.</div>' : '';
    return shell('RUSS Admin', `<header><h1>RUSS · Painel Admin</h1>${form(session, 'logout', '', 'Sair', true).replace('<form ', '<form class="inline" ')}</header><main>${warn}${flash}
<section><h2>Resumo</h2><div class="row"><div><div class="muted">Faixas postadas</div><strong>${totals.tracks}</strong></div><div><div class="muted">Curtidas</div><strong>${totals.likes}</strong></div><div><div class="muted">Inscritos nas notificações</div><strong>${totals.subscribers}</strong></div><div><div class="muted">Música</div><strong>${settings.enabled ? 'ligada' : 'desligada'}</strong></div></div></section>
<section><h2>Música: configuração</h2>${form(session, 'music', `<div class="row"><div><label>Intervalo (minutos, 5 a 1440)</label><input type="number" name="intervalMinutes" min="5" max="1440" value="${Math.round(settings.intervalMs / 60_000)}"></div>
<div><label>Faixas por canal (1 a 100)</label><input type="number" name="perChannel" min="1" max="100" value="${settings.perChannel}"></div>
<div><label>ID do cargo a marcar em toda rodada (vazio = ninguém)</label><input type="text" name="pingRoleId" value="${esc(settings.pingRoleId || '')}" pattern="\\d*"></div></div>
<div class="check"><input type="checkbox" name="enabled" value="1" id="en"${settings.enabled ? ' checked' : ''}><label for="en" style="margin:0">Recomendações automáticas ligadas</label></div>`, 'Salvar')}
<p class="muted">Vale na hora e fica salvo no banco; sobrepõe as variáveis do Railway (MUSIC_*) até você mudar aqui de novo.</p>
<div style="display:flex;gap:10px;flex-wrap:wrap">${form(session, 'music-cycle', '', 'Rodar uma rodada agora', true)}${form(session, 'music-panel', '', 'Publicar/atualizar painel de notificações', true)}</div></section>
<section><h2>Música: canais</h2><table><tr><th>Canal</th><th>Gênero</th><th>Faixas</th><th>Inscritos</th><th>Última postagem</th></tr>${channels || '<tr><td colspan="5">Nenhum canal reconhecido ainda.</td></tr>'}</table></section>
<section><h2>Mais curtidas</h2><table><tr><th>Faixa</th><th>Artista</th><th>Curtidas</th></tr>${topLikes.map((row) => `<tr><td>${esc(clip(row.title, 70))}</td><td>${esc(clip(row.artist, 50))}</td><td>${row.likes}</td></tr>`).join('') || '<tr><td colspan="3">Sem curtidas ainda.</td></tr>'}</table></section>
<section><h2>Aviso</h2>${form(session, 'aviso', `<label>Título</label><input type="text" name="titulo" maxlength="250" required><label>Texto</label><textarea name="texto" maxlength="4000" required></textarea>
<div class="row"><div><label>ID do cargo a marcar (opcional)</label><input type="text" name="cargo" pattern="\\d*"></div></div><div class="check"><input type="checkbox" name="fixar" value="1" id="fx"><label for="fx" style="margin:0">Fixar a mensagem</label></div>`, 'Postar no canal de avisos')}</section>
${panelsSection(session, editKey)}
${sections ? sections.render(session, query) : ''}
<section><h2>Contador</h2><p class="muted">Atualiza a mensagem de estatísticas agora.</p>${form(session, 'counter', '', 'Atualizar contador', true)}</section>
<section><h2>Prisão e mute ativos</h2><table><tr><th>Tipo</th><th>ID do membro</th><th>Até</th><th>Motivo</th></tr>${punishments || '<tr><td colspan="4">Nenhum ativo.</td></tr>'}</table><p class="muted">Para aplicar ou liberar, use /jail, /unjail, /mute e /unmute no Discord.</p></section>
<section><h2>Alterar senha do painel</h2>${form(session, 'password', '<label>Senha atual</label><input type="password" name="current" autocomplete="current-password" required><label>Nova senha (mínimo 8 caracteres)</label><input type="password" name="next" autocomplete="new-password" minlength="8" required>', 'Trocar senha')}</section></main>`);
  }

  function startSession(response) {
    const token = randomToken(32);
    sessions.set(token, { csrf: randomToken(16), expires: now() + SESSION_MS, flash: null });
    if (sessions.size > 50) for (const [key, value] of sessions) if (value.expires < now()) sessions.delete(key);
    return `${COOKIE}=${token}; Path=/admin; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Strict`;
  }

  const roleId = (value) => (/^\d{5,25}$/.test(String(value || '').trim()) ? String(value).trim() : '');

  async function act(session, action, body) {
    if (action === 'music') {
      const interval = Math.min(1440, Math.max(5, Number(body.get('intervalMinutes')) || 30));
      const perChannel = Math.min(100, Math.max(1, Math.floor(Number(body.get('perChannel')) || 40)));
      const ping = String(body.get('pingRoleId') || '').trim();
      if (ping && !roleId(ping)) return 'ID de cargo inválido.';
      const next = { enabled: body.get('enabled') === '1', intervalMinutes: interval, perChannel, pingRoleId: ping };
      store.setMeta(MUSIC_KEY, JSON.stringify(next));
      loadMusicSettings();
      return `Música salva: ${next.enabled ? 'ligada' : 'desligada'}, a cada ${interval} min, ${perChannel} faixas por canal.`;
    }
    if (action === 'music-cycle') {
      const result = await music.cycle({ force: true });
      if (result.busy) return 'Já existe uma rodada em andamento.';
      return `Rodada concluída: ${result.posted.length} faixas postadas${result.failed.length ? `, ${result.failed.length} aviso(s): ${result.failed.slice(0, 3).map((item) => `#${item.name} ${item.why}`).join('; ')}` : ''}.`;
    }
    if (action === 'music-panel') return music.publishPanel(settings.panelChannelId);
    if (action === 'aviso') {
      const cargo = String(body.get('cargo') || '').trim();
      if (cargo && !roleId(cargo)) return 'ID de cargo inválido.';
      return announce.postNotice({ title: body.get('titulo'), text: body.get('texto'), pin: body.get('fixar') === '1', roleId: cargo || null });
    }
    if (action === 'panel-save') {
      const colorText = String(body.get('color') || '').replace('#', '');
      const saved = panels.upsert({
        key: body.get('key'),
        channelId: body.get('channelId'),
        mode: body.get('mode'),
        requireRoleId: body.get('requireRoleId'),
        title: body.get('title'),
        description: body.get('description'),
        image: body.get('image'),
        footer: body.get('footer'),
        placeholder: body.get('placeholder'),
        color: /^[0-9a-f]{6}$/i.test(colorText) ? parseInt(colorText, 16) : 13938487,
        entries: parseEntryLines(body.get('entries')),
        single: body.get('single') === '1',
        mentionNewMembers: body.get('mention') === '1',
      });
      return panels.publish(saved.key);
    }
    if (action === 'panel-publish') return panels.publish(String(body.get('key') || ''));
    if (action === 'panel-publish-all') return (await panels.publishAll()).join(' | ');
    if (action === 'panel-delete') return panels.remove(String(body.get('key') || ''));
    if (action === 'counter') {
      await counter.refreshNow();
      return 'Contador atualizado.';
    }
    if (action === 'password') {
      const next = String(body.get('next') || '');
      if (!passwordOk(String(body.get('current') || ''))) return 'Senha atual incorreta.';
      if (next.length < 8) return 'A nova senha precisa ter pelo menos 8 caracteres.';
      store.setMeta(PASS_KEY, hashPassword(next));
      sessions.clear();
      return null;
    }
    if (sections) {
      const handled = await sections.act(action, body);
      if (handled !== undefined) return handled;
    }
    return 'Ação desconhecida.';
  }

  async function handle(request, response, url, readBody) {
    const path = url.pathname.replace(/\/+$/, '') || '/admin';
    const session = sessionOf(request);
    if (request.method === 'GET' && path === '/admin') return send(response, 200, session ? dashboard(session, url.searchParams.get('edit'), url.searchParams) : loginPage());
    if (request.method !== 'POST') return send(response, 404, loginPage());
    const body = new URLSearchParams((await readBody(request, 65_536)).toString('utf8'));
    if (path === '/admin/login') {
      if (!loginLimiter.allow(`login:${clientIp(request)}`)) return send(response, 429, loginPage('Muitas tentativas. Aguarde 15 minutos.'));
      const okUser = safeEqual(String(body.get('user') || ''), user());
      const okPass = passwordOk(String(body.get('password') || ''));
      if (!okUser || !okPass) {
        log.warn(`Admin: login recusado (${clientIp(request)}).`);
        return send(response, 401, loginPage('Usuário ou senha incorretos.'));
      }
      log.info(`Admin: login (${clientIp(request)}).`);
      return redirect(response, { 'Set-Cookie': startSession(response) });
    }
    if (!session) return send(response, 401, loginPage('Sessão expirada. Entre de novo.'));
    if (!safeEqual(String(body.get('csrf') || ''), session.csrf)) return send(response, 403, loginPage('Formulário inválido. Entre de novo.'));
    const action = path.replace('/admin/', '');
    if (action === 'logout') {
      sessions.delete(session.token);
      return redirect(response, { 'Set-Cookie': `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    let flash;
    try {
      flash = await act(session, action, body);
    } catch (error) {
      log.error('Admin:', error);
      flash = `Falhou: ${clip(error.message || error, 160)}`;
    }
    if (action === 'password' && flash === null) {
      log.info('Admin: senha do painel alterada.');
      return send(response, 200, loginPage('Senha alterada. Entre com a nova senha.'), { 'Set-Cookie': `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    const live = sessions.get(session.token);
    if (live) live.flash = flash;
    return redirect(response);
  }

  if (access && giveaways && polls && applications) sections = createAdminSections({ config, access, giveaways, polls, applications, xp, reasons, notice, warnings, invites, logs, afk, tempVoice, goodday, ephemeral, hierarchy, esc, clip, when, form });
  loadMusicSettings();
  return { handle, loadMusicSettings, usingDefault };
}

module.exports = { createAdmin, hashPassword, checkHash };
