# TÀI LIỆU THIẾT KẾ HỆ THỐNG (SDS)
## Hệ thống Quản lý Nghiên cứu sinh — UET PhDHub
**Phiên bản tài liệu:** 2.2 (Đồng bộ với `SRS_Tai_lieu_Yeu_cau_UET_PhDHub.md` v2.2 — Mở rộng `"DL gốc đang dùng"`, tách hệ số Quota/Giờ chuẩn, Multi-sheet Importer, Hồ sơ người dùng `/profile`, Cổng NCS `/me` & Claim Profile)  
**Hạ tầng vận hành thực tế:** GitHub Pages (`https://uet-phdhub.github.io`) · Render.com Singapore (`https://uet-phdhub-api.onrender.com`) · Cloudflare D1 (`uet-phdhub-db`, APAC) · Cloudflare R2 (`uet-phdhub-documents`, APAC)  

---

## 1. Kiến trúc Tổng thể Hệ thống

### 1.1. Sơ đồ Kiến trúc Triển khai (Deployment Architecture)

```mermaid
flowchart TB
    subgraph Client["Trình duyệt người dùng (Admin CTSV / CBHD / NCS)"]
        SPA["React 19 + TypeScript + Vite SPA\n(https://uet-phdhub.github.io)"]
    end

    subgraph AuthExt["Dịch vụ bên ngoài"]
        GOOGLE["Google Identity Services (OAuth 2.0)"]
        DOI["Crossref / OpenAlex API (Tra cứu DOI)"]
        MAIL["Brevo / Resend Email API"]
    end

    subgraph GH["GitHub Actions"]
        CI["deploy.yml (Lint, Test, Build -> GitHub Pages)"]
        CRON["daily-reminders.yml (07:05 VN -> Wake & Scan)"]
        BKP["weekly-backup.yml (Snapshot D1 -> R2)"]
    end

    subgraph Render["Render.com — Region Singapore (Node.js 22)"]
        API["Express REST API (dist/server.cjs)"]
        MW["Middleware Chain:\nCORS -> Maintenance -> JWT+token_version -> Permission Guard"]
        ENG["Domain Engines:\nQuy chế 3638 · Quota/Giờ · COI · Thù lao/Thuế TNCN · Excel/Docx"]
        JOBS["Async Job Runner (Import lớn / Backup / Export gói)"]
        API --> MW --> ENG
        MW --> JOBS
    end

    subgraph CF["Cloudflare — Region APAC"]
        D1[("Cloudflare D1 SQLite\nuet-phdhub-db")]
        R2[("Cloudflare R2 Private\nuet-phdhub-documents")]
        R2B[("Cloudflare R2 Backup\nuet-phdhub-backups")]
    end

    SPA -->|HTTPS REST + Bearer JWT| API
    SPA -->|Sign-In| GOOGLE
    API -->|Verify idToken| GOOGLE
    API -->|DOI Metadata| DOI
    API -->|REST SQL + Batch| D1
    API -->|S3 API Put/Get/Delete| R2
    JOBS -->|Snapshot SQL/JSON| R2B
    API -->|Daily-capped Batch| MAIL
    CRON -->|POST /api/cron/process-email-queue| API
    BKP -->|POST /api/cron/backup-db| API
```

### 1.2. Lý do chọn Kiến trúc Lai (GitHub Pages + Render + Cloudflare D1/R2)
- **Render.com (Node.js/Express)** xử lý an toàn các tác vụ nặng CPU/RAM (SheetJS đọc/ghi Excel 58+ cột, sinh `.docx`/`.pdf`, nén snapshot backup, đẩy file 15MB lên R2, xả batch email) mà không bị giới hạn 10ms CPU của Cloudflare Workers Free.
- **Cloudflare D1 (APAC) + Cloudflare R2 (APAC)** đặt cùng vùng châu Á với **Render Singapore**, đảm bảo độ trễ thấp, không mất dữ liệu khi container Render khởi động lại (stateless server).
- **Frontend tĩnh trên GitHub Pages** tải cực nhanh qua CDN toàn cầu, tự động CI/CD qua `deploy.yml` kèm cổng kiểm thử `tsc --noEmit` + `npm test`.

---

## 2. Thiết kế Phân quyền, Xác thực & Bảo mật

### 2.1. Kiến trúc Phân quyền theo `permission_code`
Dù giai đoạn hiện tại hợp nhất **Chuyên viên Phòng CTSV = Quản trị viên (`admin`)**, tầng Backend vẫn kiểm tra quyền dựa trên danh sách `permissions` ánh xạ từ bảng `roles` để mở rộng không phá vỡ code cũ:

