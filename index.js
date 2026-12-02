import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import cron from "node-cron";
import { Client, GatewayIntentBits, ChannelType, ActivityType } from "discord.js";
import { joinVoiceChannel, VoiceConnectionStatus, getVoiceConnection } from "@discordjs/voice";
import { DateTime } from "luxon";
import generateMeme from "./meme.js";
import { loadConfig, getDataDir } from "./config.js";
import { startDashboardServer } from "./server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MEME_TEMPLATE = path.resolve(__dirname, "assets/images/mr_crab.jpg");
const DASHBOARD_PORT = Number(process.env.PORT) || 3010;

let client = null;
let cronTask = null;
let heartbeatInterval = null;
let isConnecting = false;
let reconnectTimer = null;
let disconnectAttempts = 0;
let lastRecoveryAt = 0;
let lastDisconnectAt = 0;
let recoveryCooldownActive = false;

const runtimeState = {
    botStatus: "belum_dikonfigurasi", // belum_dikonfigurasi | menghubungkan | online | error
    botTag: "",
    botError: "",
    voiceStatus: "terputus", // terputus | menghubungkan | terhubung
    voiceChannelName: "",
    voiceConnectedAt: null,
    logs: [],
};

const addLog = (message, isError = false) => {
    const timestamp = DateTime.now().setZone("Asia/Jakarta").toFormat("HH:mm:ss");
    const line = `[${timestamp}] ${message}`;
    if (isError) {
        console.error(line);
    } else {
        console.log(line);
    }
    runtimeState.logs.push(line);
    if (runtimeState.logs.length > 40) {
        runtimeState.logs.shift();
    }
};

const getReconnectDelay = () => {
    const attempt = Math.min(disconnectAttempts, 5);
    return [2000, 3000, 5000, 7000, 10000][attempt - 1] || 10000;
};

const markDisconnect = () => {
    const now = Date.now();
    recoveryCooldownActive = Boolean(lastDisconnectAt && now - lastDisconnectAt < 15_000);
    lastDisconnectAt = now;
};

const resetReconnectState = () => {
    disconnectAttempts = 0;
    lastDisconnectAt = 0;
    recoveryCooldownActive = false;
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
};

const scheduleReconnect = () => {
    if (!client || !client.isReady()) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);

    const now = Date.now();
    const cooldown = now - lastRecoveryAt < 2000 ? 2000 : 0;
    let delay = Math.max(getReconnectDelay(), cooldown);

    if (recoveryCooldownActive) {
        delay = Math.max(delay, disconnectAttempts >= 4 ? 30000 : 15000);
        addLog(`[RECOVER] Gangguan berulang terdeteksi, menunda reconnect selama ${delay / 1000} detik...`);
    }

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        lastRecoveryAt = Date.now();
        addLog(`[RECOVER] Mencoba reconnect ke voice channel (upaya ${disconnectAttempts}) setelah ${delay}ms...`);
        connectToVoice();
    }, delay);
};

