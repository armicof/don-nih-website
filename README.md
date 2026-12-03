# ☕ Kedai Don.Nih!

Kedai Don.Nih! adalah aplikasi point of sale berbasis web untuk kedai kopi. Pelanggan dapat menjelajahi menu, menyesuaikan pesanan, lalu melakukan checkout. Admin mengelola katalog dan memperbarui status pesanan melalui dashboard.

## 📌 Fitur

- Registrasi, login, logout, dan profil pengguna.
- Katalog menu dengan pencarian dan kategori.
- Detail menu dengan pilihan ukuran, suhu, dan topping.
- Favorit dan keranjang yang tersimpan.
- Checkout dengan harga yang dihitung di server dan perlindungan retry menggunakan idempotency key.
- Riwayat dan detail pesanan beserta statusnya.
- Upload foto profil dan gambar menu.
- Dashboard admin untuk mengelola menu, topping, dan status pesanan.

> Pembayaran online belum tersedia. Pelanggan membayar di kasir.

## 🧰 Teknologi

| Bagian | Teknologi |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| Backend dan API | Python, Flask |
| Database | MongoDB |
| Pengujian browser | Playwright |

## 🚀 Menjalankan secara lokal

### Prasyarat

- Python 3.11 atau lebih baru.
- Node.js 22 atau lebih baru dan npm.
- MongoDB lokal atau MongoDB Atlas yang dapat diakses.

### 1. Clone dan siapkan konfigurasi

```sh
git clone https://github.com/armicof/don-nih-website.git
cd don-nih-website
```

Salin `.env.example` menjadi `.env`:

```sh
# Windows PowerShell
Copy-Item .env.example .env

# macOS / Linux
cp .env.example .env
```

Lalu isi alamat MongoDB. Contoh konfigurasi untuk MongoDB lokal:

```dotenv
HOST=127.0.0.1
PORT=8000
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB_NAME=donnih_local
SESSION_HOURS=168
COOKIE_SECURE=false
WEB_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000
```

Jangan commit `.env` atau kredensial database. Untuk MongoDB Atlas, gunakan connection string dari project Anda dan simpan dengan aman.

### 2. Instal dependensi backend

Buat dan aktifkan virtual environment, lalu instal paket Python:

```sh
python -m venv .venv
```

Aktifkan environment:

```sh
# Windows PowerShell
.venv\Scripts\Activate.ps1

# macOS / Linux
source .venv/bin/activate
```

Kemudian jalankan:

```sh
python -m pip install -r requirements.txt
```

### 3. Inisialisasi database

Perintah ini membuat collection dan index yang diperlukan serta mengisi katalog contoh:

```sh
python -m backend.cli init --demo
```

Data demo hanya untuk pengembangan. Untuk menyiapkan database tanpa katalog contoh, jalankan `python -m backend.cli init`.

### 4. Buat akun admin

```sh
python -m backend.cli create-admin --email admin@example.com --username admin --name "Admin Kedai"
```

Masukkan password saat diminta. Password tidak ditampilkan di terminal.

### 5. Instal dependensi frontend

Dari direktori root repository:

```sh
npm --prefix frontend ci
```

### 6. Jalankan aplikasi

Jalankan backend dan frontend pada dua terminal terpisah. Aktifkan virtual environment di terminal backend.

Terminal pertama:

```sh
python -m backend.server
```

Terminal kedua:

```sh
npm run dev
```