| Permission Code | Mô tả quyền | `admin` | `supervisor` | `phd_student` | Dự phòng tương lai |
| --- | --- | :---: | :---: | :---: | --- |
| `phd:read_all` / `phd:write_all` | Đọc & ghi toàn bộ hồ sơ NCS toàn Trường | ✅ | — | — | `staff` |
| `phd:read_own` | Đọc hồ sơ NCS của bản thân hoặc NCS đang hướng dẫn | ✅ | ✅ | ✅ | `faculty_coordinator` |
| `ir:manage` | Xem, sửa, xuất Excel & tệp **Phản biện độc lập (Mật)** | ✅ | ❌ | ❌ | `ir_officer` |
| `scientist:manage` | Quản trị 4 danh sách Cán bộ & xác minh điểm 3638 | ✅ | — | — | `staff` |
| `scientist:read_financial` | Xem & xuất thông tin CCCD, MST TNCN, Số tài khoản | ✅ | Chỉ bản thân | ❌ | `accountant` |
| `request:create` | Tạo yêu cầu điện tử (gia hạn, đổi đề tài, tăng Quota) | ✅ | ✅ | ✅ | — |
| `request:supervisor_review` | Xác nhận chuyên môn đối với yêu cầu & báo cáo tiến độ NCS | ✅ | ✅ | ❌ | — |
| `request:approve` | Phê duyệt cuối cùng yêu cầu điện tử & áp dụng vào hồ sơ | ✅ | ❌ | ❌ | `leader` |
| `payment:manage` | Cấu hình đơn giá, tính thù lao & thuế TNCN, xuất bảng kê | ✅ | ❌ | ❌ | `accountant` |
| `system:manage` | Cấu hình Quy chế, Danh mục, Tài khoản, Mẫu Email, Backup, Bảo trì | ✅ | ❌ | ❌ | `super_admin` |

### 2.2. Thiết kế Bảo mật Tầng Ứng dụng
1. **Xác thực & Thu hồi phiên tức thì (`token_version`)**:
   - Payload JWT gồm `{ uid, email, role, scientist_id, phd_student_id, tv }`.
   - Middleware `authenticateToken` kiểm tra chữ ký JWT và đối chiếu `tv` với `users.token_version` (có cache LRU 30 giây trong RAM, xóa cache ngay khi Admin sửa/khóa tài khoản).
   - Khi Admin bấm *Khóa tài khoản* hoặc *Đăng xuất mọi thiết bị*, hệ thống tăng `token_version = token_version + 1` → mọi token cũ lập tức nhận `401 Unauthorized`.
2. **Bảo vệ Dữ liệu Mật (Defense-in-Depth)**:
   - **Tầng API**: Bộ lọc `stripConfidentialFields(row)` luôn chạy ở mọi endpoint trả về NCS/Cán bộ nếu người gọi không có `ir:manage` hoặc `scientist:read_financial`.
   - **Tầng UI + Audit**: Các trường `cccd`, `tax_code`, `bank_account` mặc định trả thêm bản che ký tự; khi bấm *Xem đầy đủ / Sao chép* hoặc *Xuất Excel PBĐL / Thanh toán*, gọi endpoint ghi nhận vào `secret_access_logs`.
   - **Tầng Lưu trữ (R2)**: Không bật Public Access trên `uet-phdhub-documents`. Mọi tệp tải xuống đi qua `GET /api/documents/:id/download` (kiểm tra JWT + quyền truy cập `phd_student_id` + cờ `is_confidential`).
3. **Chống Ghi đè Đồng thời (Optimistic Locking)**:
   - Mọi thao tác `PUT` trên `phd_students`, `scientists`, `regulation_versions`, `payment_batches` gửi kèm `expectedRevision`. Nếu `revision` trong DB đã thay đổi, API trả về `409 Conflict` kèm thông báo tải lại bản mới nhất.

---

## 3. Thiết kế Cơ sở dữ liệu (Cloudflare D1 / SQLite)

### 3.1. Tổng quan Bảng dữ liệu
- **15 bảng lõi hiện có (v1)**: `faculties`, `majors`, `scientists`, `phd_students`, `users`, `phd_supervisions`, `phd_committee_members`, `scientist_publications`, `phd_publications`, `phd_progress_reports`, `documents`, `notifications`, `settings`, `import_previews`, `audit_logs`.
- **10 bảng mở rộng cho v2**: `roles`, `regulation_versions`, `cohorts`, `reporting_cycles`, `change_requests`, `fee_rates`, `payment_batches`, `payment_items`, `email_templates`, `secret_access_logs` (cùng `background_jobs` & `auth_events` cho vận hành).

