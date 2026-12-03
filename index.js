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

// =====================================
// ENVIRONMENT CHECK
// =====================================

const requiredEnv = [
  "DISCORD_TOKEN",
  "CLIENT_ID",
  "GUILD_ID",
  "LAVALINK_HOST",
  "LAVALINK_PORT",
  "LAVALINK_PASSWORD"
];

const missingEnv = requiredEnv.filter(key => !process.env[key]);

if (missingEnv.length > 0) {
  console.error("ENVIRONMENT BELUM LENGKAP:", missingEnv.join(", "));
  process.exit(1);
}

const lavalinkPort = Number(process.env.LAVALINK_PORT);

if (
  !Number.isInteger(lavalinkPort) ||
  lavalinkPort < 1 ||
  lavalinkPort > 65535
) {
  console.error("LAVALINK_PORT tidak valid!");
  process.exit(1);
}

console.log("LAVALINK HOST:", process.env.LAVALINK_HOST);
console.log("LAVALINK PORT:", lavalinkPort);

// =====================================
// DISCORD CLIENT
// =====================================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates
  ]
});

client.on("error", error => {
  console.error("DISCORD CLIENT ERROR:", error);
});

// =====================================
// STORAGE
// =====================================

const nowPlayingMessages = new Map();
const nowPlayingTimers = new Map();

// =====================================
// TIME FORMAT
// =====================================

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

// =====================================
// NOW PLAYING EMBED
// =====================================

