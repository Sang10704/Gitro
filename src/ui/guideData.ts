export type GuidePlatform = 'pc' | 'mobile';

export interface GuidePlatformInstruction {
  hint: string;
  keys: readonly string[];
}

export interface GuideTopic {
  id: string;
  num: string;
  title: string;
  video: string;
  pc: GuidePlatformInstruction;
  mobile: GuidePlatformInstruction;
}

export const GUIDE_TOPICS: readonly GuideTopic[] = [
  {
    id: 'aim-camera',
    num: '01',
    title: 'Ngắm & Camera',
    video: './assets/guide/aim-camera.mp4',
    pc: {
      hint: 'Kéo chuột để xoay góc ngắm, cuộn con lăn để zoom. Giữ Q để nhìn toàn bàn, nhấn F để đi bộ quanh bàn.',
      keys: ['Chuột', 'Cuộn', 'Q', 'F'],
    },
    mobile: {
      hint: 'Vuốt màn hình để xoay góc ngắm, chụm hai ngón để zoom. Chạm nút đi bộ để quan sát quanh bàn.',
      keys: ['Vuốt xoay', 'Chụm zoom', 'Đi bộ'],
    },
  },
  {
    id: 'power-shot',
    num: '02',
    title: 'Tụ lực & Đánh bi',
    video: './assets/guide/power-shot.mp4',
    pc: {
      hint: 'Nhấn giữ Space hoặc giữ thanh lực để nạp, thả tay để ra cơ. Góc ngắm tự khóa khi đang nạp lực.',
      keys: ['Giữ Space', 'Thả đánh'],
    },
    mobile: {
      hint: 'Nhấn giữ thanh nạp lực ở góc phải để tăng lực, thả tay để đánh trực tiếp. Góc ngắm tự khóa khi nạp lực.',
      keys: ['Giữ thanh lực', 'Thả đánh'],
    },
  },
  {
    id: 'chalk',
    num: '03',
    title: 'Bôi lơ (Chalk)',
    video: './assets/guide/chalk.mp4',
    pc: {
      hint: 'Nhấn phím K hoặc bấm nút Bôi lơ khi cần. Mỗi lần bôi đánh an toàn 3 lượt, quên bôi sẽ tăng tỉ lệ tẹt cơ.',
      keys: ['Phím K', '3 lượt an toàn'],
    },
    mobile: {
      hint: 'Chạm nút viên lơ khi đứng gần cục lơ trên thành băng. Bôi 1 lần an toàn 3 lượt, bắt buộc bật trong Đấu Rank.',
      keys: ['Nút lơ', '3 lượt an toàn'],
    },
  },
  {
    id: 'spin-elevate',
    num: '04',
    title: 'Áp-phê & Nâng cơ',
    video: './assets/guide/spin-elevate.mp4',
    pc: {
      hint: 'Kéo chấm đỏ trên mặt bi cái để chỉnh xoáy. Nhấn W/S hoặc kéo dọc để nâng đuôi cơ sút tê, nhảy bi.',
      keys: ['Mặt bi cái', 'W / S'],
    },
    mobile: {
      hint: 'Chạm chỉnh điểm đặt đầu cơ trên bi cái. Vuốt dọc xuống ngay trên màn hình ngắm để nâng đuôi cơ nhảy bi.',
      keys: ['Điểm chạm', 'Vuốt dọc'],
    },
  },
  {
    id: 'ball-hall',
    num: '05',
    title: 'Đặt bi & Sảnh lớn',
    video: './assets/guide/ball-hall.mp4',
    pc: {
      hint: 'Khi có bi trong tay, kéo bi trắng đặt vị trí, nhấn B xem góc trên và C để chốt. Trong sảnh nhấn E để tương tác.',
      keys: ['Kéo bi', 'B', 'C', 'E'],
    },
    mobile: {
      hint: 'Kéo trực tiếp bi trắng để đặt, chạm ngoài để xoay góc. Trong sảnh chạm thẳng vào bảng điểm, ghế hoặc tủ cơ.',
      keys: ['Kéo bi', 'Chạm trực tiếp'],
    },
  },
  {
    id: 'rules-combo',
    num: '06',
    title: 'Luật chơi & Combo',
    video: './assets/guide/rules-combo.mp4',
    pc: {
      hint: 'Hỗ trợ 8 bi, 9 bi, Carom 3 băng và Phăng/Líp. Ghi điểm liên tiếp sẽ cộng dồn chuỗi Combo x1, x2, x3 trên bảng điểm.',
      keys: ['8 bi', '9 bi', '3 băng', 'Líp'],
    },
    mobile: {
      hint: 'Hỗ trợ 8 bi, 9 bi, Carom 3 băng và Phăng/Líp. Danh sách bi đã ăn và chuỗi Combo hiển thị trực tiếp trên bảng điểm.',
      keys: ['8 bi', '9 bi', '3 băng', 'Líp'],
    },
  },
];