### 3.2. Sơ đồ Thực thể Quan hệ (ER Diagram — Bảng lõi & Bảng mở rộng v2)

```mermaid
erDiagram
    regulation_versions ||--o{ cohorts : "governs"
    cohorts ||--o{ phd_students : "enrolls"
    faculties ||--o{ majors : "contains"
    faculties ||--o{ phd_students : "classifies"
    majors ||--o{ phd_students : "specializes"

    phd_students ||--o{ phd_supervisions : "guided_by"
    scientists ||--o{ phd_supervisions : "supervises"
    phd_students ||--o{ phd_committee_members : "evaluated_by"
    scientists ||--o{ phd_committee_members : "serves_on"

    reporting_cycles ||--o{ phd_progress_reports : "groups"
    phd_students ||--o{ phd_progress_reports : "submits"

    phd_students ||--o{ change_requests : "initiates"
    scientists ||--o{ change_requests : "requests_quota"
    users ||--o{ change_requests : "approves"

    fee_rates ||--o{ payment_items : "prices"
    payment_batches ||--o{ payment_items : "contains"
    scientists ||--o{ payment_items : "paid_to"

    users ||--o{ secret_access_logs : "audited_access"
    users ||--o{ auth_events : "login_history"

    regulation_versions {
        int id PK
        string code UK
        string name
        string effective_from
        string config_json
        int is_default
        int revision
    }
    cohorts {
        int id PK
        string code UK
        int regulation_version_id FK
        string start_date
        int standard_months_master
        int max_months_master
        int standard_months_bachelor
        int max_months_bachelor
        int active
    }
    reporting_cycles {
        int id PK
        string term_code UK
        string title
        string open_date
        string due_date
        string status
        int created_by_user_id FK
    }
    change_requests {
        int id PK
        string request_type
        int phd_student_id FK
        int scientist_id FK
        int created_by_user_id FK
        string payload_json
        string reason
        string evidence_url
        string status
        string supervisor_comment
        int supervisor_approved_by
        string admin_comment
        string decision_no
        string decision_date
        int approved_by_user_id
        string created_at
        string updated_at
    }
    fee_rates {
        int id PK
        string fiscal_year
        string activity_type
        string role_code
        real unit_amount
        real pit_tax_rate
        real pit_threshold
        int active
    }
    payment_batches {
        int id PK
        string batch_code UK
        string title
        string period_from
        string period_to
        int hide_ir_phd_identity
        string status
        string voucher_no
        real total_gross
        real total_tax
        real total_net
        int created_by_user_id FK
        int revision
    }
    payment_items {
        int id PK
        int batch_id FK
        int scientist_id FK
        string source_type
        int source_id
        string description
        real quantity
        real unit_amount
        real gross_amount
        real tax_amount
        real net_amount
        int tax_exempt_declared
    }
    secret_access_logs {
        int id PK
        int actor_user_id FK
        string actor_email
        string resource_type
        string resource_id
        string action
        string ip_address
        string created_at
    }
    auth_events {
        int id PK
        string email
        string event_type
        string reason
        string ip_address
        string user_agent
        string created_at
    }
```

### 3.3. Thay đổi Cột bổ sung trên Bảng Hiện có (Migration An toàn v2.0 → v2.1)
- Bảng `users`: thêm `token_version INTEGER NOT NULL DEFAULT 1`, `expires_at TEXT`, `last_login_at TEXT`.
- Bảng `phd_students`:
  - v2.0: `cohort_id INTEGER REFERENCES cohorts(id)`, `regulation_version_id INTEGER REFERENCES regulation_versions(id)`.
  - **v2.1 (Đồng bộ `"DL gốc đang dùng"`)**: `cccd_passport TEXT DEFAULT ''`, `birth_place TEXT DEFAULT ''`, `study_status_detail TEXT DEFAULT ''`, `accumulated_courses_summary TEXT DEFAULT ''`, `doctoral_seminars_summary TEXT DEFAULT ''`, `publications_raw_note TEXT DEFAULT ''`, `ir_exempt INTEGER NOT NULL DEFAULT 0`, `ir_exempt_decision_no TEXT DEFAULT ''`, `library_deposit_date TEXT DEFAULT ''`, `diploma_process_notes TEXT DEFAULT ''`, `diploma_appendix_status TEXT DEFAULT ''`.
