# BIDA 3D — 6 Lỗ · 3 Băng · Líp (Full-Stack Multiplayer)

Web 3D Billiards (Three.js + TypeScript) với giao diện đen trắng tối giản, vật lý bi 240Hz, khung xương Mixamo / 2-Bone IK và **Sảnh Multiplayer thời gian thực** (tạo bàn công khai/riêng tư, đặt mật khẩu, thấy bàn trực tiếp, chat phòng, WebSocket Relay + PeerJS fallback).

## Chạy cục bộ (Full-Stack: Web + Sảnh Multiplayer + WebSocket)

```bash
npm install
npm run build
npm start
```

Mở trình duyệt tại `http://127.0.0.1:4173/` (mở 2 tab hoặc 2 máy chung mạng LAN qua IP máy chủ để tạo bàn & vào bàn trực tiếp).

## Nâng cấp tướng LMHT sang Mixamo FBX gốc (tuỳ chọn)

1. Kéo thả 4 file sạch không vũ khí trong `mixamo-upload/` lên https://www.mixamo.com → tải **FBX Binary (.fbx) T-Pose**.
2. Đặt vào `public/assets/mixamo-champions/` (`braum.fbx`, `ekko.fbx`, `masteryi.fbx`, `nasus.fbx`).
3. Chạy:
```bash
npm run sync-mixamo
npm run build
```

## Deploy đầy đủ lên Internet (có Sảnh Multiplayer Live)

### Cách 1: Cloudflare Workers + Durable Objects (Miễn phí, toàn cầu, nhanh nhất)
Cấu hình sẵn trong `wrangler.jsonc` & `worker/index.ts` (phục vụ cả static `./dist`, `/api/rooms` và `/ws`):
```bash
npm run build
npx wrangler login
npx wrangler deploy
```

### Cách 2: Fly.io (Docker + Node server `server/index.mjs`)
Cấu hình sẵn trong `Dockerfile` & `fly.toml`:
```bash
flyctl auth login
flyctl deploy
```

### Cách 3: Render.com (1-click Blueprint)
Đẩy thư mục `bida-3d-web` lên GitHub và chọn **New → Blueprint**, Render tự đọc `render.yaml` (`npm install && npm run build` → `node server/index.mjs`).

### Cách 4: Docker tự host (VPS)
```bash
docker build -t bida-3d .
docker run -p 8080:8080 bida-3d
```
