import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import Canvas, { registerFont } from "canvas";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let memeFont = "sans-serif";

try {
    // Cari font Impact di assets/fonts relatif ke file ini atau cwd
    const fontPath = path.resolve(__dirname, "assets/fonts/Impact.ttf");
    if (fs.existsSync(fontPath)) {
        registerFont(fontPath, { family: "Impact" });
        memeFont = "Impact";
    } else {
        const cwdFontPath = path.resolve(process.cwd(), "assets/fonts/Impact.ttf");
        if (fs.existsSync(cwdFontPath)) {
            registerFont(cwdFontPath, { family: "Impact" });
            memeFont = "Impact";
        }
    }
} catch (error) {
    console.warn("[MEME] Font Impact tidak bisa dipakai, fallback ke font sistem:", error.message);
}

// Fungsi otomatis untuk memotong teks jika terlalu panjang agar tidak keluar dari gambar
const wrapText = (ctx, text, maxWidth) => {
    if (!text) return [];
    const cleanText = String(text).trim();
    if (!cleanText) return [];
    if (ctx.measureText(cleanText).width <= maxWidth) return [cleanText];

    const words = cleanText.split(/\s+/);
    const lines = [];
    let currentLine = "";

    while (words.length > 0) {
        const nextWord = words[0];
        const testLine = currentLine ? `${currentLine} ${nextWord}` : nextWord;

        if (ctx.measureText(testLine).width <= maxWidth) {
            currentLine = testLine;
            words.shift();
        } else {
            if (currentLine) {
                lines.push(currentLine);
                currentLine = "";
            } else {
                // Kata tunggal lebih panjang dari maxWidth, tetap masukkan agar tidak memicu infinite loop
                lines.push(words.shift());
            }
        }
    }

    if (currentLine) {
        lines.push(currentLine);
    }

    return lines;
};

const generateMeme = async (imageSrc, topText = "", bottomText = "") => {
    if (!imageSrc) {
        throw new Error("[MEME] Parameter imageSrc wajib diisi!");
    }

    // Resolusi path gambar jika berupa string path relatif
    let resolvedImage = imageSrc;
    if (typeof imageSrc === "string" && !imageSrc.startsWith("http") && !path.isAbsolute(imageSrc)) {
        const cwdPath = path.resolve(process.cwd(), imageSrc);
        const dirPath = path.resolve(__dirname, imageSrc);
        resolvedImage = fs.existsSync(cwdPath) ? cwdPath : dirPath;
    }

    const base = await Canvas.loadImage(resolvedImage);
    const canvas = Canvas.createCanvas(base.width, base.height);
    const ctx = canvas.getContext("2d");

    // Gambar background asli
    ctx.drawImage(base, 0, 0);

    // Konfigurasi style teks meme
    const fontSize = Math.max(16, Math.round(base.height / 10));
    ctx.font = `bold ${fontSize}px ${memeFont}`;
    ctx.textAlign = "center";
    ctx.lineWidth = Math.max(4, Math.round(fontSize / 8));
    ctx.lineJoin = "round";
    ctx.strokeStyle = "black";
    ctx.fillStyle = "white";

    const padding = 20;
    const maxWidth = Math.max(50, base.width - padding * 2);
    const lineSpacing = 10;

    // Gambar Teks Atas
    if (topText) {
        ctx.textBaseline = "top";
        const topLines = wrapText(ctx, topText, maxWidth);
        topLines.forEach((line, i) => {
            const textHeight = padding + i * (fontSize + lineSpacing);
            ctx.strokeText(line, base.width / 2, textHeight);
            ctx.fillText(line, base.width / 2, textHeight);
        });
    }

    // Gambar Teks Bawah
    if (bottomText) {
        ctx.textBaseline = "bottom";
        const bottomLines = wrapText(ctx, bottomText, maxWidth);
        if (bottomLines.length > 0) {
            const initial = base.height - padding - (bottomLines.length - 1) * (fontSize + lineSpacing);
            bottomLines.forEach((line, i) => {
                const textHeight = initial + i * (fontSize + lineSpacing);
                ctx.strokeText(line, base.width / 2, textHeight);
                ctx.fillText(line, base.width / 2, textHeight);
            });
        }
    }

    return canvas.toBuffer();
};

export default generateMeme;