- Bảng `phd_progress_reports`: thêm `cycle_id INTEGER REFERENCES reporting_cycles(id)`.
- Bảng `scientists`:
  - v2.0: `revision INTEGER NOT NULL DEFAULT 1`.
  - **v2.1 (Đồng bộ `DS PBDL` & `danh sách hội đồng`)**: `google_scholar_url TEXT DEFAULT ''`, `cccd_issue_date TEXT DEFAULT ''`, `tax_code_issue_date TEXT DEFAULT ''`.
- **Chuẩn hóa danh mục gốc (`majors`, `cohorts`)**: cập nhật mã ngành `Vật liệu và linh kiện nano` thành `9440126.01QTD`; bổ sung ngành `9520309` — `Kỹ thuật vật liệu` (Khoa VLKT & CNNN `FEPN`); đồng bộ các khóa `QH-2014` → `QH-2026 (K33)`.
- Ràng buộc chống thanh toán trùng trên `payment_items`: `UNIQUE(source_type, source_id)` cho các dòng thuộc đợt có trạng thái `confirmed` hoặc `paid` (hoặc kiểm tra transaction khi chốt đợt).

### 3.4. Thiết kế Bộ Quy chế tách 2 hệ số (`shared/regulation3638.ts`)
- Bổ sung 4 trường cấu hình trong `Regulation3638Config` (tương thích ngược với cấu hình JSON cũ qua `mergeRegulationConfig`):
  - **Hệ số định mức số lượng NCS (Quota)**: `weightIndependent = 1.0`, `weightPrimary = 2/3` (`0.6667`), `weightSecondary = 1/3` (`0.3333`), `weightCo = 0.5`.
  - **Hệ số tính giờ chuẩn hướng dẫn**: `hoursWeightIndependent = 1.0`, `hoursWeightPrimary = 0.5`, `hoursWeightSecondary = 0.3`, `hoursWeightCo = 0.5`.
  - **Trạng thái tính vào Quota**: `quotaCountedStatuses = ['studying', 'extended', 'ready_defense', 'defended']`.
- Kết quả `SupervisorQuotaEvaluation` trả đồng thời `equivalentLoad` (theo hệ số Quota), `hoursLoad` (theo hệ số Giờ chuẩn) và `standardHours = round2(hoursLoad * standardHoursPerUnit)`.

### 3.5. Thiết kế Engine Import Đa Sheet & 5 Báo cáo Export (`server/services/excel.ts`)
1. **Workbook Master Importer (`POST /api/excel/import/workbook/preview` & `/commit`)**:
   - Tự phát hiện tối đa 5 sheet dữ liệu chuẩn trong 1 tệp `.xlsx`: `"DL gốc đang dùng"`, `"CBHD"`, `"DS PBDL"`, `"danh sách hội đồng"`, `"DS tiểu ban seminar"`.
   - **Bộ chuẩn hóa dữ liệu**:
     - Lọc dòng mẫu/hướng dẫn (dòng có `VD:`, `O nay tinh tu dong`, `PGS. Nguyễn Thị X`...) và dòng rác cuối bảng (thiếu cả Mã NCS lẫn Họ tên).
     - Chuẩn hóa toàn bộ chuỗi sang Unicode **NFC**.
     - Khôi phục số `0` đầu cho SĐT VN bị Excel lưu dạng số (9 chữ số bắt đầu bằng `3/5/7/8/9`) và cảnh báo CCCD < 12 chữ số.
     - Chuẩn hóa ngày hỗn hợp (Excel serial + `DD/MM/YYYY`), tự sửa lỗi gõ năm 3 chữ số (`25/07/224` → `2024-07-25` có gắn cảnh báo trên preview), tách ngày chính khi 1 ô ghi 2 ngày (`"16/6/2026 và 19/6/2026"`).
     - Nhận diện ô gộp ngang `AV:AY`/`AV:BC` và văn bản `Đặc cách`/`Bỏ qua quy trình phản biện độc lập` → đặt `ir_exempt = 1`, `ir_exempt_decision_no`.
     - Bộ phân loại 2 tầng cho cột `Trình trạng học`: ánh xạ chuẩn vào enum `study_status` (`studying`, `extended`, `deferred`, `ready_defense`, `defended`, `graduated`, `withdrawn`, `transferred`) + tự xác định `is_completed` (`1` với `graduated`/`withdrawn`/`transferred`) + lưu nguyên văn vào `study_status_detail`.
     - Bộ trích xuất CBHD (`parseSupervisorCell`): bóc tách `Học hàm/Học vị`, `Họ tên`, `Đơn vị công tác`, `Email` và `SĐT` nhúng trên nhiều dòng; ưu tiên mã vai trò tường minh (`1/2/3/4`) từ sheet `CBHD` khi có, fallback suy luận (`chỉ có AF` → `independent`, `AF + AG` → `primary` + `secondary`).
