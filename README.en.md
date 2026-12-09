[한국어](README.md) · **English**

# Konayuki

Konayuki is a chat command bot with a local dashboard for Twitch, CHZZK, and YouTube Live. View live chat in one place and define commands once for the platforms you connect.

![Konayuki dashboard](docs/dashboard.png)

## Quick start

### Run from source

Node.js 22.12 or later is required. Windows releases are built with Node.js 24.

```bash
npm ci
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `DASHBOARD_TOKEN` in `.env` to the output of the last command. The example token prevents the bot from starting.

```bash
npm run build:web
npm run dev
```

Open `http://localhost:3117`, enter the token, and open **Account Connections (계정 연결)**. Set `DASHBOARD_PORT` in `.env` to use a different port. [.env.example](.env.example)

On macOS, run `npm run build` and then `bash scripts/install-service.sh` to register a LaunchAgent that starts at login. Run `bash scripts/install-service.sh --uninstall` to remove it.

### Run the Windows release

1. Download and extract the Windows x64 ZIP from GitHub Releases. The release ZIP includes `node.exe`.
2. Copy `.env.example` to `.env` and set `DASHBOARD_TOKEN` to a long random string.
3. Run `konayuki.vbs` to start the bot without a console window. Run `start.bat` to see console output directly.
4. Open `http://localhost:3117` and enter the token.

`install-service.bat` registers the bot with Windows Task Scheduler to start at login. The task attempts to restart the bot at one-minute intervals after a failure. Run `install-service.bat -Uninstall` to remove it. Background output is available in `logs\konayuki.log`.

## Platform setup

Each card in **Account Connections (계정 연결)** explains how to register an app and enter its credentials. Credentials saved in the dashboard take precedence for each field. The corresponding `.env` value applies when a field has no saved value.

### Twitch

Create an OAuth app and register the redirect URI shown on its card. With the default port, this is `http://localhost:3117/oauth/twitch`. Save the client ID, client secret, and broadcaster login names in the dashboard, then select **Connect (연결)** and authorize as the bot account. [Twitch Developer Console](https://dev.twitch.tv/console)

### CHZZK

Enter the broadcaster's channel ID. To send replies, save the Naver login cookies `NID_AUT` and `NID_SES` from a separate bot account, then select **Reconnect (재연결)**. The dashboard saves the cookies after a successful login check. A channel configured without cookies connects in read-only mode.

Cookie-based access uses an unofficial CHZZK API. It can trigger account protection measures, and API changes may interrupt the connection. Keep the broadcaster's main account cookies out of the bot.

### YouTube

Enable YouTube Data API v3 in a Google Cloud project and create a **Desktop app** OAuth client. Save its client ID and client secret on the card, then select **Connect (연결)** and authorize access in your system browser. The default callback is `http://127.0.0.1:3119/oauth/youtube`. With an external consent screen in Testing, the refresh token for this integration expires after seven days. If needed, move the consent screen to Production and reconnect in the dashboard. [Google Cloud console](https://console.cloud.google.com/) · [Desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app#redirect-uri_loopback) · [Token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

#### Chat reception and quota

- After authorization, enabling YouTube reception checks for active broadcasts roughly once a minute. When one broadcast is active, the bot receives its chat automatically. When several are active, choose them in **YouTube Streams (YouTube 스트림)**. Turning reception off stops broadcast discovery and chat polling.
- `YOUTUBE_POLLING_ENABLED` sets the default when the database has no saved setting. The saved dashboard toggle takes precedence.
- The YouTube Data API endpoints used here share a default allowance of 10,000 units per day per Google Cloud project. `YOUTUBE_POLL_MIN_MS` defaults to 20,000 ms. The bot follows a longer interval when the API requires one. Enabling concurrent viewer counts adds a viewer lookup during discovery when broadcasts are active. [YouTube API quota](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits)
- The dashboard estimates usage from calls such as broadcast discovery and chat polling, with the daily count resetting at midnight Pacific Time. It counts one unit per discovery call and five per chat read. Polling one chat every 20 seconds is estimated at about 900 units an hour for reads alone. Check the Google Cloud console's quota page for actual usage.

#### Terms and privacy

The YouTube Terms of Service apply when you use Konayuki's YouTube integration. Google's Privacy Policy applies to data Google processes. [YouTube Terms of Service](https://www.youtube.com/t/terms) · [Google Privacy Policy](https://policies.google.com/privacy)

The bot uses the YouTube Data API to fetch broadcast information and chat and send command replies to YouTube. The dashboard keeps recent incoming chat in memory for display. Turning on `DEBUG` can put chat authors and messages in local logs. **Disconnect (연결 해제)** deletes the YouTube credentials saved by the dashboard and the local OAuth token. You can revoke the app's Google access from your account. [Manage Google account permissions](https://security.google.com/settings/security/permissions)

## Dashboard

- **Live chat** shows up to 120 recent messages from connected platforms and offers platform filters and timestamps.
- **Custom commands** support a trigger, comma-separated aliases, a response, a cooldown, permissions, and platform selection. Responses can use `{author}`, `{platform}`, `{args}`, and `{channel}`. Changes apply on save.
- **Built-in commands** can be enabled or disabled. `!echo` is the command with the default prefix `!` and is limited to broadcasters and moderators.
- **Settings** control the command prefix, enabled platforms, YouTube reception, and concurrent viewer counts. Platform enablement applies on the next start or when that platform reconnects.
- **Display** supports light and dark themes and a mobile layout. When Chrome or Edge offers an install menu, you can install the dashboard as an app.

## Local security

The dashboard binds to `127.0.0.1` and to `::1` when available. API access requires `DASHBOARD_TOKEN`, and the browser remembers the entered token in local storage for that dashboard address.

Client secrets and CHZZK login cookies are stored in plaintext in `data/konayuki.db`. OAuth tokens are stored in plaintext in `.tokens/`. Values set directly in `.env` are also plaintext. Avoid running the bot under a shared account or from a cloud-synced folder, and redact secrets and chat content before sharing files or logs. When `DEBUG` is enabled, chat authors and message text appear in process output, which background launchers save to local logs. [Security policy and vulnerability reporting](SECURITY.en.md)

## Development and releases

```bash
npm run dev
npm run typecheck
npm test
npm run build
```

For UI development, leave the bot running and start `npm run dev:web` in a separate terminal. Vite proxies `/api` to the local bot. If the bot uses a different port, set the same `DASHBOARD_PORT` in the shell that launches Vite.

`src/` contains the platform adapters, command router, and dashboard REST/SSE server. `web/` contains the React dashboard, and `scripts/` handles packaging and startup registration.

```bash
npm run package
npm run package -- --no-runtime
```

Run the packager on Windows or macOS to create a Windows x64 ZIP in `build/`. The default ZIP contains Node.js, runtime dependencies, the built dashboard, startup scripts, and licenses. To use a `--no-runtime` ZIP, install Node.js 22.12 or later on Windows.

When a tag starting with `v` is pushed, GitHub Actions builds the ZIP on Windows, tests extraction and startup, and attaches it to a GitHub release. A manual run produces an Actions artifact. [Release workflow](.github/workflows/release.yml)

## License and notices

Konayuki is distributed under the MIT License. The third-party notices list the licenses included in the source and Windows ZIP and where to find them. [MIT License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Konayuki is an independent project with no affiliation with or endorsement from Twitch Interactive, NAVER/CHZZK, or Google/YouTube. Service names and logos belong to their respective trademark owners.
