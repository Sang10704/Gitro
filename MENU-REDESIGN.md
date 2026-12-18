# BIDA 3D · Kế hoạch menu và phòng chờ

## Phạm vi

Thiết kế lại giao diện trước trận. Giữ bố cục HUD, camera và thao tác trong trận. Khi hỗ trợ thêm người, chỉ cập nhật dữ liệu lượt và điểm trong vùng HUD hiện có. Không đưa tên chủ máy, tài khoản mẫu, tiểu sử, danh hiệu hay thông tin kỹ thuật lên giao diện.

## Trang chính

- Góc trái trên đặt tên game. Bên trái là bốn lựa chọn Online, Offline, Nhân vật, Cài đặt. Không có bảng cấu hình hoặc dòng mô tả dưới nút.
- Bên phải là nhân vật đã chọn, đứng cầm cơ, có chuyển động thở và đổi trọng tâm nhẹ. Lần đầu dùng Braum. Giữ lựa chọn đã xác nhận cho các lần mở sau.
- Camera lia chậm quanh bàn phía sau. Giữ nhân vật ở nửa phải, chữ trên vùng tối thoáng. Tách hoạt cảnh menu khỏi trận đang chơi. Giảm chuyển động trên máy yếu hoặc khi người chơi bật tùy chọn tương ứng.
- Điện thoại dọc đặt nhân vật phía trên, các nút ở dưới. Không để nút che mặt hoặc bàn tay cầm cơ.

## Nhân vật

Mở từ menu chính như một kho thay đồ. Giữ mô hình lớn, thêm hàng chân dung Braum, Ekko, Master Yi, Nasus và hai nút Chọn, Quay lại. Chạm chân dung để xem thử, kéo để xoay. Chỉ lưu sau khi bấm Chọn và cập nhật ngay nhân vật ở trang chính. Quay lại giữ lựa chọn trước. Không có màn chọn lại khi vào phòng, mở link mời hoặc chơi offline.

## Đường vào bàn

- Online → danh sách bàn → vào bàn hoặc tạo bàn → phòng chờ. Mỗi dòng chỉ hiện tên bàn, chủ bàn, luật, số ghế và biểu tượng khóa nếu cần. Cho vào bằng mã hoặc link mời. Hỏi mật khẩu khi cần.
- Offline → Đấu AI hoặc Tập luyện → chọn luật → Chơi. Độ khó chỉ hiện cho AI. Tập luyện một người vào thẳng bàn, bỏ qua phòng chờ.
- Tạo bàn → chọn luật và số chỗ. Quyền riêng tư, mật khẩu, tia ngắm và điểm thắng nằm trong cài đặt mở rộng. Chỉ hiện tùy chọn phù hợp với luật.

| Loại bàn | Số chỗ gồm chủ bàn |
| --- | --- |
| Bida lỗ, 8 bi và 9 bi | 2, 3 hoặc 4 |
| Líp và 3 băng | 1, 2 hoặc 3 |

Đề xuất mặc định 2 chỗ. Hiểu số chỗ là sức chứa tối đa. Chủ bàn có thể bắt đầu khi đủ số người tối thiểu theo luật và tất cả khách đã sẵn sàng. Bàn carom đặt 1 chỗ là chơi đơn, không mở ghế mời. Với bàn carom đặt 2 hoặc 3 chỗ, đề xuất cần ít nhất 2 người.

## Phòng chờ 3D

- Góc trên trái có nút quay lại, tên bàn và một dòng ngắn ghi luật cùng số người. Góc trên phải có mã mời, sao chép và cài đặt. Chủ bàn chỉnh luật, khách chỉ xem.
- Giữa màn hình là đội hình nhân vật đứng quanh bàn. Tự căn camera theo số chỗ. Ghế đã có người chỉ hiện tên trong game, dấu chủ bàn hoặc dấu sẵn sàng. Ghế trống có dấu + để mời. Ẩn ghế ngoài sức chứa. Không dùng thẻ thông tin lớn hay bảng chat thường trực.
- Góc dưới phải có một nút chính theo vai trò. Khách bấm Sẵn sàng hoặc Hủy sẵn sàng. Chủ bàn bấm Bắt đầu. Khi chưa thể bắt đầu, hiển thị ngắn gọn lý do ngay cạnh nút. Với bàn một người hiện Chơi.
- Nút mặt cười mở sáu hành động im lặng. Các máy trong phòng thấy động tác của đúng người chơi. Thực hiện động tác không đổi trạng thái sẵn sàng.
- Giữ nguyên đội hình khi cập nhật trạng thái. Đổi luật, số chỗ hoặc thành viên thì đồng bộ lại xác nhận. Không giảm sức chứa dưới số người đang ngồi. Khi có người mất kết nối, tạm khóa bắt đầu tới khi kết nối lại hoặc ghế được giải phóng. Xác nhận trước khi chủ bàn đóng phòng.
- Màn hình nhỏ thu gọn thanh trên, bố trí đội hình so le nếu cần, giữ nút chính trong vùng dễ chạm. Không có nút chọn nhân vật tại đây.

## Triển khai và nghiệm thu

1. Làm trang chính và kho nhân vật. Dùng lại mô hình, hoạt ảnh và cảnh 3D hiện có. Kiểm tra mở mới, đổi nhân vật, hủy, tải lại, máy tính và điện thoại.
2. Tách Online và Offline. Dựng phòng chờ theo số ghế, kiểm tra đội hình 1–4 người.
3. Mở rộng dữ liệu trận, ghế, quyền chủ bàn và trạng thái sẵn sàng trên máy khách, máy chủ Node và Worker. Đồng bộ cả khi vào bằng link, vào cùng lúc, rời phòng và kết nối lại. Kiểm tra điều kiện bắt đầu ở máy chủ.
4. Bàn 8 bi có 3–4 người đánh tự do, ai đưa bi 8 vào lỗ hợp lệ cuối cùng thì thắng. Bi 8 vào sớm hoặc kèm lỗi được đặt lại, người kế tiếp đặt bi cái. Bàn 9 bi và carom thi đấu cá nhân theo thứ tự ghế, ghi điểm giữ lượt. Carom đổi bi trắng và vàng mỗi lần chuyển lượt.
5. Chạy thử bằng các máy khách độc lập. Kiểm tra đủ các mức sức chứa, không vào vượt ghế, không bắt đầu khi khách chưa sẵn sàng. Đo tốc độ khung hình với bốn mô hình và kiểm tra lại trận hai người, AI, tập luyện cùng HUD hiện tại.