// --- FUNGSI PENJAGA VOICE CHANNEL 24/7 ---
const connectToVoice = async () => {
    if (isConnecting || !client || !client.isReady()) return;

    const cfg = loadConfig();
    if (!cfg.channelId) {
        runtimeState.voiceStatus = "terputus";
        runtimeState.voiceChannelName = "";
        addLog("[GUARD] Voice Channel ID belum diatur di dashboard.", true);
        return;
    }

    try {
        const channel = await client.channels.fetch(cfg.channelId).catch(() => null);
        if (!channel || !channel.guild) {
            addLog("[GUARD] Voice Channel ID tidak ditemukan atau bot tidak punya akses.", true);
            runtimeState.voiceStatus = "terputus";
            isConnecting = false;
            return;
        }

        const existingConnection = getVoiceConnection(channel.guild.id);
        if (existingConnection && existingConnection.state.status === VoiceConnectionStatus.Ready) {
            resetReconnectState();
            runtimeState.voiceStatus = "terhubung";
            runtimeState.voiceChannelName = channel.name;
            isConnecting = false;
            return;
        }

        const permissions = channel.permissionsFor(client.user);
        if (!permissions || !permissions.has("Connect")) {
            addLog(`[GUARD] Bot tidak memiliki izin 'Connect' di channel ${channel.name}!`, true);
            runtimeState.voiceStatus = "terputus";
            isConnecting = false;
            return;
        }

        isConnecting = true;
        runtimeState.voiceStatus = "menghubungkan";
        addLog(`[GUARD] Mencoba masuk ke Voice Channel: ${channel.name}...`);

        const connection = joinVoiceChannel({
            channelId: channel.id,
            guildId: channel.guild.id,
            adapterCreator: channel.guild.voiceAdapterCreator,
            selfDeaf: cfg.selfDeaf,
            selfMute: cfg.selfMute,
        });

        connection.once(VoiceConnectionStatus.Ready, () => {
            resetReconnectState();
            runtimeState.voiceStatus = "terhubung";
            runtimeState.voiceChannelName = channel.name;
            runtimeState.voiceConnectedAt = Date.now();
            addLog(`[GUARD] Bot sukses terhubung di VC ${channel.name}!`);
            isConnecting = false;
        });

        connection.on(VoiceConnectionStatus.Disconnected, () => {
            disconnectAttempts += 1;
            markDisconnect();
            runtimeState.voiceStatus = "terputus";
            runtimeState.voiceConnectedAt = null;
            addLog(`[GUARD] Deteksi Terputus! Memulai reconnect ke-${disconnectAttempts}...`);
            connection.destroy();
            isConnecting = false;
            scheduleReconnect();
        });

        connection.on(VoiceConnectionStatus.Destroyed, () => {
            if (!client || !client.isReady()) return;
            disconnectAttempts += 1;
            markDisconnect();
            runtimeState.voiceStatus = "terputus";
            runtimeState.voiceConnectedAt = null;
            addLog(`[GUARD] Koneksi voice dihancurkan. Menyiapkan reconnect ke-${disconnectAttempts}...`);
            isConnecting = false;
            scheduleReconnect();
        });

        connection.on("error", (error) => {
            disconnectAttempts += 1;
            markDisconnect();
            runtimeState.voiceStatus = "terputus";
            runtimeState.voiceConnectedAt = null;
            addLog(`[ERROR] Masalah jaringan suara Discord: ${error.message}`, true);
            isConnecting = false;
            scheduleReconnect();
        });
    } catch (e) {
        disconnectAttempts += 1;
        runtimeState.voiceStatus = "terputus";
        runtimeState.voiceConnectedAt = null;
        addLog(`[ERROR] Gagal total saat mencoba masuk Voice: ${e.message}`, true);
        isConnecting = false;
        scheduleReconnect();
    }
};

const calculateDay = (startDateStr, timezone) => {
    const tz = timezone || "Asia/Jakarta";
    const start = DateTime.fromISO(startDateStr, { zone: tz });
    if (!start.isValid) return 1;
    const now = DateTime.now().setZone(tz);
    return Math.floor(now.startOf("day").diff(start.startOf("day"), "days").days) + 1;
};

const generateCurrentMemeBuffer = async (override = {}) => {
    const cfg = loadConfig();
    const diff = calculateDay(override.startDate || cfg.startDate, override.timezone || cfg.timezone);

    const rawTop = typeof override.topText === "string" ? override.topText : cfg.topText;
    const rawBottom = typeof override.bottomText === "string" ? override.bottomText : cfg.bottomText;

    const textAtas = (rawTop ?? "").replace(/\{day\}/gi, String(diff));
    const textBawah = (rawBottom ?? "").replace(/\{day\}/gi, String(diff));

    let templatePath = MEME_TEMPLATE;
    if (cfg.customImage) {
        const candidate = path.join(getDataDir(), path.basename(cfg.customImage));
        if (fs.existsSync(candidate)) {
            templatePath = candidate;
        }
    }

    const buffer = await generateMeme(templatePath, textAtas, textBawah);
    return { buffer, diff };
};

// --- FUNGSI UTAMA GENERATE & KIRIM MEME ---
const sendMemeAction = async (targetChannelId, isManual = false) => {
    if (!client || !client.isReady()) {
        addLog("[SYSTEM] Bot belum online, tidak bisa mengirim meme.", true);
        return false;
    }
    if (!targetChannelId) {
        addLog("[SYSTEM] Text Channel ID belum diatur.", true);
        return false;
    }

    try {
        const { buffer, diff } = await generateCurrentMemeBuffer();
        const textChannel = await client.channels.fetch(targetChannelId).catch(() => null);

        if (textChannel && typeof textChannel.send === "function") {
            await textChannel.send({
                content: isManual ? `🔄 **[TEST EXECUTION]** Hasil generate gambar untuk hari ini:` : undefined,
                files: [
                    {
                        attachment: buffer,
                        name: `day-${diff}-nganggur.jpg`,
                    },
                ],
            });
            addLog(`[SYSTEM] Sukses mengirimkan meme Day ${diff}! (Manual: ${isManual})`);
            return true;
        } else {
            addLog("[SYSTEM] Text channel target tidak ditemukan atau bot tidak punya izin kirim chat.", true);
            return false;
        }
    } catch (e) {
        addLog(`[SYSTEM] Terjadi kesalahan saat eksekusi pembuatan meme: ${e.message}`, true);
        return false;
    }
};

