# GITRO 3D Character & Wardrobe Pipeline (Cloth Sewing Standard)

Quy tắc bắt buộc cho **mọi tác vụ tạo/sửa nhân vật, trang phục Tủ Đồ và phụ kiện 3D** cho game web **GITRO** (Three.js + Mixamo Retargeter).

---

## 1. Cách ly thư mục & Môi trường chạy (Workspace Isolation)

Mọi file làm việc 3D trung gian chỉ được nằm trong `D:\Gitro\assets_pipeline\`:

- `assets_pipeline/base/` — 2 phôi chuẩn CC0 (Quaternius Universal Base Characters) đã cá nhân hóa và tách 5 vùng `Body_*`:
  - `base_male.blend` — Phôi **Nam** (`1.75m`, `64` xương `mixamorig*`, `15,156 tris`, 5 vùng `Body_*`, đã đồng bộ tỷ lệ với `banhkha.glb`).
  - `base_female.blend` — Phôi **Nữ** (`1.68m`, `64` xương `mixamorig*`, `22,946 tris`, 5 vùng `Body_*`).
  - `build_universal_bases.py` — Script dựng/chuẩn hóa lại 2 phôi từ gói gốc CC0 (`GITRO_ONLY_BASE=male|female`).
  - `prep_stylized_textures.py` — Xử lý texture skin/normal cho 2 phôi.
  - `export_gitro_glb.py` — Script **bắt buộc** khi xuất `.glb` để mở bọc `Base_Armature` và chuẩn hóa trục xương theo `banhkha.glb` (xem Mục 4).
  - Bộ script nhập & tối ưu nhân vật Tripo3D / High-Poly GLB (xem Mục 6):
    - `decode_meshopt_glb.mjs` — Giải mã `EXT_meshopt_compression` + khử lượng tử `NORMAL` (`INT8`/`INT16` → `FLOAT32`), gỡ `TANGENT`, gộp về 1 buffer chuẩn `buffers[0]`.
    - `prep_tripo_orig_textures.py` — Tách nguyên bản 3 texture 4K (`Color`, `ORM`, `NormalGL`) và resize bằng `Image.LANCZOS` (không chỉnh màu/sửa pixel).
    - `rig_tripo_to_gitro.py` — Gắn mesh QEM vào `Base_Armature` (`male` `1.750m` / `female` `1.680m`) với auto-landmarks tách tóc sau lưng, tùy chọn nhúng `LOD1` dùng chung 1 material/skeleton + đồng bộ trọng số đường cắt UV (`sync_coincident_seam_weights`).
    - `check_glb_seams.py` — Kiểm định định lượng `WEIGHT_MISMATCH_GT_0.01 == 0` trên **mọi mesh** (`LOD0` và `LOD1`) trong file `.glb`.
    - `convert_glb_textures_webp.py` — Chuyển texture JPEG/PNG nhúng sang `EXT_texture_webp` bằng Pillow (chạy **trước** `gltfpack -cc`).
    - `pack_mixamo_anims_glb.py` — Gộp 8 file `.fbx` animation (`mixamorig5:*` / `mixamorig:*`) thành 1 gói chuẩn `public/assets/mixamo-anims/gitro_anims.glb` (`~193 KB`).
    - `process_tripo_character.py` — Lệnh chạy tự động 1 dòng cho toàn bộ quy trình `LOD0` + `LOD1` + WebP + Meshopt + Three.js verify.
- `assets_pipeline/refs/` — Ảnh tham chiếu thiết kế & gói gốc CC0 `universal_base_pack/` (kèm thư mục `Hairstyles/`).
- `assets_pipeline/outfits/` — Script và file `.blend` trang phục Tủ Đồ:
  - Mẫu chuẩn tham chiếu: `sew_tshirt_male.py` -> `male_cloth_tshirt.blend`.
  - Bộ kiểm thử animation trên engine Three.js thật: `export_tshirt_animtest_glb.py`, `anim_verify_harness.html`, `anim_verify_harness.ts`, `run_anim_verify.py`.
- `assets_pipeline/renders/` — Ảnh nghiệm thu studio Blender & ảnh đối chiếu Three.js (`anim_compare_banhkha_core.png`, `anim_verify_emotes.png`).
- `assets_pipeline/exports/` — File `.glb` kiểm thử trước khi người dùng duyệt đưa vào `public/assets/mixamo-champions/`.
- `assets_pipeline/blender_mcp_addon.py` — Add-on `ahujasid/blender-mcp` (cổng `9876`).

**Quy tắc môi trường & an toàn:**
- Khi chạy Blender headless hoặc Playwright, luôn đặt `TEMP` và `TMP` về `D:\.gitro-verify` (ổ `C:` dung lượng thấp).
- **Không** ghi đè `base_male.blend` / `base_female.blend` trong script làm đồ; luôn sao lưu vào `D:\.gitro-verify\` trước khi dựng lại phôi gốc.
- **Không** sửa `src/`, `public/`, database, auth, mạng realtime hay vật lý bi (`src/physics/`) cho đến khi món đồ vượt qua đủ **3 cổng nghiệm thu** ở Mục 5.

---

## 2. Quy chuẩn kỹ thuật bắt buộc (`banhkha.glb` & Three.js Contract)

1. **Cấm tự nặn nhân vật, bộ xương hoặc animation từ số 0.**
2. **Hệ xương & hướng chuẩn (dùng chung 1 bộ xương 64 bone `mixamorig*`):**
   - `Base_Armature` gồm đúng **`64` xương `mixamorig*`** (`mixamorigHips` làm gốc, khớp 1-1 với `src/assets/MixamoRetargeter.ts`). **Cấm đổi tên bone.**
   - Chiều cao: **`1.75m`** (Nam) / **`1.68m`** (Nữ); bàn chân chạm sàn **`Z = 0.0000`**.
   - Mặt nhân vật hướng **`-Y`** trong Blender (`+Z` sau khi xuất glTF Y-up; `AssetLoader.normalizeCharacterWrapper` xoay `Math.PI` thành `-Z` trong Three.js).
   - Luôn ở **T-Pose chuẩn** (`arm_drop < 2°`), Transform đã apply (`Scale = 1, 1, 1`).
3. **Cấu trúc cơ thể module hóa 5 vùng (`Body_*`) + chi tiết đầu/mặt (`Base_*`):**
   - 5 vùng da tách rời để ẩn phần bị che bằng `mesh.visible = false` (`hides: [...]`) khi mặc đồ: `Body_HeadNeckHands`, `Body_Torso`, `Body_Arms`, `Body_Legs`, `Body_Feet`.
   - Khi xuất GLB kiểm thử hoặc nhân vật hoàn chỉnh, bắt buộc chọn đủ các mesh `Base_*` (`Base_Hair`, `Base_Eyes`, `Base_Eyebrows`, `Base_Bandaid`, v.v.) để không bị mất tóc, mắt, lông mày, miếng dán trong Three.js.
4. **Tỷ lệ xương đồng bộ chuẩn `banhkha.glb`** (để `alignHands` IK, `palmOffset`, `curlFingers` và `applySittingPose` hoạt động giống hệt nhau trên mọi nhân vật mà không phải viết code vá riêng):
   - `LeftArmX` (nửa rộng vai): `~0.150m` (`banhkha`: `0.1516m`, `base_male`: `0.1500m`).
   - `LeftArmY` (cao vai): `~1.433m – 1.438m`.
   - `UpperArm + ForeArm`: `~0.544m – 0.562m`.
   - `Middle1` (chiều dài lòng bàn tay): `~0.094m – 0.096m`.
   - `HipsY`: `~0.98m – 1.04m`; `Thigh`: `~0.441m – 0.444m`.
5. **Ngân sách hiệu năng WebGL / Mobile (sảnh 3D 10–16 người chơi):**
   - Nhân vật module Tủ Đồ (nhiều mesh `Body_*` + `Outfit_*`): **`8,000 – 18,000 tris`**.
   - Nhân vật nguyên khối chất lượng cao từ Tripo3D (`gltfpack` QEM + `EXT_texture_webp` + `EXT_meshopt_compression` + nhúng `LOD1`): `LOD0` **`~30,000 – 35,000 tris`**, `LOD1` **`~9,000 tris`** (tự tráo ở khoảng cách `>= 6.5m` trong Sảnh 3D), 1 material / 1 draw call, dung lượng mục tiêu **`~0.65 – 0.90 MB`** (không dùng GLB thô >2 MB).
   - 1 món trang phục `.glb` xuất cuối cho web: mục tiêu **`4,000 – 7,000 tris`** (lược bỏ mặt trong khuất của `SOLIDIFY` trước khi xuất bản production, chỉ giữ viền gấp ở cổ, gấu và ống tay).
   - Giới hạn cứng: **`<= 4` bone influence / đỉnh** (`vertex_group_limit_total(limit=4)` + normalize).
   - Không xuất kèm animation rác (`export_animations=False`).

---

## 3. Quy chuẩn dựng đồ Tủ Đồ chính thức: Blender Cloth Sewing (Phương án B)

### 3.1. Áp dụng bắt buộc cho đồ vải mềm (áo thun, sơ mi, hoodie, áo khoác, quần tây, quần short)
Script mẫu tham chiếu: [sew_tshirt_male.py](file:///D:/Gitro/assets_pipeline/outfits/sew_tshirt_male.py).

1. **Đo mốc tự động từ phôi gốc (Auto Landmarks):**
   - Đọc trực tiếp tọa độ xương `mixamorigHips`, `mixamorigNeck`, `mixamorigLeftArm`, `mixamorigLeftForeArm` và mặt cắt thân từ `_Tmp_BodyOnly`.
   - Luôn giới hạn `x_cap` khi đo `neck_half_x` (`<= 0.10`), `chest_half_x` / `hem_half_x` / `waist_half_x` (`<= 0.22`) để không bắt nhầm bàn tay/ngón tay T-Pose.
   - Không hardcode cứng tọa độ dáng người.
2. **Dựng rập may 2D thuần quad (Front / Back Pattern):**
   - Mảnh trước (`Front`) và mảnh sau (`Back`) lưới quad đều (~`1.4 – 1.5 cm`), số đỉnh biên khớp 1-1.
   - Tách riêng 2 đảo UV phẳng cho mặt trước (`u in [0.02, 0.48]`) và mặt sau (`u in [0.52, 0.98]`) để dễ in logo GITRO và phối màu.
   - Tạo cạnh may rời 0-face (`sewing spring edges`) dọc sườn thân, dưới nách, cầu vai và mặt trên ống tay; để hở cổ áo, gấu áo và cửa tay.
3. **Mô phỏng Cloth Sewing:**
   - Va chạm với `_Tmp_Collider` đã hàn đỉnh (`remove_doubles(0.001)`), `thickness_outer=0.006`, `thickness_inner=0.020`, `cloth_friction=14.0`, `damping=0.25`.
   - Modifier `CLOTH`: `quality=10`, `mass=0.30`, `air_damping=2.0`, `tension_stiffness=18.0`, `compression_stiffness=18.0`, `shear_stiffness=12.0`, `bending_stiffness=0.85`, `use_sewing_springs=True`, `sewing_force_max=16.0`, `shrink_min=-0.02`, `use_collision=True`, `collision_quality=5`, `distance_min=0.005`, `use_self_collision=True`, `self_distance_min=0.005`.
   - Chạy mô phỏng `frame 1..55` và apply modifier `CLOTH` ở frame `55`.
4. **Kiểm tra đường may, hàn mép & hướng pháp tuyến:**
   - Đo và in `SEAM_GAP`: yêu cầu `max <= 0.035m` (đạt chuẩn: avg `~0.0015m`).
   - Lưu danh sách cặp `BMVert` trước, xóa toàn bộ cạnh rời bằng `bmesh.ops.delete(..., context="EDGES")` (không dùng `"EDGES_ONLY"` — Blender 4.2 không hỗ trợ), kéo từng cặp mép về trung điểm rồi hàn riêng các đỉnh đường may (`dist=0.002`).
   - Luôn chạy hàm kiểm định hướng pháp tuyến ra ngoài trên vỏ áo hở (`ensure_outward_shirt_normals`) trước và sau `SMOOTH(factor=0.45, iterations=4)`.
   - Kiểm tra `POKE_CHECK_PRE_SOLIDIFY == 0` trên `Body_Torso` và `Body_Arms`.
5. **Tạo độ dày an toàn (`SOLIDIFY`):**
   - Dùng `thickness=0.0028`, `offset=1.0`, **`use_even_offset=False`**, `use_quality_normals=True`, `use_rim=True`.
   - **Cấm** bật `use_even_offset=True` (gây nổ đỉnh gai nhọn).
   - Trước khi xuất `.glb` production cho web, lược bỏ các mặt trong bị che khuất để giảm ~50% số tam giác.
6. **Chuyển trọng số xương (Weight Transfer):**
   - `DATA_TRANSFER` lấy `VGROUP_WEIGHTS` từ `_Tmp_BodyOnly` (`POLYINTERP_NEAREST`, `REPLACE`).
   - **Bắt buộc** gọi `bpy.ops.object.datalayout_transfer(modifier=dt.name)` **trước** `bpy.ops.object.modifier_apply(modifier=dt.name)`.
   - Làm mịn nhẹ (`vertex_group_smooth`, `factor=0.5`, `repeat=3`), kẹp tối đa 4 bone/đỉnh (`limit=4`), normalize, parent vào `Base_Armature` nguyên bản.

### 3.2. Phụ kiện cứng & tóc (`Acc_Hair`, `Acc_Hat`, `Acc_Glasses`, `Acc_Shoes`)
- Dùng mesh low-poly sạch hoặc tài nguyên CC0, gán parent kiểu `BONE` vào xương tương ứng (ví dụ `mixamorigHead`) hoặc gắn vào `Base_Armature` chuẩn.

### 3.3. Các cách làm bị cấm cho Tủ Đồ GITRO
- **Cấm** nhân bản trực tiếp lưới da trần `Base_Body` để làm áo/quần dáng suông (sẽ bị hằn rãnh cơ, bóp eo kiểu váy/áo bó).
- **Cấm** ép đồ mồi tải ngoài dạng treo móc (hanger pose) hoặc A-Pose sâu (như `clothes.glb`, `regular_clothes_for_vespian.glb`) lên `base_male` / `base_female`. Chỉ được cân nhắc mesh ngoài khi đúng chuẩn **T-Pose tay ngang 0°**, đúng tỷ lệ stylized nam/nữ và đã gỡ bỏ toàn bộ texture gốc của bên thứ ba.

---

## 4. Quy tắc BẮT BUỘC khi xuất `.glb` (Chuẩn hóa theo `banhkha.glb`)

Trong Blender, `Base_Armature` giữ transform/quaternion riêng của từng xương. Nếu xuất thẳng `.glb`, `src/assets/MixamoRetargeter.ts` sẽ lệch hướng cổ tay, bả vai hoặc gãy tay ở 6 tư thế cốt lõi.

1. **Xuất từ Blender (`bpy.ops.export_scene.gltf`)**:
   - Chọn đủ `Base_Armature`, cả 5 `Body_*`, toàn bộ `Base_*` (`Base_Hair`, `Base_Eyes`, `Base_Eyebrows`, `Base_Bandaid`, ...) và các `Outfit_*`.
   - Cờ bắt buộc: `export_format="GLB"`, `use_selection=True`, `export_apply=True`, `export_yup=True`, `export_animations=False`, `export_skins=True`, `export_texcoords=True`, `export_normals=True`, `export_materials="EXPORT"`.
2. **Chạy script chuẩn hóa bắt buộc sau khi xuất:**
   ```powershell
   python assets_pipeline/base/export_gitro_glb.py <input.glb> [output.glb]
   ```
   Script thực hiện 2 bước tự động:
   - Gỡ node bọc `Base_Armature` để `mixamorigHips` và các mesh nằm trực tiếp dưới `scenes[0].nodes`.
   - Chuẩn hóa hệ trục toàn bộ 64 xương trùng khớp `banhkha.glb`:
     - Mọi xương thân, vai, tay, chân, ngón tay: **`[0.0, 0.0, 0.0, 1.0]`**.
     - `mixamorigLeftHand`: **`[0.5, 0.5, -0.5, 0.5]`** (`+Y` dọc ngón tay, `+Z` lòng bàn tay).
     - `mixamorigRightHand`: **`[0.5, -0.5, 0.5, 0.5]`**.
     - Tính lại `inverseBindMatrices` bảo toàn mesh (`IBM_new = inv(W_new) @ (W_old @ IBM_old)`) và bắt buộc đạt **`max_err < 1e-4`** (mức đạt chuẩn hiện tại: `0.00e+00`).

---

## 5. Quy trình 3 cổng nghiệm thu trước khi đưa vào `public/`

1. **Cổng 1 — Render studio & kiểm tra trực tiếp trên Blender:**
   - Xuất 4 ảnh (`front`, `side`, `back`, `posed` hạ tay 55°) và bật hiển thị 100% cả 5 vùng `Body_*` để chứng minh không xuyên da.
   - Điều kiện đạt: `SEAM_GAP max <= 0.035m`, `POKE_CHECK_PRE_SOLIDIFY == 0`, `SKIN_DEFORM > 0.05m`, không gai nhọn, không rách nách.
   - Mở file `.blend` trên Blender MCP (chuyển chế độ `MATERIAL` qua vòng lặp `bpy.data.screens`, không dùng `bpy.context.screen`) để người dùng duyệt.
2. **Cổng 2 — Kiểm định file `.glb` chuẩn hóa:**
   - `export_gitro_glb.py` báo `max_err < 1e-4`, `KEY_ROTS` đúng chuẩn `banhkha.glb`, `0` cảnh báo >4 xương/đỉnh.
   - Danh sách `ROOTS` có đủ `mixamorigHips`, 5 vùng `Body_*`, toàn bộ `Base_*` và `Outfit_*`.
3. **Cổng 3 — Kiểm thử animation trực tiếp trong engine Three.js thật:**
   - Chạy `python assets_pipeline/outfits/run_anim_verify.py` đối chiếu trực tiếp **`banhkha.glb` (trái)** vs **mẫu mới (phải)** trên đủ:
     - 6 tư thế cốt lõi có `worldCue` IK và `matchCarry: true`: `Idle`, `Walk`, `Aim Ready 5°`, `Aim Pullback 92%`, `Aim Elevated 35°`, `Sit` (`0.44m`).
     - 6 biểu cảm Mixamo FBX: `Wave`, `Clap`, `Laugh`, `Shrug`, `Flex`, `Jump`.
   - Điều kiện đạt: khớp `23/23` xương `HumanoidBones`, `CONSOLE_ERRORS=0`, `PAGE_ERRORS=0`, ảnh `anim_compare_banhkha_core.png` và `anim_verify_emotes.png` không xuyên da, không gãy khớp, cầm cơ đúng trục tương đương `banhkha.glb`.
   - Chỉ khi người dùng duyệt cả 3 cổng mới xuất bản tối ưu vào `public/assets/mixamo-champions/`.

---

## 6. Quy chuẩn nhập & tối ưu nhân vật Tripo3D / High-Poly GLB (`gltfpack` QEM + Seamless Rig)

Áp dụng khi người dùng đưa file nhân vật nguyên khối chất lượng cao (ví dụ Tripo3D `~5M tris`, `~35–40 MB`, nén `EXT_meshopt_compression`) cần giữ nguyên mặt, tóc, phụ kiện và texture gốc.

### 6.1. Chạy tự động 1 lệnh duy nhất
Luôn đặt `TEMP`/`TMP` về `D:\.gitro-verify` để không đầy ổ `C:`:
```powershell
$env:TEMP="D:\.gitro-verify"; $env:TMP="D:\.gitro-verify"
python D:\Gitro\assets_pipeline\base\process_tripo_character.py `
  --input D:\UserData\Downloads\<ten-file>.glb `
  --gender male|female `
  --name char_<slug> `
  --target-tris 32500 `
  --lod1-tris 7500
```
*(Tùy chọn cho nhân vật nữ tay mảnh / có tóc sau lưng: thêm `--target-tris 42000 --arm-plump 0.011 --arm-length-scale 0.89 --shoulder-out 0.014` để làm đầy, thu ngắn tay và tách tâm vai khỏi tóc. Dùng `--no-compress` nếu cần xuất bản không nén để debug.)*
Mọi file trung gian nằm tại `D:\.gitro-verify\tripo_work\<slug>\`. Kết quả xuất ra:
- File `.blend`: `D:\Gitro\assets_pipeline\outfits\<slug>.blend`
- File `.glb` chuẩn hóa: `D:\Gitro\assets_pipeline\exports\<slug>.glb`
- Ảnh studio (6 góc, gồm cận cảnh vai hạ `66°`): `D:\Gitro\assets_pipeline\renders\<slug>_*.png`
- Ảnh đối chiếu Three.js (12 tư thế): `D:\Gitro\assets_pipeline\renders\anim_verify_<slug>_{core,emotes}.png`

### 6.2. Quy trình 7 bước bắt buộc bên trong pipeline
1. **Giải mã Meshopt (`decode_meshopt_glb.mjs`):** Giải nén `EXT_meshopt_compression`, khử lượng tử `NORMAL` về `FLOAT32`, bỏ `TANGENT`, dồn toàn bộ `bufferViews` về `buffers[0]` (tránh lỗi `KeyError: 1` của Blender khi file Tripo dùng `buffer: 1`).
2. **Giảm lưới bằng QEM (`gltfpack -si <ratio> -noq -v`):** Giảm từ `~5M tris` xuống `~32,500 tris` nhưng giữ nguyên smooth vertex normals và đúng ranh giới UV island (thêm `-noq` để Blender nhập trực tiếp dạng float32 không bị gãy normal).
3. **Tách texture gốc (`prep_tripo_orig_textures.py`):** Resize nguyên bản 3 map với `Image.LANCZOS`: `Color_2048.jpg` (q92), `ORM_1024.jpg` (q90), `NormalGL_1024.png` (Strength `1.0`).
4. **Gắn xương & vá seam (`rig_tripo_to_gitro.py`):**
   - Xoay hướng `-Y` (đặt `rotation_mode = "XYZ"` trước khi xoay), scale đúng `1.750m` (nam) hoặc `1.680m` (nữ).
   - Tự đo mốc sải tay/đầu/đũng/bàn tay **tách tóc sau lưng** (đo khuỷu/cổ tay trước rồi lọc `sh` theo `|y - el.y| < 0.045`, canh trục thân bằng vùng eo `0.52..0.64 * target_h`, khóa tóc sau lưng chỉ nhận trọng số `Head`/`Spine2`).
   - Có hỗ trợ cờ tùy chọn `--arm-plump`, `--arm-length-scale`, `--shoulder-out` cho nhân vật có tay mảnh/dài (biến dạng trơn trên đúng tọa độ đỉnh trùng UV seam nên không rách seam).
   - Chuyển trọng số từ `Body_*` của phôi gốc, làm mượt thân/vai (`factor=0.5, repeat=6`), đẩy mốc cắt thân ra ngoài cơ delta (`|x| > sh_x + 0.117`).
   - Cô lập 2 chân chỉ dưới mốc đũng thật (`MEASURED_CROTCH_Z - 0.020`) và pha mượt `mixamorigHips` qua vùng đũng quần rộng (không rách khi `Sit`, không xoắn khi `Walk`).
   - Gán trọng số ngón tay giải tích (`Middle1..3` cho 4 ngón, `Thumb1..3` cho ngón cái) để `curlFingers` không bị gai nhọn.
   - Gọi `sync_coincident_seam_weights(obj, eps=2e-4)` **sau** `vertex_group_limit_total(limit=4)` và `vertex_group_normalize_all` để ép các đỉnh trùng tọa độ tại đường cắt UV có cùng trọng số top 4.
5. **Chuẩn hóa hệ trục (`export_gitro_glb.py`):** Gỡ node bọc `Base_Armature`, chuẩn hóa 64 xương và `inverseBindMatrices` trùng `banhkha.glb` (`max_err = 0.00e+00`).
6. **Kiểm định seam định lượng (`check_glb_seams.py`):** Bắt buộc đạt **`WEIGHT_MISMATCH_GT_0.01=0`** và **`MAX_WDIFF=0.000000`** trên cả `LOD0` lẫn `LOD1` trước khi nén.
7. **Nén đóng gói WebGL (`convert_glb_textures_webp.py` + `gltfpack`):**
   - Chuyển texture sang `EXT_texture_webp` **trước** khi chạy `gltfpack` (tránh lệch `byteOffset` của `EXT_meshopt_compression`).
   - Nén buffer bằng `gltfpack -cc -kn -km -ce ext -v` (giảm `~72–74%` dung lượng, còn `~665–733 KB` kể cả `LOD1`).
   - Khôi phục tên node/mesh (`restore_lod_mesh_names`) theo đúng số tam giác vì `gltfpack` xóa tên về `None`; phía `AssetLoader.ts` nhận diện `LOD1` bằng regex `/_LOD1(_\d+)?$/i`.
8. **Kiểm thử Three.js thật (`run_anim_verify.py`):** Chạy trực tiếp trên **file `.glb` đã nén cuối** và gói animation `gitro_anims.glb`, đối chiếu trên đủ 6 tư thế cốt lõi và 6 emote (`23/23` xương, `LOD1` ẩn mặc định, `PAGE_ERRORS=0`).

### 6.3. Các lỗi đã gặp & quy tắc cấm tuyệt đối
- **Cấm** dùng lưới voxel (`predecimate_glb.py`), Blender `DECIMATE`, `remove_doubles`, hoặc `customdata_custom_splitnormals_clear` trên model Tripo — sẽ phá hủy normal mượt, làm bệt mặt/kính và tạo vết rách UV.
- **Cấm** kiểm tra `"orm" in name.lower()` trước `"normal"` (vì chuỗi `"orm"` nằm trong `"normal"` sẽ gán nhầm ORM vào khe Normal Map).
- **Cấm** gán `rotation_euler` trên mesh nhập từ glTF mà quên đặt `obj.rotation_mode = "XYZ"` (`io_scene_gltf2` mặc định để `QUATERNION`).
- **Cấm** chạy `npm run build` song song với Playwright / SwiftShader trên máy ít RAM; luôn chạy tuần tự.
- **Lưu ý** điều kiện đầu vào: model nguồn phải ở tư thế **T-Pose** (`HANDS_YNORM >= 0.70`), 2 chân tách rời rõ, và chỉ đưa vào `public/assets/mixamo-champions/` sau khi người dùng duyệt cả 3 cổng ảnh nghiệm thu.
