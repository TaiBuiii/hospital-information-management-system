# Chương 4 (LaTeX) – hướng dẫn dùng

## Có gì trong thư mục này

| Tệp / thư mục | Nội dung |
|---|---|
| `chapter4.tex` | Nội dung chương 4: 4.1 môi trường triển khai, 4.2 giao diện (có đủ ảnh chụp màn hình), 4.3 kiểm thử |
| `main.tex` | Tệp bọc để biên dịch riêng chương 4 (có sẵn danh sách gói cần dùng) |
| `images/` | Ảnh chụp màn hình do bộ test Playwright tự chụp khi chạy |
| `generated/` | Các bảng kết quả test sinh tự động từ lần chạy thật (`build.py`) – không sửa tay |
| `results/` | Kết quả thô của các lần chạy (`pytest.xml`, các tệp JSON của Playwright) |
| `build.py` | Đọc `results/` và sinh lại `generated/` |

## Đưa vào Overleaf (latex.uitiot.vn)

1. Vào dự án → **Upload** → tải lên cả thư mục `images/`, `generated/` và hai tệp `chapter4.tex`, `main.tex`
   (hoặc nén tất cả thành một tệp .zip rồi tạo dự án mới bằng **Upload Project**).
2. Nếu báo cáo của nhóm đã có tệp chính riêng: chép các dòng `\usepackage` trong `main.tex` vào phần mở đầu
   (cần: `graphicx`, `booktabs`, `longtable`, `array`, `xcolor`, `float`, `caption`, `listings`, `tikz` + thư viện
   `positioning`, `arrows.meta`), rồi thêm `\input{chapter4}` đúng chỗ của chương 4.
3. Biên dịch bằng **XeLaTeX** hoặc **LuaLaTeX** (hoặc pdfLaTeX với `inputenc` utf8 + `fontenc` T5 như trong `main.tex`).
   Chương đã có `\graphicspath{{images/}}`, nên ảnh luôn tìm thấy nếu thư mục `images/` nằm cạnh tệp chính.

## Chạy lại để cập nhật số liệu và ảnh

```
docker compose up -d --build
cd backend && uv run pytest -q --junitxml=../docs/chapter4/results/pytest.xml
cd e2e
E2E_BASE_URL=http://127.0.0.1:8090 BROWSER=chromium E2E_JSON=../docs/chapter4/results/e2e-flows-chromium.json npx playwright test
E2E_BASE_URL=http://127.0.0.1:8090 BROWSER=chromium npx playwright test -c chapter4/playwright.config.ts   # chụp lại ảnh
# lặp lại với BROWSER=firefox và BROWSER=webkit (các lần này không chụp ảnh)
python ../docs/chapter4/build.py
```
