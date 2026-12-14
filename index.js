require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const { LavalinkManager } = require("lavalink-client");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// =====================================
// CEK ENV
// =====================================

if (
  !process.env.DISCORD_TOKEN ||
  !process.env.LAVALINK_HOST ||
  !process.env.LAVALINK_PORT ||
  !process.env.LAVALINK_PASSWORD ||
  !process.env.CLIENT_ID ||
  !process.env.GUILD_ID
) {
  console.error("ERROR: Ada variabel ENV yang belum diisi!");
  process.exit(1);
}

// =====================================
// NOW PLAYING STORAGE
// =====================================

const nowPlayingMessages = new Map();
const nowPlayingTimers = new Map();

function formatTime(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function makeProgressBar(position, duration) {
  if (!duration || duration <= 0) {
    return "🔵 LIVE STREAM";
  }

  const progress = Math.min(1, Math.max(0, position / duration));
  const total = 16;
  const filled = Math.round(progress * total);

  return (
    "━".repeat(filled) +
    "🔵" +
    "─".repeat(Math.max(0, total - filled - 1))
  );
}

function createNowPlayingEmbed(player, track) {
  const info = track?.info || {};

  const title = info.title || "Lagu tidak diketahui";
  const author = info.author || "Artis tidak diketahui";
  const duration = info.duration || info.length || 0;
  const position = player.position || 0;
  const isStream = info.isStream === true;

  const uri = info.uri;
  const description = uri
    ? `🎵 [${title}](${uri})`
    : `🎵 **${title}**`;

  const embed = new EmbedBuilder()
    .setColor(0x168BFF)
    .setTitle("🎧 PE MABAR MUSIC • NOW PLAYING")
    .setDescription(description)
    .addFields(
      {
        name: "🎤 ARTIST / CHANNEL",
        value: String(author).slice(0, 100),
        inline: true
      },
      {
        name: "🔊 VOLUME",
        value: `${player.volume ?? 100}%`,
        inline: true
      },
      {
        name: "⏱️ DURASI",
        value: isStream ? "LIVE" : formatTime(duration),
        inline: true
      }
    )
    .setFooter({
      text: "PE MABAR MUSIC • BLUE EDITION"
    })
    .setTimestamp();

  if (!isStream && duration > 0) {
    embed.addFields({
      name: "🔵 PROGRESS",
      value:
        `\`${formatTime(position)}\` ${makeProgressBar(position, duration)} \`${formatTime(duration)}\``
    });
  }

  let artwork = info.artworkUrl;

  if (!artwork && info.identifier && info.sourceName === "youtube") {
    artwork = `https://img.youtube.com/vi/${info.identifier}/hqdefault.jpg`;
  }

  if (artwork && /^https?:\/\//i.test(artwork)) {
    embed.setThumbnail(artwork);
  }

  return embed;
}

function createMusicButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("pmb_pause")
      .setLabel("Pause")
      .setEmoji("⏸️")
      .setStyle(ButtonStyle.Secondary),

    new ButtonBuilder()
      .setCustomId("pmb_resume")
      .setLabel("Resume")
      .setEmoji("▶️")
      .setStyle(ButtonStyle.Success),

    new ButtonBuilder()
      .setCustomId("pmb_skip")
      .setLabel("Skip")
      .setEmoji("⏭️")
      .setStyle(ButtonStyle.Primary),

    new ButtonBuilder()
      .setCustomId("pmb_stop")
      .setLabel("Stop")
      .setEmoji("⏹️")
      .setStyle(ButtonStyle.Danger)
  );
}

