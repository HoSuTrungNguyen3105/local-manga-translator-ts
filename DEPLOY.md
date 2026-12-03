# Deploy lên GitHub Pages

App là web tĩnh 100% (không backend) nên deploy thẳng lên GitHub Pages được.
Địa chỉ sau khi deploy: **https://hosutrungnguyen3105.github.io/local-manga-translator-ts/**

> Repo phải để **public** (Pages gói miễn phí không phục vụ repo private).

## Bước 1 — Tạo file workflow (làm tay 1 lần duy nhất)

GitHub App của Muse **không có quyền ghi vào `.github/workflows/`** (GitHub chặn,
lỗi 403), nên file này phải do chủ repo tạo. Cách nhanh nhất: trên trang GitHub
của repo → **Add file → Create new file** → đặt tên file đúng là:

```
.github/workflows/deploy.yml
```

→ dán toàn bộ nội dung dưới đây → **Commit changes**:

```yaml
name: Deploy to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm run build
        env:
          VITE_BASE: /local-manga-translator-ts/
          # VITE_GROQ_API_KEY: ${{ secrets.VITE_GROQ_API_KEY }}  # xem cảnh báo bên dưới, mặc định KHÔNG bật
      - uses: actions/upload-pages-artifact@v3
        with:
          path: frontend/dist

  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

## Bước 2 — Bật Pages

Vào **Settings → Pages** của repo → mục **Build and deployment** →
**Source: GitHub Actions**.

## Bước 3 — Chạy deploy

Mỗi lần push/merge vào `main`, workflow tự build + deploy. Chạy lần đầu ngay:
tab **Actions** → workflow *Deploy to GitHub Pages* → **Run workflow**.
Xong mở: https://hosutrungnguyen3105.github.io/local-manga-translator-ts/

## Userscript khi dùng bản deploy

- Link cài script: `https://hosutrungnguyen3105.github.io/local-manga-translator-ts/manga-translator.user.js`
- Script mặc định trỏ về `http://localhost:5173`. Muốn nó dùng bản deploy thì:
  icon Tampermonkey → menu của script → **Đổi địa chỉ Web UI** → nhập
  `https://hosutrungnguyen3105.github.io/local-manga-translator-ts` → tải lại cả hai tab.

## ⚠️ Cảnh báo về API key

**Không đặt key Groq thật vào GitHub Secrets để build Pages công khai.**
Mọi biến `VITE_*` đều bị nhúng thẳng vào file JS công khai của trang web —
ai mở trang cũng đọc được key trong bundle. Bản deploy công khai này chỉ để
kiểm tra giao diện + cầu nối userscript (không cần key). Dịch thật bằng key
thì cứ chạy local như cũ, key chỉ nằm trong `frontend/.env` trên máy của bạn.
