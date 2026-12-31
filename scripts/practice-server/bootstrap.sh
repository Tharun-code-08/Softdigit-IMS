#!/bin/bash
# First start of the practice server: the programs it needs, the web front and the service. Runs once, as root
# (cloud-init). The code and the settings come later, with deploy.sh.
set -euxo pipefail
exec >>/var/log/softdigit-practice-bootstrap.log 2>&1
export DEBIAN_FRONTEND=noninteractive
{
  echo 'DPkg::Lock::Timeout "600";'
  echo 'Acquire::Retries "5";'
} >/etc/apt/apt.conf.d/90-wait
# The fixed address replaces the first one shortly after start; download only after that.
sleep 90
# A fresh machine starts its own updates, which would hold the package lists.
systemctl stop unattended-upgrades apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service || true

# The builds need more memory than this small machine has.
if [ ! -f /swapfile ]; then
  fallocate -l 8G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

apt-get update
apt-get install -y ca-certificates curl unzip jq nginx docker.io docker-compose-v2 logrotate
snap wait system seed.loaded
snap install aws-cli --classic
ln -sf /snap/bin/aws /usr/local/bin/aws
curl -fsSL https://deb.nodesource.com/setup_26.x | bash -
apt-get install -y nodejs
systemctl enable --now docker

id practice >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/practice --shell /bin/bash practice
mkdir -p /opt/softdigit-practice/releases /etc/softdigit-practice /var/log/softdigit-practice \
  /var/lib/softdigit-practice/uploads /var/lib/softdigit-practice/exports \
  /var/lib/softdigit-practice/attachments /var/lib/softdigit-practice/backups
chown -R practice:practice /opt/softdigit-practice /var/lib/softdigit-practice
chown root:practice /etc/softdigit-practice /var/log/softdigit-practice
chmod 750 /etc/softdigit-practice
chmod 775 /var/log/softdigit-practice

cat >/etc/systemd/system/softdigit-api.service <<'UNIT'
[Unit]
Description=SoftdigitIMS practice API
After=docker.service network-online.target
Wants=network-online.target
Requires=docker.service

[Service]
User=practice
Environment=HOME=/home/practice NODE_ENV=staging
WorkingDirectory=/opt/softdigit-practice/current/apps/api
ExecStart=/usr/bin/node dist/main.js
Restart=always
RestartSec=5
# Only this machine itself: the made-up data never reaches an outside service.
IPAddressDeny=any
IPAddressAllow=localhost
StandardOutput=append:/var/log/softdigit-practice/api.log
StandardError=append:/var/log/softdigit-practice/api.log

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable softdigit-api

cat >/etc/nginx/sites-available/practice <<'NGINX'
server {
  listen 80 default_server;
  listen [::]:80 default_server;
  server_name _;
  client_max_body_size 60m;

  # Written by deploy.sh: only requests that carry our own web address's header are served.
  include /etc/nginx/practice-origin*.conf;

  # Only our web address reaches this far, and it puts the caller's address last.
  set_real_ip_from 0.0.0.0/0;
  real_ip_header X-Forwarded-For;
  real_ip_recursive off;

  # No API description, and no open sign-up with the test code (in any letter case).
  location ~* ^/api/docs { return 404; }
  location ~* ^/api/v1/auth/mobile/signup { return 404; }

  location ~ ^/(api|uploads)/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_buffering off;
    proxy_read_timeout 180s;
  }

  location / {
    root /opt/softdigit-practice/current/apps/web/dist;
    try_files $uri /index.html;
  }
}
NGINX
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/practice /etc/nginx/sites-enabled/practice
# Nothing is served until the first deploy writes the header check.
echo 'return 503;' >/etc/nginx/practice-origin.conf
nginx -t
systemctl enable nginx
systemctl restart nginx

cat >/etc/logrotate.d/softdigit-practice <<'ROTATE'
/var/log/softdigit-practice/*.log {
  su root root
  weekly
  rotate 4
  compress
  missingok
  notifempty
  copytruncate
}
ROTATE

systemctl start apt-daily.timer apt-daily-upgrade.timer unattended-upgrades || true
touch /var/lib/softdigit-practice/bootstrap.done
