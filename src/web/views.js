const { PLATFORMS, PLATFORM_KEYS } = require('../platforms');
const { esc } = require('./pages');

const NAV = [
  ['/painel', 'overview', '📊', 'Visão geral'],
  ['/painel/aprovacoes', 'approvals', '✅', 'Aprovações'],
  ['/painel/canais', 'channels', '📺', 'Canais'],
  ['/painel/moderacao', 'moderation', '🛡️', 'Moderação'],
  ['/painel/atividade', 'activity', '🕘', 'Atividade'],
];

const STATUS = {
  pending: ['⏳ Pendente', '#e0a82e'], approved: ['✅ Aprovado', '#3ecf8e'], processing: ['⏳ Processando', '#e0a82e'], awaiting_details: ['📝 Incompleto', '#8a94a6'],
  rejected: ['❌ Rejeitado', '#e5534b'], changes_requested: ['🔄 Alterações', '#5b9bf5'], revoked: ['🚫 Revogado', '#e5534b'], disconnected: ['🔗 Desvinculado', '#8a94a6'],
};

const ACTION_LABELS = {
  approved: '✅ Aprovado', rejected: '❌ Rejeitado', changes_requested: '🔄 Alterações pedidas', revoked: '🚫 Revogado', disconnected: '🔗 Desvinculado',
  submitted: '📥 Inscrição enviada', linked: '🔐 Conta conectada', reconnected: '🔐 Conta reconectada',
};

const CSS = `
:root{--bg:#070b14;--panel:#0e1524;--panel2:#131c30;--line:#1d2a44;--gold:#d4af37;--gold2:#f0d77a;--text:#eef1f7;--mute:#8a94a6;--ok:#3ecf8e;--bad:#e5534b;--warn:#e0a82e;--blue:#5b9bf5}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 600px at 80% -10%,#14213d 0,#070b14 60%);color:var(--text);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;min-height:100vh}
a{color:var(--gold2);text-decoration:none}a:hover{text-decoration:underline}
.layout{display:flex;min-height:100vh}
.side{width:236px;flex:none;background:linear-gradient(180deg,#0b1220,#080d18);border-right:1px solid var(--line);padding:22px 14px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:10px;padding:0 10px 22px}.brand b{font-size:1.15rem;letter-spacing:.5px;color:var(--gold)}.brand small{display:block;color:var(--mute);font-size:.7rem;letter-spacing:1.5px}
.brand i{font-style:normal;font-size:1.6rem}
.side nav a{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;color:var(--text);margin-bottom:4px;font-weight:500}
.side nav a:hover{background:var(--panel2);text-decoration:none}.side nav a.on{background:linear-gradient(90deg,rgba(212,175,55,.22),rgba(212,175,55,.04));color:var(--gold2);box-shadow:inset 3px 0 0 var(--gold)}
.who{margin-top:auto;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--panel);font-size:.8rem;color:var(--mute)}.who code{color:var(--text)}
.main{flex:1;min-width:0;padding:28px 34px 60px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:22px}
h1{margin:0;font-size:1.6rem}h1 small{display:block;color:var(--mute);font-size:.8rem;font-weight:400;margin-top:2px}
h2{font-size:1rem;margin:0 0 14px;color:var(--gold2);letter-spacing:.3px}
.grid{display:grid;gap:16px}.kpis{grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:18px}
.two{grid-template-columns:2fr 1fr}.three{grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
@media(max-width:1000px){.two{grid-template-columns:1fr}}
@media(max-width:760px){.layout{flex-direction:column}.side{width:auto;height:auto;position:static;flex-direction:row;flex-wrap:wrap;align-items:center;padding:12px}.brand{padding:0 10px 0 0}.side nav{display:flex;flex-wrap:wrap}.who{display:none}.main{padding:18px 14px 40px}}
.card{background:linear-gradient(180deg,var(--panel),#0b1120);border:1px solid var(--line);border-radius:16px;padding:18px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.kpi .lab{color:var(--mute);font-size:.75rem;text-transform:uppercase;letter-spacing:1px}.kpi .val{font-size:2rem;font-weight:700;margin-top:6px;background:linear-gradient(90deg,var(--gold2),var(--gold));-webkit-background-clip:text;background-clip:text;color:transparent}.kpi .sub{color:var(--mute);font-size:.75rem}
.bars{display:flex;align-items:flex-end;gap:6px;height:170px;padding-top:8px}.bars div{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;font-size:.65rem;color:var(--mute)}
.bars span{display:block;width:100%;max-width:34px;border-radius:6px 6px 2px 2px;background:linear-gradient(180deg,var(--gold2),#8a6d17);min-height:3px}.bars em{font-style:normal;color:var(--text);margin-bottom:3px}
.hbar{margin-bottom:12px}.hbar .row{display:flex;justify-content:space-between;margin-bottom:4px}.hbar .track{height:9px;background:var(--panel2);border-radius:99px;overflow:hidden}.hbar .fill{height:100%;border-radius:99px;background:linear-gradient(90deg,var(--gold),var(--gold2))}
.donut{width:150px;height:150px;border-radius:50%;margin:0 auto 14px;position:relative}.donut:after{content:"";position:absolute;inset:26px;background:var(--panel);border-radius:50%}.donut b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:1;font-size:1.5rem}
.legend div{display:flex;justify-content:space-between;padding:3px 0}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:8px}
table{width:100%;border-collapse:collapse}th{color:var(--mute);font-size:.72rem;text-transform:uppercase;letter-spacing:1px;text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}
td{padding:11px 10px;border-bottom:1px solid #16213a;vertical-align:top}tr:last-child td{border-bottom:0}tbody tr:hover{background:rgba(255,255,255,.02)}
.scroll{overflow-x:auto}.pill{display:inline-block;padding:2px 10px;border-radius:99px;font-size:.75rem;font-weight:600;background:var(--panel2);border:1px solid var(--line)}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.chips a{padding:6px 12px;border-radius:99px;border:1px solid var(--line);background:var(--panel);color:var(--text);font-size:.82rem}.chips a.on{background:var(--gold);color:#0a0f1c;font-weight:700;border-color:var(--gold)}.chips a:hover{text-decoration:none;border-color:var(--gold)}
code{background:var(--panel2);padding:1px 6px;border-radius:6px;font-size:.8rem}small,.mute{color:var(--mute)}
form{display:inline-block;margin:2px 4px 2px 0}input[type=text]{background:#0a1020;color:var(--text);border:1px solid var(--line);border-radius:8px;padding:6px 8px;width:150px}
button{background:linear-gradient(180deg,var(--gold2),var(--gold));color:#0a0f1c;border:0;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer}button:hover{filter:brightness(1.08)}
button.danger{background:linear-gradient(180deg,#f0746c,var(--bad));color:#fff}button.plain{background:var(--panel2);color:var(--text);border:1px solid var(--line)}
.msg{background:rgba(212,175,55,.1);border:1px solid var(--gold);border-radius:12px;padding:10px 14px;margin-bottom:16px}
.feed li{list-style:none;padding:9px 0;border-bottom:1px solid #16213a}.feed{margin:0;padding:0}.feed li:last-child{border:0}.feed time{display:block;color:var(--mute);font-size:.72rem}
.empty{color:var(--mute);padding:14px 0;text-align:center}
.tag{font-size:.7rem;color:var(--mute);border:1px solid var(--line);padding:1px 8px;border-radius:99px;margin-left:6px}
`;