2. **Endpoints Export mở rộng**:
   - `GET /api/excel/export/phd-students`: xuất Sổ tổng NCS tương thích `"DL gốc đang dùng"` (70+ cột, có chọn kèm PBĐL mật).
   - `GET /api/excel/export/training-scale`: xuất Báo cáo Quy mô đào tạo `"TK quy mo"` (Khoa / Ngành × Khóa × 4 chỉ tiêu).
   - `GET /api/excel/export/supervisor-load`: xuất Báo cáo `"TK số lượng HD LATS"` (Khoa → CBHD → Độc lập / Chính / Phụ / Đồng HD kèm danh sách `NCS, Khóa`, Tổng Quota & Giờ chuẩn).
   - `GET /api/excel/export/supervisor-quota` & `GET /api/excel/export/scientists`: xuất bảng kê Quota & Cán bộ đầy đủ Google Scholar, Ngày cấp CCCD/MST.

### 3.6. Thiết kế Hồ sơ Người dùng, Hiệu đính Pháp lý & Claim Profile (v2.2)
- **Mở rộng CSDL an toàn (`ensureColumn`)**:
  - `users`: thêm `job_title`, `department`, `phone`, `secondary_email`, `signature_text`, `notification_prefs_json`, `managed_faculty_id`.
  - `phd_students`: thêm `secondary_email`, `google_scholar_url`, `orcid`, `research_bio`.
  - `scientists`: thêm `orcid`, `research_bio`.
- **API Hồ sơ tự phục vụ (`server/routes/profile.routes.ts`)**:
  - `GET /api/profile/me`: trả đầy đủ hồ sơ tài khoản, `completeness` checklist, 10 `auth_events` gần nhất, hồ sơ liên kết (`phdProfile` / `scientistProfile`), và (với CBHD) lịch sử tham gia HĐ Seminar/LATS + lịch sử dòng thanh toán thuộc các đợt `confirmed`/`paid` (ẩn tên/mã NCS cho dòng PBĐL).
  - `PUT /api/profile/me`: chỉ cho phép ghi danh sách trường liên hệ/học thuật whitelisted theo từng vai trò (tuyệt đối từ chối ghi các trường pháp lý của NCS như `dob`, `cccd_passport`, `phd_code`, `study_status`!), đồng thời ghi `audit_logs`.
  - `POST /api/profile/revoke-other-sessions`: tăng `token_version = token_version + 1`, xóa cache auth và cấp lại JWT mới cho phiên hiện tại để đăng xuất toàn bộ thiết bị khác tức thì.
- **API Gắn hồ sơ (`Claim Profile` — `server/routes/auth.routes.ts`)**:
  - Khi email `@vnu.edu.vn` chưa có trong whitelist đăng nhập Google, server trả `403` kèm `canClaimProfile: true` và `claimToken` (JWT ngắn hạn 15 phút ký riêng mục đích `claim`).
  - `POST /api/auth/claim-profile/candidates` & `POST /api/auth/claim-profile`: xác thực `claimToken`, chỉ trả danh sách rút gọn (không lộ CCCD/SĐT) các hồ sơ `scientists` / `phd_students` chưa có email, và tạo bản ghi `change_requests (request_type = 'account_claim')`.
- **Tác động tự động khi Admin duyệt (`server/routes/requests.routes.ts`)**:
  - `profile_correction`: áp dụng chỉ các trường cho phép hiệu đính (Họ tên, Ngày sinh, Nơi sinh, CCCD, Học hàm/Học vị, Năm công nhận...) và tự tính lại `title_display` nếu là CBHD.
  - `account_claim`: tự động điền `email` vào `scientists` hoặc `phd_students` được chọn và upsert tài khoản `users` liên kết sẵn `scientist_id` / `phd_student_id`.

---

## 4. Thiết kế Luồng Nghiệp vụ Trọng tâm (Workflows & Algorithms)

### 4.1. Máy trạng thái & Luồng Phê duyệt Điện tử (`change_requests`)

