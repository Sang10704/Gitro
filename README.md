# BIDA 3D — 6 Lỗ · 3 Băng · Líp (Real-Time Multiplayer)

Web 3D Billiards (Three.js + TypeScript) với vật lý bước cố định `240Hz`, đồng bộ bi đối chiếu cùng tick không giật lùi, khung xương Mixamo + 2-Bone IK theo đường cơ thời gian thực và Sảnh Multiplayer trực tiếp trên Cloudflare Workers + Sharded Durable Objects (`LobbyHub` + `GameRoom`).

## Chạy cục bộ

### Cách 1: Giả lập đúng Cloudflare Workers + Durable Objects (`wrangler dev`)
```bash
npm install
npm run dev:worker
```
Mở `http://127.0.0.1:8788/` trên 2 cửa sổ trình duyệt để kiểm thử Sảnh `/ws/lobby` và trận đấu `/ws`.

### Cách 2: Node Server + Vite HMR
```bash
npm install
npm run build
npm start
```
Mở `http://127.0.0.1:4173/` (hoặc chạy thêm `npm run dev` ở cửa sổ thứ 2 tại `http://127.0.0.1:5173/` — Vite tự proxy `/api` và `/ws` sang cổng `4173`).

## Deploy Production lên Cloudflare Workers + Durable Objects

Cấu hình chuẩn nằm tại `wrangler.jsonc` và `worker/index.ts`:
- `LobbyHub` (`global-lobby`): quản lý danh mục bàn công khai trong RAM + SQLite và đẩy sự kiện tức thời qua `/ws/lobby`.
- `GameRoom` (1 Durable Object độc lập cho mỗi mã bàn): chuyển tiếp gói tin `25Hz/20Hz` trong phòng với độ trễ thấp, đồng bộ đồng hồ `time_ping/time_pong` và giữ phòng `45s` khi người chơi điện thoại chuyển ứng dụng gửi link mời.
- Static Assets (`./dist`): tách bundle có hash `/_immutable/*` (`immutable, 1 năm`) và tài nguyên 3D `/assets/*` (`stale-while-revalidate`).

```bash
npx wrangler login
npm run deploy
```

## Hồ sơ người chơi & Đăng nhập Google (Tùy chọn)

- **Mặc định (không cần cấu hình thêm):** Hồ sơ cơ bản (tên cơ thủ, nhân vật đã chọn, số ván, số trận thắng, chuỗi cơ cao nhất) tự động lưu trên SQLite của `LobbyHub` (Cloudflare Workers) hoặc `data/users.json` (Node Server) kèm phiên ký HMAC-SHA256 (`bida3d_session`). Người chơi mở trang hoặc bấm link mời `?room=CODE` trong Zalo/Messenger vào bàn ngay mà không bị tường đăng nhập chặn.
- **Bật liên kết tài khoản Google:**
  1. Tạo **OAuth 2.0 Client ID** (loại *Web application*) trong Google Cloud Console, khai báo domain vào *Authorized JavaScript origins* (ví dụ `http://localhost:8788`, `http://localhost:4173`, và domain Cloudflare Workers).
  2. Khai báo `GOOGLE_CLIENT_ID` trong `wrangler.jsonc` (`"vars": { "GOOGLE_CLIENT_ID": "...apps.googleusercontent.com" }`) và tùy chọn đặt khóa bí mật phiên cố định:
     ```bash
     npx wrangler secret put AUTH_SECRET
     ```
  3. Khi chạy Node Server cục bộ:
     ```bash
     GOOGLE_CLIENT_ID="...apps.googleusercontent.com" npm start
     ```

## Docker tự host dự phòng (VPS / Fly.io)

```bash
docker build -t bida-3d .
docker run -p 8080:8080 bida-3d
```
