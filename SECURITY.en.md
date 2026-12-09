[한국어](SECURITY.md)

# Security policy

## Local access boundary

The dashboard binds only to `127.0.0.1` and to `::1` when available. It accepts loopback hosts on the configured port and requires `DASHBOARD_TOKEN` for API access. If the token is empty, the dashboard stays off. Using the example token from `.env.example` stops the bot from starting.

Use a long, unique random token and keep the dashboard off public reverse proxies and forwarded ports. The browser remembers the token in local storage for that dashboard address. Use **Disconnect (연결 해제)** in the top bar before closing the tab to clear the saved token.

## Credentials and logs

- Client secrets and CHZZK cookies are stored in plaintext in `data/konayuki.db`. Twitch and YouTube OAuth tokens are stored in plaintext in `.tokens/`. Secrets set in `.env` are also plaintext. Keep these files out of shared folders, cloud sync, and public backups.
- CHZZK's `NID_AUT` and `NID_SES` are Naver login credentials. Use cookies from a bot account separate from the broadcaster's main account. If they are exposed, end the affected Naver session and replace the cookies.
- Use **Disconnect (연결 해제)** on the YouTube card to remove the local token and credentials saved by the dashboard. To revoke access, remove the app from your Google account. Remove any credentials you entered directly in `.env` from that file as well. [Manage Google account permissions](https://security.google.com/settings/security/permissions)
- Turning on `DEBUG` writes chat authors and messages to process output, which can end up in `logs/` depending on how the bot is started. Redact tokens, cookies, secrets, and chat content from logs and screenshots attached to issues or vulnerability reports.

## Reporting a vulnerability

Use **Security and quality → Report a vulnerability** in the GitHub repository to submit a private report. Include the affected version or commit, your operating system and Node.js version, the impact, and reproduction details with secrets removed. [GitHub's private reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

If the private reporting button is unavailable, use a public issue only to request a private contact method. Share vulnerability details and reproduction material through that private channel.