// --- BERSIHKAN INSTANCE BOT LAMA ---
const cleanupBot = async () => {
    resetReconnectState();
    isConnecting = false;

    if (heartbeatInterval) {
        clearInterval(heartbeatInterval);
        heartbeatInterval = null;
    }
    if (cronTask) {
        cronTask.stop();
        cronTask = null;
    }
    if (client) {
        try {
            for (const guild of client.guilds.cache.values()) {
                const conn = getVoiceConnection(guild.id);
                if (conn) conn.destroy();
            }
            await client.destroy();
        } catch {
            // Abaikan error saat cleanup
        }
        client = null;
    }
    runtimeState.voiceStatus = "terputus";
    runtimeState.voiceChannelName = "";
    runtimeState.voiceConnectedAt = null;
};

const updateBotPresence = (targetClient = client) => {
    if (!targetClient || !targetClient.isReady() || !targetClient.user) return;
    const cfg = loadConfig();
    const diff = calculateDay(cfg.startDate, cfg.timezone);
    const statusText = (cfg.topText || `DAY {day} NGANGGUR`)
        .replace(/\{day\}/gi, String(diff))
        .trim() || `Hari ke-${diff}`;

    targetClient.user.setActivity(statusText, { type: ActivityType.Watching });
};

// --- JALANKAN / RELOAD BOT BERDASARKAN CONFIG ---
const startOrReloadBot = async () => {
    await cleanupBot();

    const cfg = loadConfig();
    if (!cfg.token) {
        runtimeState.botStatus = "belum_dikonfigurasi";
        runtimeState.botTag = "";
        runtimeState.botError = "";
        addLog("[SYSTEM] Menunggu token bot diisi melalui Web Dashboard.");
        return;
    }

    runtimeState.botStatus = "menghubungkan";
    runtimeState.botError = "";
    addLog("[SYSTEM] Memulai koneksi ke Discord...");

    const newClient = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildVoiceStates,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
        ],
    });
    client = newClient;

    newClient.on("ready", async () => {
        if (client !== newClient) return;
        runtimeState.botStatus = "online";
        runtimeState.botTag = newClient.user.tag;
        runtimeState.botError = "";
        addLog(`[SYSTEM] Bot resmi aktif sebagai ${newClient.user.tag}!`);

        updateBotPresence(newClient);

        try {
            await newClient.application?.commands.set([
                {
                    name: "ceknganggur",
                    description: "Generate dan tampilkan meme counter hari ini",
                },
            ]);
            addLog("[SYSTEM] Slash command /ceknganggur berhasil didaftarkan.");
        } catch (err) {
            addLog(`[SYSTEM] Gagal mendaftarkan slash command: ${err.message}`, true);
        }

        await connectToVoice();

        heartbeatInterval = setInterval(async () => {
            if (client !== newClient || !newClient.isReady()) return;
            updateBotPresence(newClient);
            const currentCfg = loadConfig();
            if (!currentCfg.channelId) return;

            const channel = await newClient.channels.fetch(currentCfg.channelId).catch(() => null);
            if (channel && channel.guild) {
                const connection = getVoiceConnection(channel.guild.id);
                if (!connection) {
                    addLog("[HEARTBEAT] Koneksi tidak ditemukan. Memaksa masuk ulang...");
                    await connectToVoice();
                } else if (connection.state.status !== VoiceConnectionStatus.Ready) {
                    addLog("[HEARTBEAT] Koneksi tidak stabil. Memaksa masuk ulang...");
                    connection.destroy();
                    isConnecting = false;
                    await connectToVoice();
                } else {
                    connection.configureNetworking();
                }
            }
        }, 3 * 60 * 1000);
    });

    newClient.on("voiceStateUpdate", (oldState, newState) => {
        if (client !== newClient || !newClient.user) return;
        const userId = newState?.id || newState?.member?.id;
        if (userId === newClient.user.id) {
            const currentCfg = loadConfig();
            if (!newState.channelId) {
                addLog("[ANTI-KICK] Bot terputus dari VC! Menyerahkan pemulihan ke sistem recovery...");
            } else if (currentCfg.channelId && newState.channelId !== currentCfg.channelId) {
                addLog("[ANTI-MOVE] Bot dipindahkan! Menghancurkan koneksi agar kembali ke VC utama...");
                const connection = getVoiceConnection(newState.guild.id);
                if (connection) {
                    isConnecting = false;
                    connection.destroy();
                } else {
                    isConnecting = false;
                    connectToVoice();
                }
            }
        }
    });

    newClient.on("interactionCreate", async (interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (interaction.commandName === "ceknganggur") {
            await interaction.deferReply();
            try {
                const { buffer, diff } = await generateCurrentMemeBuffer();
                await interaction.editReply({
                    content: `🔄 **[MANUAL CHECK]** Hasil generate gambar untuk hari ini:`,
                    files: [
                        {
                            attachment: buffer,
                            name: `day-${diff}-nganggur.jpg`,
                        },
                    ],
                });
                addLog(`[SYSTEM] Sukses membalas slash command /ceknganggur (Day ${diff})!`);
            } catch (err) {
                addLog(`[SYSTEM] Error slash command /ceknganggur: ${err.message}`, true);
                await interaction.editReply(`❌ Terjadi eror: ${err.message}`);
            }
        }
    });

    newClient.on("messageCreate", async (message) => {
        if (message.author.bot) return;
        if (message.content.toLowerCase() === "!ceknganggur") {
            const currentCfg = loadConfig();
            await message.reply("⏳ Sedang memproses gambar, mohon tunggu...");
            try {
                const targetId = currentCfg.textChannelId || message.channelId;
                const success = await sendMemeAction(targetId, true);
                if (success) {
                    await message.channel.send("✅ Berhasil dikirim! Silakan cek hasil editannya.");
                } else {
                    await message.reply("❌ Gagal mengirim. Pastikan Text Channel ID di dashboard sudah sesuai.");
                }
            } catch (err) {
                await message.reply(`❌ Terjadi eror: ${err.message}`);
            }
        }
    });

    // Jadwalkan Cron
    if (cron.validate(cfg.cron)) {
        cronTask = cron.schedule(
            cfg.cron,
            async () => {
                const currentCfg = loadConfig();
                addLog("[CRON] Menjalankan tugas otomatis kirim meme...");
                await sendMemeAction(currentCfg.textChannelId, false);
            },
            {
                scheduled: true,
                timezone: cfg.timezone,
            }
        );
        addLog(`[CRON] Jadwal aktif: "${cfg.cron}" (${cfg.timezone})`);
    } else {
        addLog(`[CRON] Format CRON '${cfg.cron}' tidak valid.`, true);
    }

    newClient.login(cfg.token).catch((error) => {
        if (client !== newClient) return;
        runtimeState.botStatus = "error";
        runtimeState.botError = error.message;
        addLog(`[LOGIN] Gagal login ke Discord: ${error.message}`, true);
    });
};

