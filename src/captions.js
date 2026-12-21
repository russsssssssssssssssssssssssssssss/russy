const POOL = {
  post: [
    ['🔥 Conteúdo novo no ar! Dá uma olhada, deixa o 💛 e conta o que achou 👇', '🔥 Fresh content just dropped! Take a look, leave a 💛 and tell us what you think 👇'],
    ['✨ Saiu novidade quentinha! Vem ver, curtir e comentar 🎶', '✨ Something new just came out! Come watch, like and comment 🎶'],
    ['🎷 Chegou post novo! Apoia o criador com um 💛 e uma mensagem 💬', '🎷 A new post is here! Support the creator with a 💛 and a message 💬'],
    ['🚀 Tem novidade no pedaço! Passa lá, curte e compartilha com a galera 🙌', '🚀 Something new is up! Go check it out, like it and share it with the crew 🙌'],
  ],
  live: [
    ['🔴 Estamos AO VIVO! Entra agora, manda um oi no chat e vem curtir 🎶', '🔴 We are LIVE! Jump in now, say hi in the chat and enjoy 🎶'],
    ['📡 A live começou! Corre pra assistir e fazer parte dessa 🔥', '📡 The stream just started! Hurry up and be part of it 🔥'],
    ['🎙️ Ao vivo agora! Chega junto, comenta e agita o chat 💛', '🎙️ Live right now! Come hang out, comment and liven up the chat 💛'],
  ],
  profile: [
    ['🌟 Perfil novo pra seguir! Dá uma passada lá e apoia o criador 💛', '🌟 A new profile to follow! Drop by and support the creator 💛'],
    ['🎶 Conheça mais um talento da comunidade! Segue lá e deixa seu apoio ✨', '🎶 Meet another talent from the community! Follow and show your support ✨'],
    ['🙌 Bora prestigiar quem faz a comunidade crescer! Visita o perfil 💛', '🙌 Let us celebrate those who make the community grow! Visit the profile 💛'],
  ],
};

const hash = (value) => [...String(value)].reduce((total, char) => (total * 31 + char.codePointAt(0)) >>> 0, 7);

function autoCaption(kind, seed) {
  const list = POOL[kind] || POOL.post;
  return list[hash(seed) % list.length];
}

const COMMENTS = [
  ['🔥 Ficou incrível! Parabéns pelo conteúdo, continue assim 👏', '🔥 This is amazing! Congrats on the content, keep it up 👏'],
  ['💛 Que talento! Adorei demais, já salvei aqui 🎶', '💛 What talent! Loved it, already saved it 🎶'],
  ['🎷 Qualidade absurda! Obrigado por compartilhar com a gente ✨', '🎷 Insane quality! Thanks for sharing with us ✨'],
  ['🚀 Muito bom! Quero ver mais conteúdo assim 🙌', '🚀 So good! I want to see more content like this 🙌'],
  ['👏 Parabéns pelo trabalho! Vim da comunidade RUSS e curti muito 💛', '👏 Congrats on the work! Came from the RUSS community and loved it 💛'],
  ['🎶 Que vibe boa! Já está na minha lista de favoritos ✨', '🎶 Such a good vibe! Already on my favorites list ✨'],
  ['🙌 Trabalho de mestre! Compartilhei com os amigos 🔥', '🙌 Masterful work! Shared it with my friends 🔥'],
  ['💯 Conteúdo de primeira! Segue firme que vai longe 🚀', '💯 First-class content! Keep going, you will go far 🚀'],
  ['😍 Amei a criatividade! Posta mais, por favor 🙏', '😍 Loved the creativity! Post more, please 🙏'],
  ['🌟 Isso aqui merece muito mais views! Parabéns 👏', '🌟 This deserves way more views! Congrats 👏'],
  ['🎧 Ouvi e reouvi! Que som, que energia 🔥', '🎧 Listened again and again! What a sound, what energy 🔥'],
  ['💛 Tô acompanhando e só melhora! Orgulho de ver a evolução 👏', '💛 Following along and it only gets better! Proud to see the growth 👏'],
  ['✨ Direto da comunidade RUSS: nota 10! 🎷', '✨ Straight from the RUSS community: a perfect 10! 🎷'],
  ['🔊 Colocando no repeat! Parabéns pela entrega 🙌', '🔊 Putting it on repeat! Congrats on the delivery 🙌'],
  ['👀 Que edição! Dá pra ver o capricho em cada detalhe 💛', '👀 What an edit! You can see the care in every detail 💛'],
];

function suggestComments(seed, count = 4) {
  const start = hash(seed) % COMMENTS.length;
  const step = 1 + (hash(`${seed}:step`) % (COMMENTS.length - 1));
  const picked = [];
  const used = new Set();
  for (let index = 0; picked.length < Math.min(count, COMMENTS.length) && index < COMMENTS.length * 2; index += 1) {
    const at = (start + index * step) % COMMENTS.length;
    if (used.has(at)) continue;
    used.add(at);
    picked.push(COMMENTS[at]);
  }
  for (let at = 0; picked.length < Math.min(count, COMMENTS.length); at += 1) if (!used.has(at)) { used.add(at); picked.push(COMMENTS[at]); }
  return picked;
}

module.exports = { autoCaption, suggestComments };