function layout(active, title, subtitle, body, user, message, refresh = 0) {
  const nav = NAV.map(([href, key, icon, label]) => `<a href="${href}" class="${key === active ? 'on' : ''}">${icon} ${label}</a>`).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<title>${esc(title)} • RUSS Painel</title><style>${CSS}</style></head><body><div class="layout">
<aside class="side"><div class="brand"><i>🎷</i><div><b>RUSS</b><small>PAINEL DA STAFF</small></div></div><nav>${nav}</nav>
<div class="who">Logado como<br><code>${esc(user)}</code><br><a href="/painel/sair">Sair</a></div></aside>
<main class="main"><div class="top"><h1>${esc(title)}<small>${esc(subtitle)}</small></h1></div>${message ? `<div class="msg">${esc(message)}</div>` : ''}${body}</main></div></body></html>`;
}

const number = (value) => Number(value || 0).toLocaleString('pt-BR');
const dateTime = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const kpi = (label, value, sub = '') => `<div class="card kpi"><div class="lab">${esc(label)}</div><div class="val">${number(value)}</div><div class="sub">${esc(sub)}</div></div>`;

function dayChart(perDay) {
  const max = Math.max(1, ...perDay.map((item) => item.total));
  return `<div class="bars">${perDay.map((item) => {
    const label = new Date(item.start).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
    return `<div title="${esc(label)}: ${item.total}"><em>${item.total || ''}</em><span style="height:${Math.round((item.total / max) * 130)}px"></span>${esc(label.slice(0, 2))}</div>`;
  }).join('')}</div>`;
}

function platformBars(metrics) {
  const rows = PLATFORM_KEYS.map((key) => ({ key, total: (metrics.platformTotals[key] || 0) + (metrics.channelTotals[key] || 0) }));
  const max = Math.max(1, ...rows.map((item) => item.total));
  return rows.map((item) => `<div class="hbar"><div class="row"><span>${PLATFORMS[item.key].emoji} ${PLATFORMS[item.key].label}</span><b>${number(item.total)}</b></div><div class="track"><div class="fill" style="width:${Math.round((item.total / max) * 100)}%"></div></div></div>`).join('');
}

function statusDonut(statusTotals) {
  const entries = Object.entries(statusTotals).filter(([, total]) => total > 0);
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  if (!total) return '<div class="empty">Sem cadastros ainda.</div>';
  let angle = 0;
  const stops = entries.map(([status, value]) => {
    const start = angle;
    angle += (value / total) * 360;
    return `${(STATUS[status] || ['', '#8a94a6'])[1]} ${start}deg ${angle}deg`;
  });
  const legend = entries.map(([status, value]) => `<div><span><span class="dot" style="background:${(STATUS[status] || ['', '#8a94a6'])[1]}"></span>${esc((STATUS[status] || [status])[0])}</span><b>${number(value)}</b></div>`).join('');
  return `<div class="donut" style="background:conic-gradient(${stops.join(',')})"><b>${number(total)}</b></div><div class="legend">${legend}</div>`;
}

function feedDecisions(decisions) {
  if (!decisions.length) return '<div class="empty">Nenhuma decisão ainda.</div>';
  return `<ul class="feed">${decisions.map((item) => `<li>${esc(ACTION_LABELS[item.action] || item.action)} • ${PLATFORMS[item.platform] ? PLATFORMS[item.platform].emoji : ''} ${esc(item.platform)} <span class="tag">${esc(item.user_id)}</span>${item.reason ? `<br><small>${esc(item.reason)}</small>` : ''}<time>${dateTime(item.created_at)}${item.actor_id ? ` • por ${esc(item.actor_id)}` : ''}</time></li>`).join('')}</ul>`;
}

function feedPublications(items) {
  if (!items.length) return '<div class="empty">Nenhuma divulgação enviada ainda.</div>';
  return `<ul class="feed">${items.map((item) => `<li>${PLATFORMS[item.platform] ? PLATFORMS[item.platform].emoji : ''} <b>${esc(item.name)}</b>${item.url ? ` • <a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">abrir</a>` : ''}<time>${dateTime(item.at)}</time></li>`).join('')}</ul>`;
}

function overview(metrics, pendingCount, extras, queue) {
  const approved = Object.values(metrics.platformTotals).reduce((sum, value) => sum + value, 0);
  const channels = Object.values(metrics.channelTotals).reduce((sum, value) => sum + value, 0);
  const top = metrics.top.length
    ? `<ul class="feed">${metrics.top.map((item, index) => `<li>${index + 1}. ${PLATFORMS[item.platform] ? PLATFORMS[item.platform].emoji : ''} <b>${esc(item.name)}</b> <span class="tag">${number(item.total)} divulgações</span></li>`).join('')}</ul>`
    : '<div class="empty">Sem divulgações ainda.</div>';
  return `<div class="grid kpis">
${kpi('Criadores aprovados', approved, 'membros com cadastro ativo')}
${kpi('Canais dos Owners', channels, 'cadastrados e extras')}
${kpi('Aguardando análise', pendingCount + extras.length, `${pendingCount} cadastros • ${extras.length} canais extras`)}
${kpi('Divulgações 7 dias', metrics.publicationsWeek, `${number(metrics.publicationsTotal)} no total`)}
${kpi('Curtidas', metrics.likes, 'botão 💛 nas divulgações')}</div>
${queue}
<div class="grid two" style="margin-bottom:16px"><div class="card"><h2>Divulgações nos últimos 14 dias</h2>${dayChart(metrics.perDay)}</div>
<div class="card"><h2>Situação dos cadastros</h2>${statusDonut(metrics.statusTotals)}</div></div>
<div class="grid three"><div class="card"><h2>Por plataforma</h2>${platformBars(metrics)}</div>
<div class="card"><h2>Mais ativos</h2>${top}</div>
<div class="card"><h2>Últimas divulgações</h2>${feedPublications(metrics.recentPublications.slice(0, 6))}</div></div>`;
}

module.exports = { layout, overview, kpi, number, dateTime, feedDecisions, feedPublications, statusDonut, platformBars, STATUS, ACTION_LABELS };