```mermaid
stateDiagram-v2
    [*] --> submitted : NCS / CBHD gửi yêu cầu
    submitted --> supervisor_approved : CBHD xác nhận (với yêu cầu của NCS)
    submitted --> needs_revision : CBHD hoặc Admin yêu cầu bổ sung
    submitted --> approved : Admin duyệt trực tiếp (với yêu cầu từ CBHD)
    supervisor_approved --> approved : Admin thẩm định + nhập Số QĐ & Duyệt
    supervisor_approved --> needs_revision : Admin yêu cầu bổ sung
    supervisor_approved --> rejected : Admin từ chối (ghi lý do)
    needs_revision --> submitted : Người gửi cập nhật & nộp lại
    approved --> [*] : Tự động áp dụng thay đổi vào hồ sơ + ghi Audit Log
    rejected --> [*]
```

**Hiệu ứng tự động (Atomic Side-Effects) khi `admin` bấm Phê duyệt:**
1. **`extension` (Gia hạn) / `deferral` (Bảo lưu)**:
   - Kiểm tra `new_standard_deadline <= max_deadline` (cảnh báo nếu vượt).
   - Cập nhật `phd_students.standard_deadline`, `study_status` (`extended` / `deferred`), nối bản ghi mới vào `training_changes_json`, gửi thông báo cho NCS & CBHD.
2. **`topic_change` (Điều chỉnh tên đề tài)**:
   - Cập nhật `adjusted_dissertation_title`, `title_change_decision_no`, ghi `training_changes_json`.
3. **`supervisor_change` (Thay đổi CBHD)**:
   - Gọi `calculateSupervisorQuotaAndHours()` kiểm tra định mức CBHD mới trước khi xác nhận.
   - Cập nhật `phd_supervisions`, ghi `training_changes_json`, gửi thông báo cho cả CBHD cũ & mới.
4. **`special_quota` (Đề nghị tăng định mức CBHD trình GĐ ĐHQGHN)**:
   - Cập nhật `scientists.special_quota_approved = 1`, `special_quota_limit`, `special_quota_decision`, `special_quota_reason`, gửi thông báo cho CBHD.

### 4.2. Thuật toán Kiểm tra Xung đột lợi ích (COI Engine — `shared/coi.ts`)
Đầu vào: `(phdStudentId, candidateScientistId, targetRole: 'seminar' | 'independent_reviewer' | 'defense_council', memberRole?)`:
1. **Quy tắc 1 (Chặn cứng — Error)**: Nếu `candidateScientistId` đang là CBHD (`phd_supervisions`) của `phdStudentId` và `targetRole === 'independent_reviewer'` → **Chặn**, không cho gán làm PBĐL.
2. **Quy tắc 2 (Cảnh báo nặng — Warning)**: Nếu `candidateScientistId` là CBHD của `phdStudentId` khi lập HĐ Đánh giá LATS mà vai trò không phải Ủy viên/Thư ký theo quy định → **Cảnh báo**.
3. **Quy tắc 3 (Cảnh báo — Warning)**: Nếu tên hoặc email `candidateScientistId` xuất hiện trong `phd_students.ir_declined_info` → **Cảnh báo đã từng từ chối**.
4. **Quy tắc 4 (Chuẩn 3638 — Warning)**: Đối chiếu `evaluateScientistResearchCapacity()` với ngưỡng `seminarMinPoints` / `reviewerMinPoints` / `councilMinPoints` của phiên bản Quy chế áp dụng → báo rõ thiếu bao nhiêu điểm.
5. **Quy tắc 5 (Cơ cấu Hội đồng — Summary Check)**: Khi lưu danh sách thành viên HĐ Đánh giá LATS, kiểm tra tổng số thành viên (mặc định 7) và số thành viên `is_internal = 0` (ngoài cơ sở đào tạo, tối thiểu theo cấu hình Quy chế).

### 4.3. Thuật toán Tính Thù lao & Khấu trừ Thuế TNCN (`server/services/payments.ts`)

```mermaid
sequenceDiagram
    actor Admin as Quản trị viên CTSV
    participant API as Payment Service
    participant DB as Cloudflare D1

    Admin->>API: POST /api/payments/batches/preview (periodFrom, periodTo, types)
    API->>DB: Truy vấn phd_committee_members, phd_students (IR), fee_rates, payment_items (đã trả)
    API->>API: Lọc bỏ các lượt (source_type, source_id) đã thuộc batch confirmed/paid
    API->>API: Áp đơn giá theo activity_type + role_code -> gross_amount
    API->>API: Nếu scientist.is_internal == 0 và gross_amount >= pit_threshold -> tax = round(gross * 0.10)
    API->>API: Nếu hide_ir_phd_identity == true -> Ẩn tên/mã NCS cho dòng PBĐL
    API-->>Admin: Trả bảng xem trước (items, total_gross, total_tax, total_net, cảnh báo thiếu STK/MST)
    Admin->>API: POST /api/payments/batches (Lưu & Chốt đợt) -> Export Excel (.xlsx)
```

