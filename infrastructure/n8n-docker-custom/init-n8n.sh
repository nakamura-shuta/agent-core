#!/bin/sh
set -e

echo "Starting n8n initialization..."

# Wait a moment for environment variables to be available
sleep 2

# Restore n8n data from S3 if available
if [ -n "$BACKUP_BUCKET" ]; then
  echo "Checking for existing backup in S3 bucket: $BACKUP_BUCKET"

  # Create .n8n directory
  mkdir -p /home/node/.n8n
  chown -R node:node /home/node/.n8n

  # Try to restore from S3
  if aws s3 ls "s3://$BACKUP_BUCKET/n8n-data.tar.gz" 2>/dev/null; then
    echo "Found existing backup, restoring..."
    aws s3 cp "s3://$BACKUP_BUCKET/n8n-data.tar.gz" /tmp/n8n-data.tar.gz
    tar -xzf /tmp/n8n-data.tar.gz -C /home/node/
    rm /tmp/n8n-data.tar.gz
    chown -R node:node /home/node/.n8n
    echo "Backup restored successfully"
  else
    echo "No existing backup found, starting fresh"
  fi

  # Setup background backup process
  (
    INTERVAL=${BACKUP_INTERVAL:-3600}
    echo "Starting background backup process (interval: ${INTERVAL}s)"

    # Wait for n8n to fully start
    sleep 60

    while true; do
      echo "Creating backup..."
      tar -czf /tmp/n8n-data.tar.gz -C /home/node .n8n
      aws s3 cp /tmp/n8n-data.tar.gz "s3://$BACKUP_BUCKET/n8n-data.tar.gz"
      rm /tmp/n8n-data.tar.gz
      echo "Backup completed at $(date)"
      sleep $INTERVAL
    done
  ) &
else
  echo "No BACKUP_BUCKET specified, running without S3 backup"
  mkdir -p /home/node/.n8n
  chown -R node:node /home/node/.n8n
fi

# Copy custom nodes to .n8n if not already present
if [ ! -d /home/node/.n8n/custom ] || [ ! -f /home/node/.n8n/custom/.initialized ]; then
  echo "Initializing custom nodes..."
  mkdir -p /home/node/.n8n/custom

  # Check if custom-nodes directory has content before copying
  if [ -d /opt/custom-nodes ] && [ "$(ls -A /opt/custom-nodes 2>/dev/null)" ]; then
    cp -r /opt/custom-nodes/. /home/node/.n8n/custom/
    echo "Custom nodes copied successfully"
  else
    echo "No custom nodes found in /opt/custom-nodes"
  fi

  touch /home/node/.n8n/custom/.initialized
  chown -R node:node /home/node/.n8n/custom
  echo "Custom nodes initialized successfully"
else
  echo "Custom nodes already initialized"
fi

# Switch to node user and start n8n
echo "Starting n8n as node user..."
su-exec node n8n "$@"
