import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { DateTime } from "luxon";
import cron from "node-cron";
import { loadConfig, saveConfig, getMaskedToken } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.resolve(__dirname, "public/index.html");

const sendJson = (res, statusCode, data) => {
    res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
};

const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
        let body = "";
        req.on("data", (chunk) => {
            body += chunk;
            if (body.length > 1e6) {
                req.destroy();
                reject(new Error("Payload terlalu besar"));
            }
        });
        req.on("end", () => {
            if (!body) return resolve({});
            try {
                resolve(JSON.parse(body));
            } catch {
                reject(new Error("Format JSON tidak valid"));
            }
        });
        req.on("error", reject);
    });

export const startDashboardServer = ({
    port = 3010,
    getState,
    getDiscordChannels,
    onConfigUpdated,
    onTestMeme,
    onPreviewMeme,
    onReconnectVoice,
}) => {
    const server = http.createServer(async (req, res) => {
        const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
        const pathname = reqUrl.pathname;

        try {
            // Halaman Utama Dashboard
            if (req.method === "GET" && pathname === "/") {
                if (!fs.existsSync(HTML_PATH)) {
                    res.writeHead(404, { "Content-Type": "text/plain" });
                    return res.end("Dashboard UI tidak ditemukan.");
                }
                const html = fs.readFileSync(HTML_PATH, "utf-8");
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
                return res.end(html);
            }

            // API Status & Konfigurasi
            if (req.method === "GET" && pathname === "/api/status") {
                const cfg = loadConfig();
                const state = getState();
                const guilds = await getDiscordChannels();

                const start = DateTime.fromISO(cfg.startDate, { zone: cfg.timezone || "Asia/Jakarta" });
                const now = DateTime.now().setZone(cfg.timezone || "Asia/Jakarta");
                const currentDay = start.isValid
                    ? Math.floor(now.startOf("day").diff(start.startOf("day"), "days").days) + 1
                    : null;

                return sendJson(res, 200, {
                    state,
                    currentDay,
                    guilds,
                    config: {
                        hasToken: Boolean(cfg.token),
                        maskedToken: getMaskedToken(cfg.token),
                        channelId: cfg.channelId,
                        textChannelId: cfg.textChannelId,
                        startDate: cfg.startDate,
                        cron: cfg.cron,
                        timezone: cfg.timezone,
                        selfMute: cfg.selfMute,
                        selfDeaf: cfg.selfDeaf,
                    },
                });
            }

            // API Simpan Konfigurasi
            if (req.method === "POST" && pathname === "/api/config") {
                const body = await readJsonBody(req);
                const tz = (body.timezone || "Asia/Jakarta").trim();

                if (body.startDate) {
                    const parsedDate = DateTime.fromISO(body.startDate.trim(), { zone: tz });
                    if (!parsedDate.isValid) {
                        return sendJson(res, 400, { error: "Format Tanggal Mulai harus YYYY-MM-DD." });
                    }
                }

                if (body.cron && !cron.validate(body.cron.trim())) {
                    return sendJson(res, 400, { error: `Format jadwal CRON '${body.cron}' tidak valid.` });
                }

                const saved = saveConfig(body);
                await onConfigUpdated();

                return sendJson(res, 200, {
                    success: true,
                    message: "Konfigurasi disimpan dan diterapkan ke bot.",
                    config: {
                        hasToken: Boolean(saved.token),
                        maskedToken: getMaskedToken(saved.token),
                        channelId: saved.channelId,
                        textChannelId: saved.textChannelId,
                        startDate: saved.startDate,
                        cron: saved.cron,
                        timezone: saved.timezone,
                        selfMute: saved.selfMute,
                        selfDeaf: saved.selfDeaf,
                    },
                });
            }

            // API Test Kirim Meme ke Discord
            if (req.method === "POST" && pathname === "/api/test-meme") {
                const result = await onTestMeme();
                return sendJson(res, result ? 200 : 400, {
                    success: result,
                    message: result
                        ? "Meme berhasil dikirim ke Text Channel Discord!"
                        : "Gagal mengirim meme. Pastikan bot online dan Text Channel ID benar.",
                });
            }

            // API Reconnect Voice
            if (req.method === "POST" && pathname === "/api/reconnect-voice") {
                await onReconnectVoice();
                return sendJson(res, 200, {
                    success: true,
                    message: "Perintah reconnect Voice Channel telah dijalankan.",
                });
            }

            // API Preview Gambar Meme
            if (req.method === "GET" && pathname === "/api/preview-meme") {
                const startDate = reqUrl.searchParams.get("startDate");
                const timezone = reqUrl.searchParams.get("timezone");
                const buffer = await onPreviewMeme({ startDate, timezone });
                res.writeHead(200, {
                    "Content-Type": "image/png",
                    "Cache-Control": "no-store",
                });
                return res.end(buffer);
            }

            sendJson(res, 404, { error: "Endpoint tidak ditemukan" });
        } catch (err) {
            console.error("[DASHBOARD] Error:", err.message);
            sendJson(res, 500, { error: err.message || "Terjadi kesalahan internal server." });
        }
    });

    server.listen(port, "0.0.0.0", () => {
        console.log(`[DASHBOARD] Web Dashboard aktif di http://0.0.0.0:${port}`);
    });

    return server;
};