function createNowPlayingEmbed(player, track) {
  const info = track?.info || {};

  const title = info.title || "Lagu tidak diketahui";
  const author = info.author || "Artis tidak diketahui";
  const duration = info.duration || info.length || 0;
  const position = player.position || 0;
  const isStream = info.isStream === true;

  const description = info.uri
    ? `🎵 [${title}](${info.uri})`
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
        `\`${formatTime(position)}\` ` +
        `${makeProgressBar(position, duration)} ` +
        `\`${formatTime(duration)}\``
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

// =====================================
// MUSIC BUTTONS
// =====================================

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

// =====================================
// CLEAR NOW PLAYING TIMER
// =====================================

function clearNowPlayingTimer(guildId) {
  const timer = nowPlayingTimers.get(guildId);

  if (timer) {
    clearInterval(timer);
    nowPlayingTimers.delete(guildId);
  }
}

// =====================================
// UPDATE NOW PLAYING
// =====================================

async function updateNowPlaying(player, track) {
  try {
    const channel = await client.channels.fetch(player.textChannelId);

    if (!channel || !channel.isTextBased()) {
      console.log("NOW PLAYING: Channel tidak ditemukan.");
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

    clearNowPlayingTimer(player.guildId);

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

    console.log("NOW PLAYING diperbarui:", track?.info?.title || "Unknown");
  } catch (error) {
    console.error("NOW PLAYING ERROR:", error);
  }
}

// =====================================
// AUTOPLAY
// =====================================

async function autoPlayFunction(player, lastPlayedTrack) {
  try {
    if (player.getData("autoplay") !== true) return;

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

      console.log(`AUTOPLAY: ${nextTracks.length} lagu ditambahkan.`);
    }
  } catch (error) {
    console.error("AUTOPLAY ERROR:", error);
  }
}

// =====================================
// SLASH COMMANDS
// =====================================

const commands = [
  new SlashCommandBuilder()
    .setName("play")
    .setDescription("Putar lagu dari YouTube")
    .addStringOption(option =>
      option
        .setName("lagu")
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
      option
        .setName("angka")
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
      option
        .setName("mode")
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
      option
        .setName("status")
        .setDescription("True untuk aktif, False untuk mati")
        .setRequired(true)
    )
].map(command => command.toJSON());

// =====================================
// LAVALINK MANAGER
// =====================================

client.lavalink = new LavalinkManager({
  nodes: [
    {
      id: "PE-MABAR",
      host: process.env.LAVALINK_HOST,
      port: lavalinkPort,
      authorization: process.env.LAVALINK_PASSWORD,
      secure: false
    }
  ],

  sendToShard: (guildId, payload) => {
    const guild = client.guilds.cache.get(guildId);

    if (guild) {
      guild.shard.send(payload);
    }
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
// LAVALINK ERROR HANDLING & EVENTS
// =====================================

client.lavalink.on("error", (node, error, payload) => {
  console.error(
    "LAVALINK MANAGER ERROR:",
    node?.id || "UNKNOWN",
    error?.message || error,
    payload || ""
  );
});

client.lavalink.nodeManager.on("error", (node, error, payload) => {
  console.error(
    "LAVALINK NODE ERROR:",
    node?.id || "UNKNOWN",
    error?.message || error,
    payload || ""
  );
});

client.lavalink.nodeManager.on("connect", node => {
  console.log("LAVALINK TERHUBUNG:", node.id);
});

client.lavalink.nodeManager.on("disconnect", (node, reason) => {
  console.log("LAVALINK TERPUTUS:", node.id, reason);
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
// DISCORD RAW EVENT
// =====================================

client.on("raw", data => {
  client.lavalink.sendRawData(data);
});

// =====================================
// BOT READY
// =====================================

client.once("clientReady", async () => {
  console.log(`Bot online: ${client.user.tag}`);

  console.log("LAVALINK HOST:", process.env.LAVALINK_HOST);
  console.log("LAVALINK PORT:", process.env.LAVALINK_PORT);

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
// INTERACTION HANDLER
// =====================================

client.on("interactionCreate", async interaction => {

  // ===================================
  // BUTTON CONTROLS
  // ===================================

  if (interaction.isButton()) {
    if (!interaction.customId.startsWith("pmb_")) return;

    try {
      const player = client.lavalink.getPlayer(interaction.guildId);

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

      if (!interaction.replied && !interaction.deferred) {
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

    // =================================
    // PLAY
    // =================================

    if (name === "play") {
      await interaction.deferReply();

      const voice = interaction.member.voice.channel;

      if (!voice) {
        return interaction.editReply("Masuk voice channel dulu ya!");
      }

      const query = interaction.options.getString("lagu");

      let player = client.lavalink.getPlayer(interaction.guildId);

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

      console.log("Mencari lagu:", query);

      const result = await player.search(
        { query },
        interaction.user
      );

      if (!result?.tracks?.length) {
        return interaction.editReply(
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
        return interaction.editReply(
          `🎵 Playlist **${result.playlistInfo?.name || "YouTube Playlist"}** ditambahkan!\n` +
          `📀 Jumlah lagu: **${tracksToAdd.length}**`
        );
      }

      return interaction.editReply(
        `🎵 Ditambahkan: **${tracksToAdd[0].info.title}**`
      );
    }

    // =================================
    // FIND PLAYER
    // =================================

    const player = client.lavalink.getPlayer(interaction.guildId);

    if (!player) {
      return interaction.reply({
        content: "Belum ada musik yang diputar!",
        ephemeral: true
      });
    }

    // =================================
    // PAUSE
    // =================================

    if (name === "pause") {
      await player.pause();
      return interaction.reply("⏸️ Musik dijeda!");
    }

    // =================================
    // RESUME
    // =================================

    if (name === "resume") {
      await player.resume();
      return interaction.reply("▶️ Musik dilanjutkan!");
    }

    // =================================
    // SKIP
    // =================================

    if (name === "skip") {
      await player.skip();
      return interaction.reply("⏭️ Lagu dilewati!");
    }

    // =================================
    // STOP
    // =================================

    if (name === "stop") {
      await player.stopPlaying();

      return interaction.reply(
        "⏹️ Musik dihentikan dan antrean dikosongkan!"
      );
    }

    // =================================
    // VOLUME
    // =================================

    if (name === "volume") {
      const volume = interaction.options.getInteger("angka");

      await player.setVolume(volume);

      return interaction.reply(`🔊 Volume diatur ke ${volume}%`);
    }

    // =================================
    // QUEUE
    // =================================

    if (name === "queue") {
      const current = player.queue.current;
      const tracks = player.queue.tracks || [];

      let message = current
        ? `🎶 **Sedang diputar:** ${current.info.title}\n\n`
        : "Belum ada lagu yang sedang diputar.\n";

      if (tracks.length > 0) {
        message += "**Antrean berikutnya:**\n";

        message += tracks.slice(0, 10)
          .map((track, index) => `${index + 1}. ${track.info.title}`)
          .join("\n");

        if (tracks.length > 10) {
          message += `\nDan ${tracks.length - 10} lagu lainnya...`;
        }
      } else {
        message += "Antrean berikutnya kosong.";
      }

      return interaction.reply(message.slice(0, 1900));
    }

    // =================================
    // LEAVE
    // =================================

    if (name === "leave") {
      await player.destroy();

      return interaction.reply(
        "👋 Bot sudah keluar dari voice channel!"
      );
    }

    // =================================
    // LOOP
    // =================================

    if (name === "loop") {
      const mode = interaction.options.getString("mode");

      await player.setRepeatMode(mode);

      const messages = {
        off: "Loop dimatikan.",
        track: "Lagu yang sedang diputar akan diulang terus.",
        queue: "Seluruh antrean akan diulang."
      };

      return interaction.reply(`🔁 ${messages[mode]}`);
    }

    // =================================
    // AUTOPLAY
    // =================================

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
      "Gagal menjalankan perintah. Periksa log bot dan Lavalink.";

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
// LOGIN
// =====================================

client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error("GAGAL LOGIN DISCORD:", error);
});
