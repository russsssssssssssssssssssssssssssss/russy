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
];

function suggestComment(seed) {
  return COMMENTS[hash(seed) % COMMENTS.length];
}

module.exports = { autoCaption, suggestComment };
