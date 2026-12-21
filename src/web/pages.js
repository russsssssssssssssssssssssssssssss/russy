const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function layout(title, body) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} • RUSS</title>
<style>body{margin:0;background:#0a0f1c;color:#f3ead2;font:16px/1.6 Georgia,serif;display:flex;justify-content:center;padding:32px 16px}
main{max-width:640px;width:100%;background:#0b1f3a;border:1px solid #d4af37;border-radius:14px;padding:28px}
h1{color:#d4af37;font-size:1.4rem;margin-top:0}a{color:#d4af37}.pt{margin-bottom:1.2em}.en{opacity:.85}
small{opacity:.7}</style></head><body><main><h1>🎷 ${esc(title)}</h1>${body}</main></body></html>`;
}

const bilingual = (pt, en) => `<p class="pt">🇧🇷 ${pt}</p><p class="en">🇺🇸 ${en}</p>`;

const MESSAGES = {
  success: ['Conta conectada!', 'Tudo certo! Volte ao Discord: sua inscrição foi enviada aos Owners.', 'All set! Go back to Discord: your application was sent to the Owners.'],
  reconnected: ['Conta reconectada!', 'Autorização renovada. O Russy voltou a monitorar suas publicações.', 'Authorization renewed. Russy is monitoring your posts again.'],
  expired: ['Link expirado', 'Este link expirou ou já foi usado. Volte ao Discord e toque no botão da plataforma novamente.', 'This link expired or was already used. Go back to Discord and tap the platform button again.'],
  browser: ['Navegador diferente', 'Abra o link e conclua a autorização no mesmo navegador. Volte ao Discord e tente de novo.', 'Open the link and finish authorizing in the same browser. Go back to Discord and try again.'],
  denied: ['Autorização cancelada', 'Você não autorizou a conexão. Nenhum dado foi salvo.', 'You did not authorize the connection. Nothing was saved.'],
  invalid: ['Retorno inválido', 'Não foi possível validar a resposta da plataforma. Tente novamente pelo Discord.', 'We could not validate the platform response. Please try again from Discord.'],
  temporary: ['Tente novamente', 'A plataforma não respondeu como esperado. Aguarde alguns minutos e tente de novo pelo Discord.', 'The platform did not respond as expected. Wait a few minutes and try again from Discord.'],
  not_professional: ['Conta não compatível', 'Esta conta não pôde ser conectada pela API oficial. Converta o perfil para conta profissional (Business ou Creator) nas configurações do Instagram e tente de novo.', 'This account could not be connected through the official API. Switch the profile to a professional account (Business or Creator) in Instagram settings and try again.'],
  multiple_accounts: ['Mais de uma conta', 'Foi compartilhada mais de uma conta do Instagram. Conecte de novo e escolha apenas uma conta.', 'More than one Instagram account was shared. Connect again and choose only one account.'],
  scope_missing: ['Permissão necessária', 'Para divulgar suas publicações, é preciso aceitar todas as permissões solicitadas. Tente novamente.', 'To share your posts, all requested permissions must be accepted. Please try again.'],
  continue: ['Conta conectada!', 'Volte ao Discord e toque de novo no botão da plataforma para informar seus seguidores e enviar o comprovante.', 'Go back to Discord and tap the platform button again to enter your follower count and upload proof.'],
  low_followers: ['Seguidores insuficientes', 'Não atingiu o mínimo de seguidores exigido. Nada foi salvo; você pode tentar de novo quando atingir a meta.', 'The minimum follower count was not reached. Nothing was saved; you can try again once you reach the goal.'],
  duplicate: ['Conta já vinculada', 'Esta conta já está vinculada a outro membro. Fale com os Owners.', 'This account is already linked to another member. Contact the Owners.'],
  not_eligible: ['Não foi possível continuar', 'Seu cadastro não está elegível. Volte ao Discord para ver os detalhes.', 'Your application is not eligible. Go back to Discord for details.'],
  ratelimit: ['Muitas tentativas', 'Aguarde um minuto e tente novamente.', 'Please wait a minute and try again.'],
  notfound: ['Página não encontrada', 'Esta página não existe.', 'This page does not exist.'],
};

function messagePage(key) {
  const [title, pt, en] = MESSAGES[key] || MESSAGES.invalid;
  return layout(title, bilingual(pt, en));
}

function privacyPage(contact) {
  const mail = contact ? `<p>Contato / Contact: ${esc(contact)}</p>` : '';
  return layout('Política de Privacidade / Privacy Policy', `
${bilingual(
  'O Russy é o bot do servidor RUSS no Discord. Quando você conecta Instagram, TikTok, YouTube ou Twitch, guardamos: seu ID do Discord, o identificador e nome público da conta conectada, a quantidade de seguidores informada pela plataforma, e as autorizações (tokens) necessárias para ler suas publicações públicas. Os tokens são criptografados.',
  'Russy is the bot of the RUSS Discord server. When you connect Instagram, TikTok, YouTube or Twitch, we store: your Discord ID, the connected account identifier and public name, the follower count reported by the platform, and the authorizations (tokens) needed to read your public posts. Tokens are encrypted.')}
${bilingual(
  'Usamos esses dados apenas para aprovar sua inscrição e divulgar automaticamente suas novas publicações no servidor. Não vendemos nem compartilhamos dados. Não acessamos mensagens privadas, conteúdos privados nem publicamos em seu nome.',
  'We use this data only to review your application and automatically announce your new posts in the server. We never sell or share data. We do not access private messages or private content, and never post on your behalf.')}
${bilingual(
  'Você pode desvincular sua conta a qualquer momento nas configurações da plataforma (revogando o acesso do aplicativo) ou pedindo aos Owners. Veja também a <a href="/data-deletion">exclusão de dados</a>.',
  'You can disconnect at any time from the platform settings (revoking the app access) or by asking the Owners. See also <a href="/data-deletion">data deletion</a>.')}
${mail}`);
}

function deletionPage(contact, extra = '') {
  const mail = contact ? `<p>Contato / Contact: ${esc(contact)}</p>` : '';
  return layout('Exclusão de Dados / Data Deletion', `
${bilingual(
  'Para excluir seus dados: (1) revogue o acesso do aplicativo Russy nas configurações da sua conta na plataforma; isso apaga automaticamente os dados vinculados à conta; ou (2) peça aos Owners do servidor RUSS no Discord. Ao pedir a exclusão, removemos seu cadastro, as autorizações e o histórico de publicações vinculados.',
  'To delete your data: (1) revoke the Russy app access in your account settings on the platform, which automatically removes the data linked to that account; or (2) ask the RUSS server Owners on Discord. When you request deletion we remove your registration, authorizations and linked publication history.')}
${extra}${mail}`);
}

module.exports = { deletionPage, esc, layout, messagePage, privacyPage };
