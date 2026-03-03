#!/bin/bash
set -e

APP_DIR="/home/aram/Game/hsespionage" 
cd "$APP_DIR"

# Fetch latest from remote
git fetch origin main --quiet

LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse origin/main)

# Only deploy if there are new commits
if [ "$LOCAL" = "$REMOTE" ]; then
  exit 0
fi

echo "$(date) - New commits detected, deploying..."

git pull origin main
npm ci --production=false
npm run build
pm2 restart ecosystem.config.cjs --update-env || pm2 start ecosystem.config.cjs

echo "$(date) - Deploy complete!"
