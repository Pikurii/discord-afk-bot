# Krab Nganggur Bot

A Discord bot built with Node.js to keep a persistent 24/7 presence in a voice channel while generating and posting daily milestone meme images. Includes a built-in web dashboard for configuration, template customization, live status monitoring, and manual testing.

## Features

- **Persistent Voice Presence**: Automatically joins a configured voice channel on startup and reconnects with exponential backoff and anti-flapping cooldowns if disconnected or moved.
- **Keep-Alive Heartbeat & Status**: Verifies connection health every 3 minutes, tracks voice uptime, and updates the bot's Discord activity status to reflect the current day count.
- **Automated Daily Memes**: Generates custom meme images using `node-canvas` based on a configurable start date and posts them on a cron schedule.
- **Web Dashboard**: Built-in HTTP interface (default port `3010`) with optional password protection for managing the bot token, selecting Discord servers and channels from dropdowns, customizing meme text (`{day}`) and template images, previewing output, and viewing runtime logs.
- **Commands**: Supports both the `/ceknganggur` slash command and the `!ceknganggur` prefix command to generate and post the current day's meme on demand.

## Tech Stack

- **Runtime**: Node.js (v20)
- **Discord**: `discord.js` v14, `@discordjs/voice`
- **Image Rendering**: `canvas` (`node-canvas`)
- **Scheduling & Time**: `node-cron`, `luxon`
- **Deployment**: Docker & Docker Compose

## Quick Start (Docker)

1. Clone the repository:
   ```bash
   git clone https://github.com/Pikurii/discord-afk-bot.git
   cd discord-afk-bot
   ```

2. Build and start the container:
   ```bash
   docker compose up -d --build
   ```

3. Open the web dashboard in your browser:
   ```
   http://<server-ip>:3010
   ```

4. Enter your Discord bot token, save the configuration, then select your target voice channel, text channel, start date, and cron schedule from the dashboard.

Configuration and uploaded template images are persisted in `./data` via a Docker volume mount.

## Local Development

Install system dependencies required by `node-canvas` (Cairo, Pango, libjpeg, giflib, librsvg), then:

```bash
npm install
npm start
```

The dashboard will be available at `http://localhost:3010`.

## Configuration

Settings can be managed either through the web dashboard (`data/config.json`) or via environment variables as fallback defaults.

| Variable | Description | Default |
| :--- | :--- | :--- |
| `PORT` | Port for the web dashboard | `3010` |
| `DASHBOARD_PASSWORD` | Optional password or PIN to lock the web dashboard | - |
| `TOKEN` | Discord bot token | - |
| `CHANNEL_ID` | Target voice channel ID | - |
| `TEXT_CHANNEL_ID` | Target text channel ID for daily memes | - |
| `START_DATE` | Reference start date (`YYYY-MM-DD`) | Current date |
| `CRON` | Cron expression for daily meme posts | `0 3 * * *` |
| `TZ` | Timezone for cron and day calculation | `Asia/Jakarta` |
| `SELF_MUTE` | Join voice channel self-muted | `true` |
| `SELF_DEAF` | Join voice channel self-deafened | `true` |

## Discord Bot Setup

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Under the **Bot** tab, enable the **Message Content Intent** (and **Server Members** / **Presence** if needed).
3. Invite the bot to your server using the `bot` and `applications.commands` scopes with `View Channels`, `Connect`, `Speak`, `Send Messages`, and `Attach Files` permissions.

## Commands

- `/ceknganggur` — Slash command that generates and replies with the meme for the current day count.
- `!ceknganggur` — Prefix command that generates and sends the meme for the current day count to the configured text channel.