async function updateNowPlaying(player, track) {
  try {
    const channel = await client.channels.fetch(player.textChannelId);

    if (!channel || !channel.isTextBased()) {
      console.log("NOW PLAYING: Text channel tidak ditemukan.");
      return;
    }

    const embed = createNowPlayingEmbed(player, track);
    const components = [createMusicButtons()];

    let message = nowPlayingMessages.get(player.guildId);

    if (message) {
      try {
        await message.edit({
          embeds: [embed],
          components
        });
      } catch {
        message = null;
      }
    }

    if (!message) {
      message = await channel.send({
        embeds: [embed],
        components
      });

      nowPlayingMessages.set(player.guildId, message);
    }

    const oldTimer = nowPlayingTimers.get(player.guildId);

    if (oldTimer) {
      clearInterval(oldTimer);
    }

    const timer = setInterval(async () => {
      try {
        const savedMessage = nowPlayingMessages.get(player.guildId);

        if (!savedMessage) return;

        await savedMessage.edit({
          embeds: [createNowPlayingEmbed(player, track)],
          components: [createMusicButtons()]
        });
      } catch (error) {
        console.error("UPDATE NOW PLAYING ERROR:", error.message);
      }
    }, 15000);

    nowPlayingTimers.set(player.guildId, timer);

    console.log("NOW PLAYING berhasil diperbarui:", track.info.title);
  } catch (error) {
    console.error("NOW PLAYING ERROR:", error);
  }
}

function clearNowPlayingTimer(guildId) {
  const timer = nowPlayingTimers.get(guildId);

  if (timer) {
    clearInterval(timer);
    nowPlayingTimers.delete(guildId);
  }
}

// =====================================
// AUTOPLAY FUNCTION
// =====================================

async function autoPlayFunction(player, lastPlayedTrack) {
  try {
    if (player.getData("autoplay") !== true) {
      return;
    }

    const identifier = lastPlayedTrack?.info?.identifier;

    if (!identifier) return;

    console.log("AUTOPLAY: Mencari lagu berikutnya...");

    const result = await player.search(
      {
        query: `https://www.youtube.com/watch?v=${identifier}&list=RD${identifier}`,
        source: "youtube"
      },
      lastPlayedTrack.requester
    );

    if (!result?.tracks?.length) {
      console.log("AUTOPLAY: Tidak menemukan lagu.");
      return;
    }

    const nextTracks = result.tracks
      .filter(track => track.info.identifier !== identifier)
      .slice(0, 5);

    if (nextTracks.length > 0) {
      await player.queue.add(nextTracks);

      console.log(
        `AUTOPLAY: ${nextTracks.length} lagu ditambahkan.`
      );
    }
  } catch (error) {
    console.error("AUTOPLAY ERROR:", error);
  }
}

// =====================================
// SLASH COMMAND
// =====================================

