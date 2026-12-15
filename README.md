# video-room-webrtc

A small video room built with Next.js, WebRTC, mediasoup and Socket.io.

- `chatroom` — Next.js client (landing page, room UI, chat, admin controls).
- `webrtc-server` — NestJS signaling gateway and mediasoup SFU.

### Docker Compose with nginx and TLS

`docker-compose-dev.yaml` builds both apps, publishes the mediasoup media ports and puts nginx in
front of them. nginx terminates TLS with the mkcert certificates in `chatroom/certificates`,
proxies `/` to Next.js and `/webrtc-server/...` (including Socket.IO) to the NestJS server, and
also exposes a dedicated TLS signaling listener at `wss://localhost:3001`. When no certificate is
present, a self-signed one is generated on first start.

```bash
# optional: override ports, origins or the advertised media address
cp .env.example .env
docker compose -f docker-compose-dev.yaml up --build
```

Open `https://localhost`. The default `.env.example` uses the nginx origin. For another device on
the LAN, set `MEDIASOUP_ANNOUNCED_ADDRESS` to the Docker host's IP and add that device's origin to
`CORS_ORIGINS`, `CSRF_TRUSTED_ORIGINS` and `ALLOWED_DEV_ORIGINS`.

### Signaling server configuration

`webrtc-server/.env.example` documents the available settings. Important values:

- `PORT` — HTTP/WebSocket port (default `3001`).
- `CORS_ORIGINS` / `CSRF_TRUSTED_ORIGINS` — the web client origins allowed to connect.
- `HTTPS_PRIVATE_KEY` / `HTTPS_PUBLIC_CERT` — optional TLS files. When both exist the server serves
  HTTPS; otherwise it runs over HTTP for local development.
- `MEDIASOUP_LISTEN_IP`, `MEDIASOUP_ANNOUNCED_ADDRESS`, `WEBRTC_SERVER_UDP_PORT` /
  `WEBRTC_SERVER_TCP_PORT` — mediasoup WebRTC listener configuration. When the server listens
  on `0.0.0.0` and no announced address is given, it advertises the machine's LAN IPv4 address
  automatically so guests on the same network can reach the SFU. Set
  `MEDIASOUP_ANNOUNCED_ADDRESS` explicitly when running behind NAT or port forwarding. Each SFU
  worker listens on its own port starting at `WEBRTC_SERVER_*_PORT`, so when running in Docker
  keep the matching port range published (`WEBRTC_SERVER_*_PORT_END`, default `44459`).
- `SFU_WORKER_POOL` — number of mediasoup workers (use at least `2` when creating rooms with pipe
  transports).
- `SFU_MAX_ROOMS` — maximum number of concurrent rooms (default `50`). Room creation is also
  rate-limited per connection.

The client resolves the signaling URL automatically: when `NEXT_PUBLIC_SIGNALING_URL` points at
`localhost`/`127.0.0.1` but the page is opened from another host (for example
`https://192.168.1.2`), it connects to that same host on port `443` instead. Set
`NEXT_PUBLIC_SIGNALING_URL` when the signaling server lives on a different host.

To open the room from another device on the LAN, add that client origin to the server's
`CORS_ORIGINS` and, while running `next dev`, to the client's `ALLOWED_DEV_ORIGINS` (comma
separated hostnames). Browsers only expose camera, microphone and screen capture in secure contexts:
from another device use `https://` (configure the HTTPS settings above) or a localhost tunnel, since
plain `http://<lan-ip>:3000` will not offer media capture.

Rooms are intentionally ephemeral: they close when the host leaves or when the end-room action is
used, and no messages or recordings are stored.
