# Game bài UNO

Game bài online 2–6 người. Mỗi người nhận 7 lá và người đầu tiên tự đánh một lá để mở bàn. Lượt sau đánh lá cùng màu, lá số cùng số hoặc lá chức năng hợp lệ. Nếu không có lá hợp lệ, người chơi bấm rút từng lá cho đến khi gặp lá có thể đánh; nếu chồng bài hết sau khi xáo lại thì người chơi mất lượt. Toàn bộ luật và trạng thái bài được máy chủ xác thực; trình duyệt không biết bài của người khác.

## Chạy trên máy

Yêu cầu Node.js 20 trở lên. Dự án không dùng dependency bên ngoài.

```bash
npm start
```

Mở `http://localhost:3000`. Để kiểm thử nhiều người, mở thêm cửa sổ ẩn danh hoặc một trình duyệt khác, rồi vào bằng mã phòng. Link chỉ mở trang chủ; mỗi phòng được phân biệt bằng mã riêng.

Kiểm tra tự động:

```bash
npm test
npm run check
```

## Triển khai để gửi link cho bạn bè

### Render

1. Đẩy thư mục này lên một repository GitHub.
2. Trên Render chọn **New → Blueprint**, kết nối repository. File `render.yaml` sẽ tự điền cấu hình; hoặc chọn **Web Service** để cấu hình thủ công.
3. Runtime chọn **Node**, Build Command để trống, Start Command là `npm start`.
4. Chọn gói phù hợp rồi bấm **Create Web Service**. Render tự truyền biến `PORT`; không cần cấu hình thêm.

### Railway

1. Tạo project mới từ GitHub repository.
2. Railway tự nhận `package.json`; nếu cần, đặt Start Command là `npm start`.
3. Trong **Networking**, tạo public domain và gửi đường link đó cho bạn bè.

## Cách chơi và hành vi đặc biệt

- Chủ phòng tạo phòng, chia sẻ link/mã 5 ký tự và bắt đầu khi có từ 2 người.
- Mỗi người nhận 7 lá. Đánh cùng màu, cùng số hoặc cùng ký hiệu.
- `+2` được cộng dồn. Lá `Đảo chiều` đúng màu trả toàn bộ mức phạt (`+2`, `+4`, `+8`…) cho người vừa đánh mà không đổi chiều chơi. Người bị trả phạt vẫn phải rút đủ dù đang có lá thường cùng màu hoặc cùng số.
- `+4` không cộng dồn với `+2` nhưng được cộng dồn với `+4` khác thành `+8`, `+12`… Người nhận có thể đánh tiếp `+4`, nhận toàn bộ phạt, thách thức hoặc dùng `Đảo chiều` đúng màu đã chọn để trả toàn bộ số lá. Game cho phép đánh `+4` ở mọi thời điểm; máy chủ lưu kín việc người đánh còn lá cùng màu trước đó để xử lý thách thức.
- Thách thức `+4` thành công khi người ra `+4` không còn lá cùng màu trước đó: người ra `+4` rút đúng 4 lá, người thách thức giữ lượt. Nếu người ra `+4` vẫn còn lá cùng màu, người thách thức rút 6 và mất lượt.
- Mỗi lần bấm rút chỉ lấy một lá. Khi nhận phạt `+2` hoặc `+4`, người chơi rút từng lá cho đủ số phạt; nếu vẫn chưa có lá cùng màu với lá phạt (hoặc màu đã chọn của `+4`) thì tiếp tục rút từng lá. Khi có lá hợp lệ, người chơi được đánh ngay và không mất lượt.
- Nút `UNO!` có thể bấm khi còn 2 lá trước khi đánh lá áp chót, hoặc ngay khi còn 1 lá. Người khác có thể bắt lỗi trước hành động tiếp theo.
- Phiên chơi được lưu trong `localStorage`, vì vậy tải lại trang sẽ tự vào lại đúng phòng và đúng tay bài.

## Kiến trúc và giới hạn vận hành

- `server.js`: HTTP API, phục vụ giao diện và giữ danh sách phòng.
- `src/game-engine.js`: luật chơi thuần phía máy chủ.
- `public/`: giao diện mobile-first không cần build.
- `test/`: các ví dụ luật và tình huống biên dùng `node:test`.

Phòng hiện được giữ trong bộ nhớ và tự hết hạn sau 12 giờ. Khi triển khai một instance đơn lẻ, tải lại trang/mất mạng ngắn vẫn khôi phục bình thường. Việc khởi động lại máy chủ sẽ xóa phòng đang chạy; để chạy nhiều instance hoặc cần lưu xuyên lần deploy, hãy thay kho phòng bằng Redis/database và bật sticky session.
