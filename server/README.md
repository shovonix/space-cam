# Share live view: meeting point

`live-server.mjs` lets the shooter's browser and a teammate's browser find each other. Picture and notes go
directly between the two browsers; this service only passes short connection notes and stores nothing.
Node 18 or newer, no packages.

## Local test
Start both servers from `.claude/launch.json`: `space-cam` (port 8000) and `space-cam-live` (port 8791).
On localhost the page talks to `http://localhost:8791/live-api`; on the live site to `/live-api` on the same address.

## VPS setup (once, as root)

1. Check Node: `node -v` (needs 18+). If missing: `apt install -y nodejs`.

2. Service file `/etc/systemd/system/spacecam-live.service`:

   ```ini
   [Unit]
   Description=Space Cam live view meeting point
   After=network.target

   [Service]
   User=spacecam
   WorkingDirectory=/home/spacecam/htdocs/spacecam.shovonix.dev
   ExecStart=/usr/bin/node server/live-server.mjs
   Environment=PORT=8791
   Restart=always
   RestartSec=2
   NoNewPrivileges=true
   ProtectSystem=strict
   ProtectHome=read-only
   PrivateTmp=true

   [Install]
   WantedBy=multi-user.target
   ```

   Then: `systemctl daemon-reload && systemctl enable --now spacecam-live`

3. CloudPanel → site `spacecam.shovonix.dev` → Vhost: add inside the `server { … }` block that serves the site, then save:

   ```nginx
   location /live-api/ {
     proxy_pass http://127.0.0.1:8791;
     proxy_http_version 1.1;
     proxy_set_header Connection "";
     proxy_set_header X-Real-IP $remote_addr;
     proxy_buffering off;
     proxy_cache off;
     proxy_read_timeout 1h;
   }
   location /server/ { return 404; }
   ```

4. Check: `curl -s https://spacecam.shovonix.dev/live-api/health` → `{"ok":true,"rooms":0,"peers":0}`

## After a deploy that changes `server/live-server.mjs`
`systemctl restart spacecam-live` (people watching reconnect by themselves within a few seconds).

## Limits
3 viewers per link, 12 connections per address, 300 links at once. No relay server yet: when a network blocks
direct links, the teammate sees "Couldn't connect". A relay (coturn on the VPS) is the fix if that shows up.
