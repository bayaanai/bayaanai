# BayaanAI — AWS EC2 Ubuntu Deployment Guide (Teacher's 17-Step Sequence)

This guide follows the exact 17-step production sequence so BayaanAI runs 24/7 online across phones, tablets, laptops, and desktops even when your personal laptop is switched off.

---

## Security & Least-Privilege Principles
- **Never** use the AWS root account for routine administration; create an IAM admin/deployer user with MFA.
- **Never** expose database ports (`5432` PostgreSQL), Ollama (`11434`), or Uvicorn (`8000`) publicly. Only expose HTTP (`80`), HTTPS (`443`), and SSH (`22` restricted to **My IP**).
- **Never** place secrets, JWT keys, database passwords, or AI API keys in frontend code or Git commits.

---

## Step-by-Step Deployment Sequence

### 1–3. Complete Website Code, Organized Folder & VS Code
1. Confirm the local project builds and passes tests (`frontend/dist` and `backend/tests`).
2. Open `BayaanAI_Master_Project` in Visual Studio Code.

### 4–7. AWS Account, EC2 Service, Ubuntu Server & Instance Configuration
3. Sign in to AWS Console using your IAM user (with billing alerts configured in AWS Budgets).
4. Navigate to **EC2 → Launch Instance**:
   - **Name**: `bayaanai-prod`
   - **AMI**: **Ubuntu Server 24.04 LTS** (64-bit x86)
   - **Instance type**:
     - `t3.small` (2 GB RAM) if using cloud Whisper/LLM APIs (`OPENAI_API_KEY` / `GEMINI_API_KEY`)
     - `t3.medium` or `t3.large` (4–8 GB RAM) if running local `faster-whisper` models
   - **Storage**: `25 GB gp3` SSD

### 8–10. SSH Key Pair, Security Group & Public IP
5. Create a new **RSA `.pem` key pair** (e.g., `bayaanai-key.pem`) and store it safely (`chmod 400 bayaanai-key.pem` on macOS/Linux, or restrict file permissions in Windows Properties → Security).
6. Configure **Security Group** inbound rules:
   - `SSH (TCP 22)`: **My IP** (never `0.0.0.0/0` in production)
   - `HTTP (TCP 80)`: `0.0.0.0/0`
   - `HTTPS (TCP 443)`: `0.0.0.0/0`
7. Launch the instance and copy the **Public IPv4 address** (or attach an Elastic IP).

### 11. Connect VS Code & Terminal via SSH
8. In VS Code, install **Remote - SSH**, add `~/.ssh/config`:
   ```sshconfig
   Host bayaanai-ec2
     HostName YOUR_EC2_PUBLIC_IP
     User ubuntu
     IdentityFile C:/path/to/bayaanai-key.pem
   ```
9. Connect via terminal or VS Code Remote-SSH:
   ```bash
   ssh -i bayaanai-key.pem ubuntu@YOUR_EC2_PUBLIC_IP
   ```

### 12–14. Server Setup, Database Configuration, Backend & Frontend Deployment
10. Update Ubuntu and install runtime dependencies (Python, FFmpeg, Nginx, PostgreSQL, Node.js, Urdu/Unicode PDF fonts):
    ```bash
    sudo apt update && sudo apt upgrade -y
    sudo apt install -y python3 python3-venv python3-pip ffmpeg nginx postgresql postgresql-contrib fonts-noto-core fonts-dejavu-core curl git
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt install -y nodejs
    ```
11. Create a least-privilege application user and project directory:
    ```bash
    sudo adduser --system --group --no-create-home bayaanai
    sudo mkdir -p /var/www/bayaanai
    sudo chown -R ubuntu:ubuntu /var/www/bayaanai
    ```
12. Upload project files to `/var/www/bayaanai` (via `scp`, `rsync`, or `git clone`).
13. **Configure PostgreSQL (Production Database)** — bound strictly to `127.0.0.1`:
    ```bash
    sudo -u postgres psql -c "CREATE USER bayaan_user WITH PASSWORD 'REPLACE_WITH_STRONG_PASSWORD';"
    sudo -u postgres psql -c "CREATE DATABASE bayaanai OWNER bayaan_user;"
    ```
14. **Build Frontend**:
    ```bash
    cd /var/www/bayaanai/frontend
    npm ci
    npm run build
    ```
15. **Configure & Start Backend**:
    ```bash
    cd /var/www/bayaanai/backend
    python3 -m venv .venv
    source .venv/bin/activate
    pip install --upgrade pip
    pip install -r requirements.txt
    cp .env.example .env
    ```
    Edit `/var/www/bayaanai/backend/.env`:
    ```env
    DATABASE_URL=postgresql+psycopg://bayaan_user:REPLACE_WITH_STRONG_PASSWORD@127.0.0.1:5432/bayaanai
    UPLOAD_DIR=/var/www/bayaanai/backend/uploads
    MAX_UPLOAD_MB=200
    JWT_SECRET_KEY=REPLACE_WITH_64_CHAR_RANDOM_SECRET
    FRONTEND_ORIGIN=https://yourdomain.com,http://YOUR_EC2_PUBLIC_IP
    WHISPER_MODEL=small
    GEMINI_API_KEY=your_key_if_using_gemini
    OPENAI_API_KEY=your_key_if_using_openai
    ```
    Run database migrations & fix ownership:
    ```bash
    mkdir -p /var/www/bayaanai/backend/uploads
    alembic upgrade head
    sudo chown -R bayaanai:bayaanai /var/www/bayaanai/backend
    sudo chmod 600 /var/www/bayaanai/backend/.env
    ```
    Install and start systemd service:
    ```bash
    sudo cp /var/www/bayaanai/deploy/systemd/bayaanai-backend.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now bayaanai-backend
    sudo systemctl status bayaanai-backend
    ```

### 15. Nginx Installation & HTTPS Configuration
16. Install Nginx site config and test:
    ```bash
    sudo cp /var/www/bayaanai/deploy/nginx/bayaanai.conf /etc/nginx/sites-available/bayaanai
    # Replace YOUR_DOMAIN_OR_IP inside /etc/nginx/sites-available/bayaanai
    sudo sed -i 's/YOUR_DOMAIN_OR_IP/YOUR_EC2_PUBLIC_IP/g' /etc/nginx/sites-available/bayaanai
    sudo rm -f /etc/nginx/sites-enabled/default
    sudo ln -sf /etc/nginx/sites-available/bayaanai /etc/nginx/sites-enabled/bayaanai
    sudo nginx -t
    sudo systemctl reload nginx
    ```
17. **Configure HTTPS (with a domain pointed to your EC2 Public IP)**:
    ```bash
    sudo apt install -y certbot python3-certbot-nginx
    sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
    ```

### 16–17. Production Testing & Live Website Access
- Verify API health through Nginx: `curl -i https://yourdomain.com/api/health`
- Open `https://yourdomain.com` on Android, iPhone, Tablet, Windows, and Mac to test Signup, Upload, Transcription, Editor, Summary Studio, and Exports.
