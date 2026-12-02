import http from "http";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { DateTime } from "luxon";
import cron from "node-cron";
import { loadConfig, saveConfig, getMaskedToken, getDataDir } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.resolve(__dirname, "public/index.html");
const activeSessions = new Set();

const parseCookies = (req) => {
    const header = req.headers.cookie || "";
    const cookies = {};
    header.split(";").forEach((part) => {
        const idx = part.indexOf("=");
        if (idx > 0) {
            const k = part.slice(0, idx).trim();
            const v = part.slice(idx + 1).trim();
            cookies[k] = decodeURIComponent(v);
        }
    });
    return cookies;
};

const isAuthenticated = (req, cfg) => {
    if (!cfg.dashboardPassword) return true;
    const cookies = parseCookies(req);
    return Boolean(cookies.krab_session && activeSessions.has(cookies.krab_session));
};

const verifyPassword = (input, expected) => {
    if (typeof input !== "string" || typeof expected !== "string") return false;
    const a = Buffer.from(input);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
};

const sendJson = (res, statusCode, data) => {
    res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
};

const readJsonBody = (req, maxBytes = 8 * 1024 * 1024) =>
    new Promise((resolve, reject) => {
        let body = "";
        req.on("data", (chunk) => {
            body += chunk;
            if (body.length > maxBytes) {
                req.destroy();
                reject(new Error("Ukuran file atau payload terlalu besar (maks 8 MB)"));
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

            // API Cek Status Autentikasi
            if (req.method === "GET" && pathname === "/api/auth/status") {
                const cfg = loadConfig();
                return sendJson(res, 200, {
                    authRequired: Boolean(cfg.dashboardPassword),
                    authenticated: isAuthenticated(req, cfg),
                });
            }

            // API Login Dashboard
            if (req.method === "POST" && pathname === "/api/auth/login") {
                const cfg = loadConfig();
                if (!cfg.dashboardPassword) {
                    return sendJson(res, 200, { success: true });
                }
                const body = await readJsonBody(req);
                if (!verifyPassword(body.password, cfg.dashboardPassword)) {
                    return sendJson(res, 401, { error: "Password atau PIN salah." });
                }
                const sessionId = crypto.randomBytes(24).toString("hex");
                activeSessions.add(sessionId);
                res.writeHead(200, {
                    "Content-Type": "application/json; charset=utf-8",
                    "Set-Cookie": `krab_session=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`,
                });
                return res.end(JSON.stringify({ success: true }));
            }

            // API Logout Dashboard
            if (req.method === "POST" && pathname === "/api/auth/logout") {
                const cookies = parseCookies(req);
                if (cookies.krab_session) activeSessions.delete(cookies.krab_session);
                res.writeHead(200, {
                    "Content-Type": "application/json; charset=utf-8",
                    "Set-Cookie": "krab_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0",
                });
                return res.end(JSON.stringify({ success: true }));
            }

            // Proteksi semua endpoint /api/* lainnya jika password aktif
            if (pathname.startsWith("/api/")) {
                const cfg = loadConfig();
                if (!isAuthenticated(req, cfg)) {
                    return sendJson(res, 401, { error: "Autentikasi diperlukan." });
                }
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
                        topText: cfg.topText,
                        bottomText: cfg.bottomText,
                        hasCustomImage: Boolean(cfg.customImage),
                        hasDashboardPassword: Boolean(cfg.dashboardPassword),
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
                if (saved.dashboardPassword && body.dashboardPassword) {
                    const cookies = parseCookies(req);
                    if (!cookies.krab_session || !activeSessions.has(cookies.krab_session)) {
                        const sessionId = crypto.randomBytes(24).toString("hex");
                        activeSessions.add(sessionId);
                        res.setHeader("Set-Cookie", `krab_session=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`);
                    }
                }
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
                        topText: saved.topText,
                        bottomText: saved.bottomText,
                        hasCustomImage: Boolean(saved.customImage),
                        hasDashboardPassword: Boolean(saved.dashboardPassword),
                    },
                });
            }

            // API Upload Gambar Template Meme
            if (req.method === "POST" && pathname === "/api/upload-template") {
                const body = await readJsonBody(req);
                const dataUrl = body.image;
                if (typeof dataUrl !== "string") {
                    return sendJson(res, 400, { error: "Data gambar tidak ditemukan." });
                }
                const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
                if (!match) {
                    return sendJson(res, 400, { error: "Format gambar harus PNG, JPG, atau WEBP." });
                }

                const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
                const buffer = Buffer.from(match[2], "base64");
                const dataDir = getDataDir();
                if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

                const filename = `custom-template.${ext}`;
                const targetPath = path.join(dataDir, filename);
                fs.writeFileSync(targetPath, buffer);
                saveConfig({ customImage: filename });

                return sendJson(res, 200, {
                    success: true,
                    message: "Gambar template meme berhasil diperbarui.",
                });
            }

            // API Reset Gambar Template ke Default
            if (req.method === "POST" && pathname === "/api/reset-template") {
                const cfg = loadConfig();
                if (cfg.customImage) {
                    const oldPath = path.join(getDataDir(), path.basename(cfg.customImage));
                    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
                }
                saveConfig({ customImage: "" });
                return sendJson(res, 200, {
                    success: true,
                    message: "Gambar template dikembalikan ke Mr. Crab default.",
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
                const topText = reqUrl.searchParams.get("topText");
                const bottomText = reqUrl.searchParams.get("bottomText");
                const buffer = await onPreviewMeme({ startDate, timezone, topText, bottomText });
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