- **Kiểm tra dữ liệu kế toán trước khi xuất**: tự động đánh dấu cảnh báo những dòng Cán bộ còn thiếu `CCCD`, `MST TNCN` hoặc `Số tài khoản / Ngân hàng` để Chuyên viên bổ sung trước khi nộp Phòng Kế hoạch – Tài chính.

---

## 5. Thiết kế API RESTful Mở rộng (v2 Endpoints)

*(Giữ nguyên toàn bộ API v1 tại `/api/auth`, `/api/dashboard`, `/api/phd-students`, `/api/scientists`, `/api/documents`, `/api/excel`, `/api/notifications`, `/api/settings`)*

| Nhóm | Method & Path | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| **Phê duyệt điện tử** | `GET /api/requests` | `request:create` | Danh sách yêu cầu (Admin thấy toàn Trường; CBHD thấy của mình + NCS hướng dẫn; NCS thấy của mình) |
| | `POST /api/requests` | `request:create` | Tạo yêu cầu gia hạn / bảo lưu / đổi đề tài / đổi CBHD / tăng Quota |
| | `PUT /api/requests/:id/supervisor-review` | `request:supervisor_review` | CBHD xác nhận hoặc yêu cầu NCS bổ sung |
| | `PUT /api/requests/:id/decision` | `request:approve` | Admin phê duyệt (+ Số QĐ, tự áp dụng side-effect) hoặc từ chối |
| **Kỳ báo cáo tiến độ** | `GET/POST/PUT /api/reporting-cycles` | `phd:write_all` | Tạo & quản lý đợt báo cáo tiến độ theo học kỳ |
| | `GET /api/reporting-cycles/:id/summary` | `phd:read_all` | Thống kê tỷ lệ nộp/duyệt & danh sách chưa nộp |
| | `POST /api/reporting-cycles/:id/remind` | `phd:write_all` | Gửi nhắc hàng loạt tới NCS chưa nộp & CBHD chưa duyệt |
| **COI & DOI** | `POST /api/check/coi` | `phd:write_all` | Kiểm tra xung đột lợi ích + điểm 3638 + cơ cấu hội đồng |
| | `GET /api/publications/lookup-doi?doi=...` | Đã đăng nhập | Tra cứu metadata bài báo qua Crossref / OpenAlex |
| **Thù lao & Thanh toán** | `GET/PUT /api/settings/fee-rates` | `payment:manage` | Cấu hình bảng đơn giá thù lao & quy tắc thuế TNCN 10% |
| | `POST /api/payments/batches/preview` | `payment:manage` | Xem trước bảng kê tổng hợp theo khoảng thời gian (chống trùng) |
| | `GET/POST/PUT /api/payments/batches` | `payment:manage` | Lưu, chỉnh sửa miễn thuế 08/CK-TNCN, chốt & đánh dấu đã chi |
| | `GET /api/payments/batches/:id/export` | `payment:manage` | Xuất Excel bảng kê thanh toán (ghi `secret_access_logs`) |
| **Biểu mẫu Word/PDF** | `GET /api/forms/phd/:id/:templateCode` | `phd:read_all` | Sinh biểu mẫu `.docx` (Phiếu 3638, Tờ trình HĐ, Giấy mời PBĐL) |
| **Quản trị Hệ thống** | `GET/POST/PUT /api/settings/regulation-versions` | `system:manage` | Quản lý phiên bản Quy chế & xem trước tác động |
| | `GET/POST/PUT /api/settings/cohorts` | `system:manage` | Quản lý Khóa/Đợt tuyển sinh & thời hạn chuẩn/tối đa mặc định |
| | `GET/PUT /api/settings/email-templates` | `system:manage` | Chỉnh mẫu email động & gửi thử nghiệm |
| | `POST /api/settings/users/:id/revoke-sessions` | `system:manage` | Tăng `token_version` thu hồi phiên đăng nhập tức thì |
| | `GET /api/settings/audit-logs` & `/secret-access-logs` | `system:manage` | Tra cứu nhật ký kiểm toán (lọc + diff) & truy cập dữ liệu mật |
| | `GET/POST /api/system/backups` & `GET /api/system/health` | `system:manage` | Tạo/tải snapshot D1 → R2, quét tệp mồ côi R2, bật/tắt Bảo trì |
| | `POST /api/cron/backup-db` | `X-Cron-Secret` | Endpoint cron tự động sao lưu hằng tuần từ GitHub Actions |

