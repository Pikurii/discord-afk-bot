import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "data");
const CONFIG_PATH = path.join(DATA_DIR, "config.json");

const getDefaultConfig = () => ({
    token: process.env.TOKEN?.trim() || "",
    channelId: process.env.CHANNEL_ID?.trim() || "",
    textChannelId: process.env.TEXT_CHANNEL_ID?.trim() || "",
    startDate: process.env.START_DATE?.trim() || new Date().toISOString().slice(0, 10),
    cron: process.env.CRON?.trim() || "0 3 * * *",
    timezone: process.env.TZ?.trim() || "Asia/Jakarta",
    selfMute: process.env.SELF_MUTE ? process.env.SELF_MUTE === "true" : true,
    selfDeaf: process.env.SELF_DEAF ? process.env.SELF_DEAF === "true" : true,
});

export const loadConfig = () => {
    const defaults = getDefaultConfig();
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const raw = fs.readFileSync(CONFIG_PATH, "utf-8");
            const parsed = JSON.parse(raw);
            return {
                ...defaults,
                ...parsed,
                token: (parsed.token ?? defaults.token).trim(),
                channelId: (parsed.channelId ?? defaults.channelId).trim(),
                textChannelId: (parsed.textChannelId ?? defaults.textChannelId).trim(),
                startDate: (parsed.startDate ?? defaults.startDate).trim(),
                cron: (parsed.cron ?? defaults.cron).trim() || "0 3 * * *",
                timezone: (parsed.timezone ?? defaults.timezone).trim() || "Asia/Jakarta",
                selfMute: typeof parsed.selfMute === "boolean" ? parsed.selfMute : defaults.selfMute,
                selfDeaf: typeof parsed.selfDeaf === "boolean" ? parsed.selfDeaf : defaults.selfDeaf,
            };
        }
    } catch (error) {
        console.error("[CONFIG] Gagal membaca config.json, menggunakan default:", error.message);
    }
    return defaults;
};

export const saveConfig = (newConfig) => {
    const current = loadConfig();

    const updated = {
        token: typeof newConfig.token === "string" && newConfig.token.trim() !== ""
            ? newConfig.token.trim()
            : current.token,
        channelId: typeof newConfig.channelId === "string" ? newConfig.channelId.trim() : current.channelId,
        textChannelId: typeof newConfig.textChannelId === "string" ? newConfig.textChannelId.trim() : current.textChannelId,
        startDate: typeof newConfig.startDate === "string" ? newConfig.startDate.trim() : current.startDate,
        cron: typeof newConfig.cron === "string" && newConfig.cron.trim() !== "" ? newConfig.cron.trim() : current.cron,
        timezone: typeof newConfig.timezone === "string" && newConfig.timezone.trim() !== "" ? newConfig.timezone.trim() : current.timezone,
        selfMute: typeof newConfig.selfMute === "boolean" ? newConfig.selfMute : current.selfMute,
        selfDeaf: typeof newConfig.selfDeaf === "boolean" ? newConfig.selfDeaf : current.selfDeaf,
    };

    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    fs.writeFileSync(CONFIG_PATH, JSON.stringify(updated, null, 2), "utf-8");
    return updated;
};

export const getMaskedToken = (token) => {
    if (!token) return "";
    if (token.length <= 10) return "••••••••••";
    return `${token.slice(0, 6)}••••••••••${token.slice(-4)}`;
};