Buka alamat yang ditampilkan Vite, biasanya [http://localhost:5173](http://localhost:5173). Vite meneruskan permintaan API dan gambar upload ke backend lokal pada port 8000.

Untuk membangun frontend produksi dan menyajikannya melalui backend, jalankan:

```sh
npm run build
python -m backend.server
```

Lalu buka [http://localhost:8000](http://localhost:8000).

## 🧪 Pemeriksaan

Tes integrasi backend memerlukan MongoDB yang dapat diakses melalui `MONGODB_URI`:

```sh
python -m unittest discover -s tests -p "test_*.py" -v
```

Pemeriksaan frontend dan browser tersedia melalui `npm run typecheck`, `npm run build`, dan `npm run test:e2e`. Untuk pertama kali menjalankan tes browser, instal Chromium dengan `npm run test:e2e:install`.

## ⚙️ Dokumentasi GitHub Workflows (CI/CD)

Repository ini menggunakan GitHub Actions untuk otomasi pengujian, analisis kualitas kode, dan deployment ke server produksi.

### 1. CI — Frontend, Backend & MongoDB (`ci.yaml`)

**Trigger:** Setiap `push` atau `pull_request` ke branch `main` yang mengubah berkas pada `frontend/**`, `backend/**`, `tests/**`, `requirements.txt`, `Procfile`, `.env.example`, atau `.github/workflows/**`.

**Konfigurasi Global:**

- **Concurrency:** `ci-${{ github.ref }}` dengan `cancel-in-progress: true` untuk membatalkan run lama pada ref yang sama.
- **Environment:** `MONGODB_DB_NAME=PSOFP-db123` dan `MONGODB_URI=mongodb://127.0.0.1:27017`.

#### Job: `detect-changes`

Mendeteksi perubahan berkas menggunakan `tj-actions/changed-files@v47` dan menghasilkan output `frontend_changed`, `backend_changed`, serta `workflow_changed` agar job berikutnya berjalan secara selektif.

#### Job: `frontend-lint`

Berjalan sebelum `frontend-build` apabila `frontend_changed == 'true'` atau `workflow_changed == 'true'`.

1. Checkout repository.
2. Menyiapkan Node.js `22` dengan cache `npm` (`./frontend/package-lock.json`).
3. Menginstal dependensi frontend (`npm --prefix frontend ci`).
4. Menjalankan pemeriksaan kualitas dan gaya penulisan kode menggunakan ESLint.

#### Job: `frontend-build`

Berjalan apabila `frontend_changed == 'true'` atau `workflow_changed == 'true'`.

1. Checkout repository.
2. Menyiapkan Node.js `22` dengan cache `npm` (`./frontend/package-lock.json`).
3. Menginstal dependensi frontend (`npm --prefix frontend ci`).
4. Menjalankan typecheck dan build produksi (`npm --prefix frontend run build`).

#### Job: `backend-test`

Berjalan apabila `backend_changed == 'true'` atau `workflow_changed == 'true'`, dilengkapi service container `mongo:7` pada port `27017`.

1. Checkout repository.
2. Menyiapkan Python `3.12` dengan cache `pip`.
3. Menginstal dependensi Python (`python -m pip install -r requirements.txt`).
4. Memeriksa kompilasi bytecode (`python -m compileall -q backend`).
5. Menginisialisasi data demo pada MongoDB (`python -m backend.cli init --demo`).
6. Menjalankan seluruh unit dan integration test (`python -m unittest discover -s tests -p "test_*.py" -v`).
7. Menjalankan smoke test API Flask terhadap endpoint `http://127.0.0.1:8000/api/health` dan `http://127.0.0.1:8000/api/menus`.

#### Job: `sonarcloud`

Berjalan setelah `frontend-build` selesai (berstatus `success` atau `skipped`) apabila variable `SONAR_ENABLED == 'true'`.

1. Checkout repository dengan riwayat penuh (`fetch-depth: 0`).
2. Memulihkan cache scanner SonarCloud (`~/.sonar/cache`).
3. Menjalankan pemindaian kualitas dan keamanan kode menggunakan `SonarSource/sonarqube-scan-action@v6` pada `frontend/src,backend`.

### 2. CD — Deploy to AWS EC2 via SSM (`cd.yaml`)

**Trigger:** Otomatis setelah workflow `CI — Don.Nih! (Frontend, Backend & MongoDB)` selesai dengan status `success` pada branch `main` (`workflow_run`), atau dijalankan secara manual melalui `workflow_dispatch` pada branch `main`.

**Konfigurasi Global:**

- **Concurrency:** `donnih-production-deploy` dengan `cancel-in-progress: false` agar proses deployment berjalan berurutan dan tidak saling membatalkan.

#### Job: `deploy`

Melakukan deployment revisi commit (`DEPLOY_SHA`) ke instance AWS EC2 menggunakan AWS Systems Manager (`AWS-RunShellScript`).

1. Checkout revisi commit target (`DEPLOY_SHA`).
2. Memvalidasi konfigurasi deployment (`AWS_REGION`, `AWS_INSTANCE_ID`, `EC2_APP_DIR`, `EC2_SERVICE_NAME`, dan format `DEPLOY_SHA`).
3. Mengonfigurasi kredensial AWS menggunakan `aws-actions/configure-aws-credentials@v4`.
4. Menyusun perintah deployment di EC2 (`git fetch origin main`, `git reset --hard <revision>`, memperbarui dependensi `.venv` dari `requirements.txt`, menjalankan `npm --prefix frontend ci` dan `npm --prefix frontend run build`, lalu merestart layanan `systemd`).
5. Mengirimkan perintah ke instance EC2 melalui `aws ssm send-command`.
6. Memantau status eksekusi melalui `aws ssm list-command-invocations` hingga deployment selesai dengan status `Success`.

## 📁 Struktur proyek

```text
.
├── backend/
│   ├── app.py              # Endpoint API, autentikasi, checkout, dan aturan bisnis
│   ├── cli.py              # Inisialisasi database dan pengelolaan akun admin
│   ├── db.py               # Koneksi MongoDB, index, dan data demo
│   └── server.py           # Server Flask dan penyajian frontend hasil build
├── frontend/
│   ├── e2e/                # Skenario end-to-end Playwright
│   ├── public/             # Aset statis
│   └── src/                # Kode React dan TypeScript
├── tests/                  # Tes integrasi API
├── docs/                   # Dokumentasi API, verifikasi, dan deployment
├── .env.example            # Template konfigurasi lokal
└── README.md
```

## 📚 Dokumentasi

- [Kontrak API](docs/API.md)
- [Verifikasi dan pemeriksaan](docs/VERIFICATION.md)
- [Panduan GitHub dan deployment](docs/GITHUB.md)
- [Pemberitahuan lisensi pihak ketiga](THIRD_PARTY_NOTICES.md)

## ℹ️ Catatan

- Akun yang dibuat melalui registrasi memiliki peran pelanggan. Buat akun admin menggunakan CLI di atas, atau promosikan akun yang sudah ada dengan `python -m backend.cli promote-admin --email alamat@email.com`.
- Pada deployment HTTPS, atur `COOKIE_SECURE=true` dan gunakan nilai `WEB_ORIGINS` yang sesuai dengan domain aplikasi.
- Jangan gunakan katalog demo sebagai daftar harga produksi.