const commands = [
  new SlashCommandBuilder()
    .setName("play")
    .setDescription("Putar lagu dari YouTube")
    .addStringOption(option =>
      option.setName("lagu")
        .setDescription("Judul lagu atau link YouTube")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("pause")
    .setDescription("Jeda lagu"),

  new SlashCommandBuilder()
    .setName("resume")
    .setDescription("Lanjutkan lagu"),

  new SlashCommandBuilder()
    .setName("skip")
    .setDescription("Lewati lagu"),

  new SlashCommandBuilder()
    .setName("queue")
    .setDescription("Lihat antrean lagu"),

  new SlashCommandBuilder()
    .setName("stop")
    .setDescription("Hentikan musik"),

  new SlashCommandBuilder()
    .setName("volume")
    .setDescription("Atur volume")
    .addIntegerOption(option =>
      option.setName("angka")
        .setDescription("Volume 1 sampai 100")
        .setMinValue(1)
        .setMaxValue(100)
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("leave")
    .setDescription("Keluarkan bot dari voice channel"),

  new SlashCommandBuilder()
    .setName("loop")
    .setDescription("Atur mode pengulangan lagu")
    .addStringOption(option =>
      option.setName("mode")
        .setDescription("Pilih mode loop")
        .setRequired(true)
        .addChoices(
          { name: "Mati", value: "off" },
          { name: "Ulangi lagu sekarang", value: "track" },
          { name: "Ulangi seluruh antrean", value: "queue" }
        )
    ),

  new SlashCommandBuilder()
    .setName("autoplay")
    .setDescription("Aktifkan atau matikan autoplay")
    .addBooleanOption(option =>
      option.setName("status")
        .setDescription("True untuk aktif, False untuk mati")
        .setRequired(true)
    )
].map(command => command.toJSON());

// =====================================
// LAVALINK
// =====================================

client.lavalink = new LavalinkManager({
  nodes: [
    {
      id: "PE-MABAR",
      host: process.env.LAVALINK_HOST,
      port: Number(process.env.LAVALINK_PORT),
      authorization: process.env.LAVALINK_PASSWORD,
      secure: process.env.LAVALINK_SECURE === "true"
    }
  ],

  sendToShard: (guildId, payload) => {
    const guild = client.guilds.cache.get(guildId);
    if (guild) guild.shard.send(payload);
  },

  client: {
    id: process.env.CLIENT_ID,
    username: "PE MABAR MUSIC"
  },

  autoSkip: true,

  playerOptions: {
    defaultSearchPlatform: "ytmsearch",

    onDisconnect: {
      autoReconnect: true,
      destroyPlayer: false
    },

    onEmptyQueue: {
      destroyAfterMs: 30000,
      autoPlayFunction
    }
  },

  queueOptions: {
    maxPreviousTracks: 25
  }
});

// =====================================
// EVENT LAVALINK
// =====================================

client.lavalink.nodeManager.on("connect", node => {
  console.log("LAVALINK TERHUBUNG:", node.id);
});

client.lavalink.nodeManager.on("disconnect", (node, reason) => {
  console.log("LAVALINK TERPUTUS:", node.id, reason);
});

client.lavalink.nodeManager.on("error", (node, error) => {
  console.error("ERROR NODE:", node.id, error);
});

client.lavalink.on("trackStart", async (player, track) => {
  console.log("LAGU MULAI:", track.info.title);
  await updateNowPlaying(player, track);
});

client.lavalink.on("trackError", (player, track, payload) => {
  console.error("LAGU GAGAL:", track?.info?.title);
  console.error("DETAIL ERROR:", payload);
});

client.lavalink.on("trackStuck", (player, track, payload) => {
  console.error("LAGU MACET:", track?.info?.title, payload);
});

client.lavalink.on("trackEnd", (player, track) => {
  console.log("LAGU SELESAI:", track?.info?.title);
  clearNowPlayingTimer(player.guildId);
});

client.lavalink.on("playerDisconnect", (player, channelId) => {
  console.log("BOT KELUAR DARI VOICE:", channelId);
  clearNowPlayingTimer(player.guildId);
});

client.lavalink.on("playerDestroy", (player, reason) => {
  console.log("PLAYER DIHAPUS:", player.guildId, reason);
  clearNowPlayingTimer(player.guildId);
  nowPlayingMessages.delete(player.guildId);
});

// =====================================
// RAW DISCORD EVENT
// =====================================

client.on("raw", data => {
  client.lavalink.sendRawData(data);
});

// =====================================
// BOT READY
// =====================================

client.once("ready", async () => {
  console.log(`Bot online: ${client.user.tag}`);

  try {
    await client.lavalink.init({
      id: client.user.id,
      username: client.user.username
    });

    console.log("Lavalink sedang dihubungkan...");
  } catch (error) {
    console.error("GAGAL INIT LAVALINK:", error);
  }

  try {
    const rest = new REST({ version: "10" })
      .setToken(process.env.DISCORD_TOKEN);

    await rest.put(
      Routes.applicationGuildCommands(
        process.env.CLIENT_ID,
        process.env.GUILD_ID
      ),
      { body: commands }
    );

    console.log("Semua slash command berhasil didaftarkan!");
  } catch (error) {
    console.error("GAGAL DAFTAR COMMAND:", error);
  }
});

// =====================================
// INTERACTION
// =====================================

client.on("interactionCreate", async interaction => {

  // ---------------------------------
  // TOMBOL NOW PLAYING
  // ---------------------------------

  if (interaction.isButton()) {
    if (!interaction.customId.startsWith("pmb_")) return;

    try {
      const player = client.lavalink.getPlayer(
        interaction.guildId
      );

      if (!player) {
        return interaction.reply({
          content: "Musik sedang tidak diputar!",
          ephemeral: true
        });
      }

      const memberVoice = interaction.member?.voice?.channelId;

      if (!memberVoice || memberVoice !== player.voiceChannelId) {
        return interaction.reply({
          content: "Kamu harus berada di voice channel yang sama dengan bot!",
          ephemeral: true
        });
      }

      if (interaction.customId === "pmb_pause") {
        await player.pause();

        return interaction.reply({
          content: "⏸️ Musik dijeda!",
          ephemeral: true
        });
      }

      if (interaction.customId === "pmb_resume") {
        await player.resume();

        return interaction.reply({
          content: "▶️ Musik dilanjutkan!",
          ephemeral: true
        });
      }

      if (interaction.customId === "pmb_skip") {
        await player.skip();

        return interaction.reply({
          content: "⏭️ Lagu dilewati!",
          ephemeral: true
        });
      }

      if (interaction.customId === "pmb_stop") {
        await player.stopPlaying();

        return interaction.reply({
          content: "⏹️ Musik dihentikan!",
          ephemeral: true
        });
      }

    } catch (error) {
      console.error("TOMBOL MUSIC ERROR:", error);

      if (!interaction.replied) {
        await interaction.reply({
          content: "Tombol gagal dijalankan. Coba lagi ya!",
          ephemeral: true
        }).catch(() => {});
      }
    }

    return;
  }

  if (!interaction.isChatInputCommand()) return;

  const name = interaction.commandName;

  try {

    // ---------------------------------
    // PLAY
    // ---------------------------------

    if (name === "play") {
      await interaction.deferReply();

      const voice = interaction.member.voice.channel;

      if (!voice) {
        return interaction.editReply(
          "Masuk voice channel dulu ya!"
        );
      }

      const query = interaction.options.getString("lagu");

      let player = client.lavalink.getPlayer(
        interaction.guildId
      );

      if (!player) {
        player = await client.lavalink.createPlayer({
          guildId: interaction.guildId,
          voiceChannelId: voice.id,
          textChannelId: interaction.channelId,
          selfDeaf: false,
          selfMute: false,
          volume: 100
        });

        player.setData("autoplay", false);
      } else if (player.voiceChannelId !== voice.id) {
        return interaction.editReply(
          "Bot sedang digunakan di voice channel lain!"
        );
      }

      console.log("Menghubungkan ke voice channel...");

      await player.connect();

      console.log("Mencari lagu YouTube:", query);

      const result = await player.search(
        { query },
        interaction.user
      );

      if (!result?.tracks?.length) {
        return interaction.editReply(
          "Lagu tidak ditemukan atau YouTube gagal menyediakan audio."
        );
      }

      const isPlaylist =
        result.loadType === "playlist" ||
        Boolean(result.playlistInfo?.name) ||
        /[?&]list=/.test(query);

      const tracksToAdd = isPlaylist
        ? result.tracks
        : [result.tracks[0]];

      await player.queue.add(tracksToAdd);

      if (!player.playing) {
        await player.play();
      }

      if (isPlaylist) {
        return interaction.editReply(
          `🎵 Playlist **${result.playlistInfo?.name || "YouTube Playlist"}** ditambahkan!\n` +
          `📀 Jumlah lagu: **${tracksToAdd.length}**`
        );
      }

      return interaction.editReply(
        `🎵 Ditambahkan: **${tracksToAdd[0].info.title}**`
      );
    }

    // ---------------------------------
    // CARI PLAYER
    // ---------------------------------

    const player = client.lavalink.getPlayer(
      interaction.guildId
    );

    if (!player) {
      return interaction.reply({
        content: "Belum ada musik yang diputar!",
        ephemeral: true
      });
    }

    // ---------------------------------
    // PAUSE
    // ---------------------------------

    if (name === "pause") {
      await player.pause();
      return interaction.reply("⏸️ Musik dijeda!");
    }

    // ---------------------------------
    // RESUME
    // ---------------------------------

    if (name === "resume") {
      await player.resume();
      return interaction.reply("▶️ Musik dilanjutkan!");
    }

    // ---------------------------------
    // SKIP
    // ---------------------------------

    if (name === "skip") {
      await player.skip();
      return interaction.reply("⏭️ Lagu dilewati!");
    }

    // ---------------------------------
    // STOP
    // ---------------------------------

    if (name === "stop") {
      await player.stopPlaying();

      return interaction.reply(
        "⏹️ Musik dihentikan dan antrean dikosongkan!"
      );
    }

    // ---------------------------------
    // VOLUME
    // ---------------------------------

    if (name === "volume") {
      const volume = interaction.options.getInteger("angka");

      await player.setVolume(volume);

      return interaction.reply(
        `🔊 Volume diatur ke ${volume}%`
      );
    }

    // ---------------------------------
    // QUEUE
    // ---------------------------------

    if (name === "queue") {
      const current = player.queue.current;
      const tracks = player.queue.tracks || [];

      let message = current
        ? `🎶 **Sedang diputar:** ${current.info.title}\n\n`
        : "Belum ada lagu yang sedang diputar.\n";

      if (tracks.length > 0) {
        message += "**Antrean berikutnya:**\n";

        message += tracks.slice(0, 10)
          .map((track, index) =>
            `${index + 1}. ${track.info.title}`
          )
          .join("\n");

        if (tracks.length > 10) {
          message += `\nDan ${tracks.length - 10} lagu lainnya...`;
        }
      } else {
        message += "Antrean berikutnya kosong.";
      }

      return interaction.reply(message);
    }

    // ---------------------------------
    // LEAVE
    // ---------------------------------

    if (name === "leave") {
      await player.destroy();

      return interaction.reply(
        "👋 Bot sudah keluar dari voice channel!"
      );
    }

    // ---------------------------------
    // LOOP
    // ---------------------------------

    if (name === "loop") {
      const mode = interaction.options.getString("mode");

      await player.setRepeatMode(mode);

      const messages = {
        off: "Loop dimatikan.",
        track: "Lagu yang sedang diputar akan diulang terus.",
        queue: "Seluruh antrean akan diulang."
      };

      return interaction.reply(
        `🔁 ${messages[mode]}`
      );
    }

    // ---------------------------------
    // AUTOPLAY
    // ---------------------------------

    if (name === "autoplay") {
      const status = interaction.options.getBoolean("status");

      player.setData("autoplay", status);

      return interaction.reply(
        status
          ? "🎧 Autoplay **AKTIF**! Setelah antrean habis, bot akan mencari lagu berikutnya."
          : "⏹️ Autoplay **DIMATIKAN**!"
      );
    }

  } catch (error) {
    console.error("KESALAHAN PERINTAH:", error);

    const message =
      "Gagal menjalankan perintah. Periksa terminal bot dan Lavalink.";

    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(message).catch(() => {});
    } else {
      await interaction.reply({
        content: message,
        ephemeral: true
      }).catch(() => {});
    }
  }
});

// =====================================
// PREFIX COMMAND: pm!
// =====================================

const PREFIX = "pm!";

function getQueueTracks(player) {
  return player?.queue?.tracks || [];
}

function formatQueue(player) {
  const current = player.queue.current;
  const tracks = getQueueTracks(player);

  let output = current
    ? `🎶 **Sedang diputar:** ${current.info?.title || "Lagu tidak diketahui"}\n\n`
    : "Belum ada lagu yang sedang diputar.\n";

  if (tracks.length) {
    output += "**Antrean berikutnya:**\n";

    output += tracks.slice(0, 10)
      .map((track, index) =>
        `${index + 1}. ${track.info?.title || "Lagu tidak diketahui"}`
      )
      .join("\n");

    if (tracks.length > 10) {
      output += `\nDan ${tracks.length - 10} lagu lainnya...`;
    }
  } else {
    output += "Antrean berikutnya kosong.";
  }

  return output;
}

async function prefixPlay(message, query) {
  const voice = message.member?.voice?.channel;

  if (!voice) {
    return message.reply("Masuk voice channel dulu ya!");
  }

  if (!query) {
    return message.reply(
      "Contoh: `pm!p Faded Alan Walker` atau `pm!p <link playlist YouTube>`"
    );
  }

  let player = client.lavalink.getPlayer(message.guildId);

  if (!player) {
    player = await client.lavalink.createPlayer({
      guildId: message.guildId,
      voiceChannelId: voice.id,
      textChannelId: message.channelId,
      selfDeaf: false,
      selfMute: false,
      volume: 100
    });

    player.setData("autoplay", false);
  } else if (player.voiceChannelId !== voice.id) {
    return message.reply("Bot sedang digunakan di voice channel lain!");
  }

  await player.connect();

  const result = await player.search(
    { query },
    message.author
  );

  if (!result?.tracks?.length) {
    return message.reply(
      "Lagu tidak ditemukan atau sumber audio gagal menyediakan lagu."
    );
  }

  const isPlaylist =
    result.loadType === "playlist" ||
    Boolean(result.playlistInfo?.name) ||
    /[?&]list=/.test(query);

  const tracksToAdd = isPlaylist
    ? result.tracks
    : [result.tracks[0]];

  await player.queue.add(tracksToAdd);

  if (!player.playing) {
    await player.play();
  }

  if (isPlaylist) {
    return message.reply(
      `🎵 Playlist **${result.playlistInfo?.name || "YouTube Playlist"}** ditambahkan!\n` +
      `📀 Jumlah lagu: **${tracksToAdd.length}**`
    );
  }

  return message.reply(
    `🎵 Ditambahkan: **${tracksToAdd[0].info.title}**`
  );
}

// =====================================
// MESSAGE CREATE
// =====================================

client.on("messageCreate", async message => {
  if (!message.guild || message.author.bot) return;

  if (!message.content.toLowerCase().startsWith(PREFIX)) return;

  const raw = message.content.slice(PREFIX.length).trim();

  if (!raw) return;

  const splitAt = raw.indexOf(" ");

  const command = (
    splitAt === -1
      ? raw
      : raw.slice(0, splitAt)
  ).toLowerCase();

  const args = splitAt === -1
    ? ""
    : raw.slice(splitAt + 1).trim();

  try {

    // ---------------------------------
    // HELP
    // ---------------------------------

    if (["help", "h", "commands"].includes(command)) {
      const help = new EmbedBuilder()
        .setColor(0x168BFF)
        .setTitle("🎧 PE MABAR MUSIC • PREFIX COMMANDS")
        .setDescription(
          "Gunakan prefix **pm!** untuk menjalankan perintah."
        )
        .addFields(
          {
            name: "🎵 Putar",
            value:
              "`pm!p <judul/link>`\n" +
              "`pm!play <judul/link>`\n" +
              "`pm!search <judul>`\n" +
              "`pm!playlist <link>`\n" +
              "`pm!album <link>`",
            inline: false
          },
          {
            name: "🎛️ Kontrol",
            value:
              "`pm!pause`\n" +
              "`pm!resume`\n" +
              "`pm!skip`\n" +
              "`pm!stop`\n" +
              "`pm!leave`\n" +
              "`pm!volume <1-100>`",
            inline: false
          },
          {
            name: "📃 Antrean",
            value:
              "`pm!queue` / `pm!q`\n" +
              "`pm!remove <nomor>`\n" +
              "`pm!clear`\n" +
              "`pm!shuffle`\n" +
              "`pm!move <asal> <tujuan>`",
            inline: false
          },
          {
            name: "🔁 Pengaturan",
            value:
              "`pm!loop off/track/queue`\n" +
              "`pm!autoplay on/off`",
            inline: false
          },
          {
            name: "ℹ️ Info",
            value:
              "`pm!np` / `pm!nowplaying`\n" +
              "`pm!help`",
            inline: false
          }
        )
        .setFooter({
          text: "PE MABAR MUSIC • BLUE EDITION"
        });

      return message.reply({
        embeds: [help]
      });
    }

    // ---------------------------------
    // PLAY / PLAYLIST / ALBUM
    // ---------------------------------

    if (["p", "play", "playlist", "album"].includes(command)) {
      return await prefixPlay(message, args);
    }

    // ---------------------------------
    // SEARCH
    // ---------------------------------

    if (command === "search") {
      if (!args) {
        return message.reply(
          "Contoh: `pm!search Faded Alan Walker`"
        );
      }

      const player = client.lavalink.getPlayer(message.guildId);

      if (!player) {
        return message.reply(
          "Mulai sesi musik dulu dengan `pm!p <judul lagu>`, lalu gunakan pencarian."
        );
      }

      const result = await player.search(
        { query: args },
        message.author
      );

      if (!result?.tracks?.length) {
        return message.reply("Lagu tidak ditemukan.");
      }

      const list = result.tracks.slice(0, 5)
        .map((track, i) =>
          `${i + 1}. **${track.info.title}**`
        )
        .join("\n");

      return message.reply(
        `🔎 **Hasil pencarian:**\n${list}\n\nUntuk memutar, gunakan \`pm!p <judul>\`.`
      );
    }

    // ---------------------------------
    // CARI PLAYER
    // ---------------------------------

    const player = client.lavalink.getPlayer(message.guildId);

    if (!player) {
      return message.reply(
        "Belum ada sesi musik. Gunakan `pm!p <judul lagu>` dulu."
      );
    }

    // ---------------------------------
    // PAUSE
    // ---------------------------------

    if (command === "pause") {
      await player.pause();
      return message.reply("⏸️ Musik dijeda!");
    }

    // ---------------------------------
    // RESUME
    // ---------------------------------

    if (command === "resume") {
      await player.resume();
      return message.reply("▶️ Musik dilanjutkan!");
    }

    // ---------------------------------
    // SKIP
    // ---------------------------------

    if (command === "skip") {
      await player.skip();
      return message.reply("⏭️ Lagu dilewati!");
    }

    // ---------------------------------
    // STOP
    // ---------------------------------

    if (command === "stop") {
      await player.stopPlaying();

      return message.reply(
        "⏹️ Musik dihentikan dan antrean dikosongkan!"
      );
    }

    // ---------------------------------
    // LEAVE
    // ---------------------------------

    if (command === "leave") {
      await player.destroy();

      return message.reply(
        "👋 Bot sudah keluar dari voice channel!"
      );
    }

    // ---------------------------------
    // VOLUME
    // ---------------------------------

    if (command === "volume" || command === "vol") {
      const volume = Number(args);

      if (
        !Number.isInteger(volume) ||
        volume < 1 ||
        volume > 100
      ) {
        return message.reply(
          "Masukkan volume 1–100. Contoh: `pm!volume 50`"
        );
      }

      await player.setVolume(volume);

      return message.reply(
        `🔊 Volume diatur ke **${volume}%**`
      );
    }

    // ---------------------------------
    // QUEUE
    // ---------------------------------

    if (["queue", "q"].includes(command)) {
      return message.reply(formatQueue(player));
    }

    // ---------------------------------
    // NOW PLAYING
    // ---------------------------------

    if (["nowplaying", "np"].includes(command)) {
      const track = player.queue.current;

      if (!track) {
        return message.reply(
          "Tidak ada lagu yang sedang diputar."
        );
      }

      return message.reply({
        embeds: [
          createNowPlayingEmbed(player, track)
        ],
        components: [
          createMusicButtons()
        ]
      });
    }

    // ---------------------------------
    // LOOP
    // ---------------------------------

    if (command === "loop") {
      const mode = args.toLowerCase();

      if (!["off", "track", "queue"].includes(mode)) {
        return message.reply(
          "Gunakan: `pm!loop off`, `pm!loop track`, atau `pm!loop queue`"
        );
      }

      await player.setRepeatMode(mode);

      const labels = {
        off: "Loop dimatikan.",
        track: "Lagu saat ini akan diulang.",
        queue: "Seluruh antrean akan diulang."
      };

      return message.reply(
        `🔁 ${labels[mode]}`
      );
    }

    // ---------------------------------
    // AUTOPLAY
    // ---------------------------------

    if (command === "autoplay") {
      const status = args.toLowerCase();

      if (!["on", "off"].includes(status)) {
        return message.reply(
          "Gunakan: `pm!autoplay on` atau `pm!autoplay off`"
        );
      }

      const enabled = status === "on";

      player.setData("autoplay", enabled);

      return message.reply(
        enabled
          ? "🎧 Autoplay **AKTIF**!"
          : "⏹️ Autoplay **DIMATIKAN**!"
      );
    }

    // ---------------------------------
    // REMOVE
    // ---------------------------------

    if (command === "remove") {
      const index = Number(args) - 1;
      const tracks = getQueueTracks(player);

      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= tracks.length
      ) {
        return message.reply(
          "Nomor antrean tidak valid. Cek dengan `pm!queue`."
        );
      }

      const removed = tracks.splice(index, 1)[0];

      return message.reply(
        `🗑️ Dihapus dari antrean: **${removed.info?.title || "Lagu"}**`
      );
    }

    // ---------------------------------
    // CLEAR QUEUE
    // ---------------------------------

    if (command === "clear") {
      const tracks = getQueueTracks(player);
      const count = tracks.length;

      tracks.splice(0, tracks.length);

      return message.reply(
        `🧹 Antrean dibersihkan. **${count}** lagu dihapus.`
      );
    }

    // ---------------------------------
    // SHUFFLE
    // ---------------------------------

    if (command === "shuffle") {
      const tracks = getQueueTracks(player);

      if (tracks.length < 2) {
        return message.reply(
          "Antrean perlu minimal 2 lagu untuk diacak."
        );
      }

      for (let i = tracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));

        [tracks[i], tracks[j]] = [
          tracks[j],
          tracks[i]
        ];
      }

      return message.reply(
        "🔀 Antrean berhasil diacak!"
      );
    }

    // ---------------------------------
    // MOVE QUEUE
    // ---------------------------------

    if (command === "move") {
      const [fromRaw, toRaw] = args.split(/\s+/);

      const from = Number(fromRaw) - 1;
      const to = Number(toRaw) - 1;

      const tracks = getQueueTracks(player);

      if (
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < 0 ||
        to < 0 ||
        from >= tracks.length ||
        to >= tracks.length
      ) {
        return message.reply(
          "Format: `pm!move <nomor asal> <nomor tujuan>`"
        );
      }

      const [track] = tracks.splice(from, 1);

      tracks.splice(to, 0, track);

      return message.reply(
        `↕️ **${track.info?.title || "Lagu"}** dipindahkan ke posisi ${to + 1}.`
      );
    }

    // ---------------------------------
    // LYRICS
    // ---------------------------------

    if (command === "lyrics") {
      return message.reply(
        "Fitur lirik belum tersedia karena bot ini belum terhubung ke penyedia layanan lirik."
      );
    }

  } catch (error) {
    console.error("PREFIX COMMAND ERROR:", error);

    return message.reply(
      "Perintah gagal dijalankan. Periksa log bot dan koneksi Lavalink."
    ).catch(() => {});
  }
});

// =====================================
// LOGIN
// =====================================

client.login(process.env.DISCORD_TOKEN);