// Ambil daftar Server & Channel Discord untuk dropdown di dashboard
const getDiscordChannels = async () => {
    if (!client || !client.isReady()) return [];
    return client.guilds.cache.map((guild) => ({
        id: guild.id,
        name: guild.name,
        channels: guild.channels.cache
            .filter(
                (ch) =>
                    ch.type === ChannelType.GuildVoice ||
                    ch.type === ChannelType.GuildStageVoice ||
                    ch.type === ChannelType.GuildText ||
                    ch.type === ChannelType.GuildAnnouncement
            )
            .map((ch) => ({
                id: ch.id,
                name: ch.name,
                type:
                    ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice
                        ? "voice"
                        : "text",
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
    }));
};

// --- MULAI WEB DASHBOARD & BOT ---
startDashboardServer({
    port: DASHBOARD_PORT,
    getState: () => ({ ...runtimeState }),
    getDiscordChannels,
    onConfigUpdated: startOrReloadBot,
    onTestMeme: async () => {
        const cfg = loadConfig();
        return sendMemeAction(cfg.textChannelId, true);
    },
    onPreviewMeme: async (override) => {
        const { buffer } = await generateCurrentMemeBuffer(override);
        return buffer;
    },
    onReconnectVoice: async () => {
        if (client && client.isReady()) {
            for (const guild of client.guilds.cache.values()) {
                const conn = getVoiceConnection(guild.id);
                if (conn) conn.destroy();
            }
            isConnecting = false;
            await connectToVoice();
        }
    },
});

startOrReloadBot();