---

## 6. Thiết kế Giao diện (UI/UX Architecture — Chuẩn `uet-academic-ui`)

Để giữ giao diện **thoáng, gọn, ít chữ, đúng bản sắc UET** (tránh nhồi nhét menu khi thêm các module v2):
1. **Thanh menu ngang chính giữ gọn tối đa 7 mục**:
   - `Tổng quan` · `Nghiên cứu sinh` · `Cán bộ & Hội đồng` · `Phê duyệt` *(kèm badge số chờ duyệt)* · `Thù lao & Excel` *(gom Export/Import Excel + Bảng kê thù lao)* · `Thông báo` · `Quản trị` *(gom toàn bộ Cấu hình Quy chế/Khóa/Đơn giá, Tài khoản, Mẫu Email, Nhật ký & Sao lưu vào 1 trang có Underline Tabs!)*.
2. **Mọi danh sách dùng 1 khuôn mẫu thống nhất**: `PageTop` tối giản (1 tiêu đề + nút chính) → `DataTable` TanStack v8 với **1 ô Tìm kiếm + 1 nút `Bộ lọc` Popover + nút `Cột`** → bấm hàng mở **Slide-over Drawer** xử lý nhanh (duyệt yêu cầu, xem diff audit, copy CCCD/MST/STK có ghi log).
3. **Trang `Quản trị` phân 6 tab rõ ràng**:
   - `Quy chế & Khóa` · `Khoa & Ngành` · `Đơn giá thù lao` · `Tài khoản & Phiên` · `Mẫu Email` · `Nhật ký & Hệ thống` (Audit Diff, Truy cập mật, Backup D1→R2, Sức khỏe hệ thống, Công tắc Bảo trì).

---

## 7. Thiết kế Vận hành, Sao lưu & Kiểm thử

### 7.1. Chiến lược Sao lưu & Khôi phục (Backup & Recovery)
- **Tự động hằng tuần** (Chủ nhật 02:00 giờ Việt Nam) qua GitHub Actions `weekly-backup.yml` gọi `POST /api/cron/backup-db`:
  - Đọc toàn bộ 25 bảng trên D1 (theo từng chunk tránh quá RAM) → đóng gói file JSON nén `.json.gz` kèm metadata checksum SHA-256 → ghi lên bucket R2 `uet-phdhub-backups` với khóa `backups/YYYY-MM-DD-phdhub.json.gz`.
  - Chính sách giữ lại: tự động xóa bản sao lưu cũ hơn 90 ngày (giữ tối thiểu 12 bản gần nhất).
- **Khôi phục**: Quản trị viên tải file snapshot từ trang *Quản trị → Nhật ký & Hệ thống* hoặc chạy script phục hồi `scripts/restore-backup.ts` vào D1 mới khi xảy ra sự cố.

### 7.2. Chiến lược Kiểm thử Tự động (Automated Verification)
Mở rộng bộ `tests/*.test.ts` (Node test runner + SQLite in-memory/temp DB) bắt buộc pass trước mọi lần deploy trên CI:
1. **RBAC & Confidentiality Suite**: Xác minh mọi endpoint mới (`requests`, `payments`, `system/backups`, `secret-access-logs`) trả `403` cho vai trò không hợp lệ; xác minh `token_version` thu hồi phiên tức thì; xác minh bảng kê thanh toán PBĐL ẩn danh tính NCS khi bật cờ.
2. **Workflow & COI Suite**: Test trọn vòng đời yêu cầu gia hạn/đổi CBHD/tăng Quota (kiểm tra side-effect tự cập nhật `phd_students` & `training_changes`), test chặn CBHD làm PBĐL.
3. **Payment & Tax Suite**: Test tính thù lao theo đơn giá, tính thuế TNCN 10% chỉ với `is_internal = 0` và `gross >= threshold`, miễn thuế khi tick cam kết, và test **chặn chi trả trùng lặp** khi chạy preview đợt tiếp theo.
4. **Regulation Versioning Suite**: Test 2 khóa NCS áp dụng 2 phiên bản Quy chế khác nhau tính ra điểm & trạng thái đạt độc lập chính xác.
