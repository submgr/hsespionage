#!/bin/bash
set -e

APP_DIR="/home/deploy/hsejackbox"
cd "$APP_DIR"

echo "$(date) - Pulling latest changes..."
git pull origin main

echo "$(date) - Installing dependencies..."
npm ci --production=false

echo "$(date) - Building..."
npm run build

echo "$(date) - Restarting app..."
pm2 restart ecosystem.config.cjs --update-env || pm2 start ecosystem.config.cjs

echo "$(date) - Deploy complete!"
