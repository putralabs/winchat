# Deployment

`docker-compose.prod.yml` runs Nginx, the API, PostgreSQL, Redis, MinIO, the backup worker, Prometheus, Grafana, and the database exporter. Only Nginx publishes host ports. The API, database, cache, and object storage stay on the internal network. Prometheus and Grafana bind to localhost for access through an SSH tunnel or private network.

## Prerequisites

- A host with Docker and Docker Compose.
- A DNS record for the application domain.
- TLS certificates for that domain.
- A strong `JWT_SECRET`, PostgreSQL password, and Grafana password.
- SMTP and S3 credentials if those integrations are enabled.

## Certificates

Obtain a certificate and copy it into the mounted certificate directory:

```bash
sudo certbot certonly --standalone -d chat.example.com
sudo cp /etc/letsencrypt/live/chat.example.com/fullchain.pem deployment/certs/
sudo cp /etc/letsencrypt/live/chat.example.com/privkey.pem deployment/certs/
sudo chown "$USER" deployment/certs/fullchain.pem deployment/certs/privkey.pem
```

After renewal, copy the new files and reload Nginx:

```bash
sudo certbot renew
sudo cp /etc/letsencrypt/live/chat.example.com/fullchain.pem deployment/certs/
sudo cp /etc/letsencrypt/live/chat.example.com/privkey.pem deployment/certs/
docker compose -f docker-compose.prod.yml exec frontend nginx -s reload
```

## Configuration

Create the environment file and set the production values:

```bash
cp .env.example .env
```

At minimum, review `SERVER_NAME`, `JWT_SECRET`, `POSTGRES_PASSWORD`, `GRAFANA_ADMIN_PASSWORD`, `CORS_ORIGIN`, `APP_URL`, `PUBLIC_BASE_URL`, and `EXPOSE_DEV_TOKENS`. Set `EXPOSE_DEV_TOKENS=false`.

## Start

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

| Service | Address |
| --- | --- |
| WinChat | `https://$SERVER_NAME` |
| API health | `https://$SERVER_NAME/api/v1/health` |
| Prometheus | `127.0.0.1:9090` |
| Grafana | `127.0.0.1:3001` |

Nginx redirects HTTP to HTTPS and applies HSTS, CSP, and other security headers.

## Backups

The backup worker writes a compressed `pg_dump` at startup and every 24 hours. It keeps seven days by default. Set `BACKUP_INTERVAL_SECONDS` and `BACKUP_RETENTION_DAYS` in `.env` to change that schedule.

List backups:

```bash
docker compose -f docker-compose.prod.yml exec backup ls -lh /backups
```

Restore while the API is stopped:

```bash
docker compose -f docker-compose.prod.yml stop backend
docker compose -f docker-compose.prod.yml exec backup sh /scripts/restore.sh /backups/winchat-YYYYMMDDTHHMMSSZ.dump
docker compose -f docker-compose.prod.yml start backend
```

Copy backups to another host or storage service. A volume on the same machine does not protect against host loss.

## Monitoring

Prometheus scrapes `/metrics`, the PostgreSQL exporter, and HTTP probes for the frontend and API. The included alert rules cover backend, database, and probe failures. Grafana provisions the Prometheus datasource and WinChat overview dashboard.

The `/metrics` endpoint reports process availability, database reachability, online users, and stored record counts.
