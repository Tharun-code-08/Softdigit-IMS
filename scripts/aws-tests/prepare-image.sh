#!/bin/bash
# Prepares the saved image of the test machine: Node, Docker, the databases, the browsers and the npm packages of
# the code in /root/repo.tar.gz, so that a run does not have to load them. Runs as root on a fresh Ubuntu machine,
# where run.mjs has already installed the AWS command line.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

# A fresh machine starts updates by itself, which would hold the package list.
systemctl stop unattended-upgrades apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service || true
echo 'DPkg::Lock::Timeout "300";' >/etc/apt/apt.conf.d/90-wait
apt-get update
apt-get install -y ca-certificates curl unzip zstd shellcheck postgresql-client docker.io
curl -fsSL https://deb.nodesource.com/setup_26.x | bash -
apt-get install -y nodejs

systemctl enable --now docker
docker pull postgres:15-alpine
docker pull redis:7-alpine

# Tests run as a normal user, as on GitHub: PostgreSQL rules and Chrome behave differently for root.
useradd --create-home --uid 1100 --shell /bin/bash runner
mkdir -p /work/repo && tar -xzf /root/repo.tar.gz -C /work/repo && chown -R runner:runner /work
cd /work/repo
runuser -u runner -- npm ci --strict-allow-scripts --no-audit --no-fund
(cd apps/web && npx playwright install-deps chromium && runuser -u runner -- npx playwright install chromium)

# One packed file is read from a new disk much faster than a few hundred thousand small ones.
mkdir -p /image
sha256sum package-lock.json | cut -d' ' -f1 >/image/lock
find . -name node_modules -type d -prune >/tmp/modules
tar -cf - --files-from=/tmp/modules | zstd -T0 -3 -o /image/node_modules.tar.zst
rm -rf /work /tmp/modules /root/repo.tar.gz
apt-get clean
# Test machines take no updates in the middle of a run.
systemctl disable --now unattended-upgrades apt-daily.timer apt-daily-upgrade.timer || true
systemctl mask apt-daily.service apt-daily-upgrade.service
sync
