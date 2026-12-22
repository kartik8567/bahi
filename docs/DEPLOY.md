# Deploying Bahi on one VPS

Needs: a small Linux VPS (1 GB RAM is enough to start), a domain, Docker.

1. Create the VPS (Ubuntu 24.04, Mumbai/Bangalore region). Point an **A record** for `app.yourdomain.com` at its IP.
2. On the VPS: `curl -fsSL https://get.docker.com | sh`
3. `git clone https://github.com/kartik8567/bahi /opt/bahi && cd /opt/bahi`
4. `cp deploy/env.example .env`, then edit it: set `DOMAIN`, a long random `ADMIN_KEY` (`openssl rand -hex 24`), and later `PAY_URL` and `RAZORPAY_WEBHOOK_SECRET` (rupee shops), or `PAY_URL_USD`, `SUPPORT_EMAIL` and `STRIPE_WEBHOOK_SECRET` (US shops; see `docs/US-EDITION.md`).
5. `docker compose up -d --build`. Caddy fetches the HTTPS certificate on its own (ports 80 and 443 must be open).
6. Open `https://app.yourdomain.com/admin` and sign in with the admin key.

Razorpay: add a webhook to `https://app.yourdomain.com/api/pay/webhook` for the `payment.captured` event, with the same secret as in `.env`. Put `shop`, `plan` and `months` in the payment's notes.

Update: `cd /opt/bahi && git pull && docker compose up -d --build`. The data lives in the `bahi-data` volume and is untouched.

Backups: `crontab -e` and add `0 2 * * * /opt/bahi/deploy/backup.sh`. It keeps 30 daily copies in `/opt/bahi-backups`. Also turn on the provider's weekly snapshots, and copy the backups off the server.

Before real customers: do a restore drill (stop, replace the db file in the volume with a backup, start, check a shop syncs).
