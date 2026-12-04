# Nhật ký câu hỏi khi triển khai

Theo quyết định D4 trong [implementation-plan.md](./implementation-plan.md). Gặp chỗ chưa rõ thì agent không tự quyết và không dừng:
1. ghi câu hỏi vào "Câu hỏi chờ";
2. gác phần việc phụ thuộc vào câu hỏi đó;
3. làm tiếp phần rõ ràng.

Hết việc rõ ràng thì hỏi người dùng tất cả câu hỏi một lần, ghi câu trả lời, rồi chuyển câu hỏi xuống "Đã trả lời".

**Thế nào là chỗ chưa rõ:**
- tài liệu lệch với code;
- phải chọn giữa hai cách hợp lý mà lựa chọn ảnh hưởng hành vi, bảo mật, dữ liệu, giao diện hoặc hợp đồng API;
- thiếu thông tin.

Việc nhỏ hiển nhiên (đặt tên, chia file) không ghi ở đây.

## Mẫu

```
### Q<số>: <giai đoạn>, <tiêu đề ngắn>
- Tình huống: ...
- Các hướng: (a) ... (b) ...
- Đề xuất: ... vì ...
- Phần việc bị gác: file, chức năng, giai đoạn sau phụ thuộc (nếu có)
- Trả lời: (điền sau khi hỏi) ...
- Đã làm theo: (điền sau khi làm nốt) ...
```

## Câu hỏi chờ

Chưa có.

## Đã trả lời

Chưa có.
