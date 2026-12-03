# Manga Dịch – AI Manga/Comic Translator (chạy 100% trên trình duyệt)

Dịch trang manga/comic sang tiếng Việt bằng **Groq Cloud** hoặc **Ollama local**. **Không có backend, không có database**:

- OCR (`tesseract.js`), gọi API dịch (Groq/Ollama) và vẽ chữ tiếng Việt (Canvas) đều chạy **trong trình duyệt**.
- **API key chỉ đọc từ file `frontend/.env`** (`VITE_GROQ_API_KEY`) – không nhập key trong giao diện, key không lưu trong localStorage. Cài đặt còn lại (provider, model đã chọn, giọng văn…) lưu trong **localStorage**.
- Khi mở app lần đầu, app tự dùng key trong `.env` để **lấy danh sách model từ nhà cung cấp rồi hiện lên ô select** – chỉ việc chọn model để dịch, không phải gõ tên model.
- Ảnh đã dịch chỉ nằm trong bộ nhớ của tab → bấm **“Tải tất cả ảnh (ZIP)”** để lưu toàn bộ (mỗi chương một thư mục, ảnh đánh số `001.jpg`, `002.jpg`…). Có cả nút **“Tải ZIP chương”** và tải từng ảnh.

Gồm:

- **Web UI** (React 19 + Vite + Tailwind): cài đặt, thư viện trang Gốc | VI, trình sửa bong bóng (sửa chữ, kéo/đổi kích thước, cỡ chữ, màu, viền), kéo thả ảnh/ZIP/CBZ, xuất ZIP.
- **Userscript Tampermonkey**: tự nhận diện trang trên `novelcool.com`, chọn ảnh bằng chuột trên mọi trang, tải ảnh qua `GM_xmlhttpRequest` (vượt CORS/hotlink) rồi chuyển sang tab Web UI để dịch, sau đó thay ảnh tại chỗ.

## 1. Chạy

Yêu cầu Node.js ≥ 20 (chỉ để chạy Vite dev server).

```bash
cd local-manga-translator-ts
npm install
# Tạo file env (chỉ làm 1 lần): copy frontend/.env.example thành frontend/.env
# rồi điền VITE_GROQ_API_KEY=<key của bạn> vào đó
npm run dev          # mở http://localhost:5173
```

Trong cột Cài đặt:

- **Groq Cloud**: key lấy từ `frontend/.env` (`VITE_GROQ_API_KEY`, miễn phí tại https://console.groq.com/keys) – giao diện chỉ hiện trạng thái *đã/chưa cấu hình*, không có ô nhập key. Vừa vào trang, danh sách model được lấy bằng key đó và hiện trong ô **select Model dịch** → chọn model → *Lưu cài đặt*. Sửa `.env` xong phải khởi động lại `npm run dev`.
- **Ollama**: local thì `ollama pull qwen2.5:7b` → chọn *Ollama Local* – danh sách model tự lấy từ Ollama (`/api/tags`) hiện trong ô select → *Kiểm tra kết nối* → *Lưu*. Địa chỉ mặc định lấy từ `VITE_OLLAMA_URL` trong `.env`, local không cần key. Muốn dùng **Ollama Cloud** thì đặt `VITE_OLLAMA_URL=https://ollama.com` và `VITE_OLLAMA_API_KEY=<key>` trong `.env` (bản deploy: GitHub Secret cùng tên + thêm vào env của bước build trong workflow) – app tự gửi key dạng Bearer. Lưu ý: trang deploy là https nên không gọi được Ollama local ở 127.0.0.1, chỉ Cloud mới chạy được trên bản deploy.
  Ollama mặc định cho phép trang `localhost` gọi tới. Nếu báo lỗi kết nối/CORS, đặt biến môi trường `OLLAMA_ORIGINS=*` rồi khởi động lại Ollama.

> API key chỉ nằm trong file `frontend/.env` trên máy của bạn (đã git-ignore) và được gửi thẳng từ trình duyệt tới Groq.
> Lần đầu OCR một ngôn ngữ, tesseract.js tải dữ liệu ngôn ngữ (~10–20MB) từ CDN; trình duyệt tự cache cho lần sau.

Muốn build tĩnh: `npm run build` → thư mục `frontend/dist` mở bằng bất kỳ static server nào (`npm run preview`).

## 2. Userscript

1. Cài **Tampermonkey**.
2. Khi `npm run dev` đang chạy, mở **http://localhost:5173/manga-translator.user.js** (hoặc nút *Userscript* trên Web UI) → *Install*.
3. Giữ tab **Web UI** mở (nếu chưa mở, userscript tự mở nó ở tab nền khi bạn bấm dịch).

Cách hoạt động (không qua server):

```
tab novelcool ──(Tampermonkey storage)──▶ userscript trong tab Web UI ──postMessage──▶ Web UI: OCR + Groq/Ollama + vẽ chữ
tab novelcool ◀──(Tampermonkey storage)── ảnh đã dịch ◀──────────────────────────────┘
```

Dữ liệu trung chuyển trong Tampermonkey storage bị xóa ngay sau khi đọc. Sửa bong bóng trên Web UI → ảnh trên trang truyện cập nhật ngay.

Bảng điều khiển góc dưới phải trên `novelcool.com`:

| Nút | Chức năng |
| --- | --- |
| 🔍 Auto-Detect Pages | Tìm các ảnh trang truyện và tô sáng |
| 🎯 Pick Image (Hover & Click) | Rê chuột lên ảnh bất kỳ rồi bấm để dịch (Shift+Click chọn nhiều, Esc thoát) |
| ▶ Translate Visible | Dịch các trang đang hiển thị |
| ⏩ Dịch cả chương | Dịch tất cả trang tìm được |
| 🔁 Toggle Original / VI | Chuyển ảnh gốc / ảnh dịch |
| Tự dịch khi cuộn trang | `IntersectionObserver` tự dịch trước các trang sắp tới |

Trang web khác: menu Tampermonkey → *Bật Manga Dịch trên &lt;tên miền&gt;*. Đổi địa chỉ Web UI: menu → *Đổi địa chỉ Web UI*.

## 3. Trình sửa bong bóng

- Bấm khung đỏ → ô nhập nhanh hiện dưới bong bóng; ảnh vẽ lại ngay.
- Kéo khung để di chuyển chữ, kéo góc dưới phải để đổi kích thước.
- Bảng bên phải: cỡ chữ, màu chữ, màu nền che chữ gốc, viền chữ, ẩn bong bóng (lỗi OCR).
- Sửa văn bản gốc khi OCR sai → **Dịch lại trang**. **Thêm ô chữ** cho chữ bị sót.
- Phím tắt: `←/→` chuyển trang, `Delete` ẩn bong bóng, `Esc` đóng.

## 4. Mẹo chất lượng

- **Tesseract** tốt nhất với chữ Latin (Anh/Tây Ban Nha). Ứng dụng tìm các bong bóng trắng, che phần tranh xung quanh rồi OCR từng bong bóng nên ít bị nhiễu screentone.
- Tiếng **Nhật/Trung/Hàn** hoặc chữ viết tay: chọn **OCR: Vision AI** (Groq `meta-llama/llama-4-scout-17b-16e-instruct` hoặc Ollama `qwen2.5vl:7b`).
- Ô *Ghi chú / bảng thuật ngữ* được gửi kèm mọi lần dịch (tên riêng, cách xưng hô…).
- Font: `frontend/public/fonts/Inter-Bold.otf` (SIL OFL, đủ dấu tiếng Việt). Đổi font bằng cách thay file và sửa `FONT_URL` trong `src/lib/renderer.ts`.

## 5. Cấu trúc

```text
frontend/
  src/App.tsx                     # layout + nút "Tải tất cả ảnh (ZIP)"
  src/components/                 # SettingsPanel, PageGallery, BubbleEditor, UploadDropzone
  src/hooks/useUserscriptBridge.ts# nhận ảnh từ userscript, trả ảnh đã dịch
  src/lib/settings.ts             # cài đặt ↔ localStorage
  src/lib/store.ts                # trang đã dịch (chỉ trong bộ nhớ)
  src/lib/ocr.ts                  # tesseract.js + tìm bong bóng + Vision OCR
  src/lib/translator.ts           # gọi Groq / Ollama từ trình duyệt
  src/lib/renderer.ts             # canvas: che chữ gốc + xuống dòng tiếng Việt
  src/lib/pipeline.ts             # OCR → dịch → vẽ, giới hạn số trang song song
  src/lib/files.ts                # ZIP / tải file
userscript/manga-translator.user.js
```
