# n8n with AgentCore Browser Custom Node
FROM n8nio/n8n:latest

# Switch to root to install AWS CLI and custom nodes
USER root

# Install AWS CLI v2 and su-exec for user switching
RUN apk add --no-cache aws-cli su-exec

# Create a temporary location for custom nodes
RUN mkdir -p /opt/custom-nodes

# Copy custom node distribution files to temporary location
COPY --chown=node:node n8n-nodes/dist /opt/custom-nodes/

# Install custom node dependencies if needed
WORKDIR /opt/custom-nodes
RUN if [ -f package.json ]; then npm install --omit=dev; fi

# Copy the startup script
COPY infrastructure/n8n-docker-custom/init-n8n.sh /usr/local/bin/init-n8n.sh
RUN chmod +x /usr/local/bin/init-n8n.sh

# Keep root user for entrypoint (init-n8n.sh needs chown permissions)
# The script will switch to node user before starting n8n

# Set working directory
WORKDIR /home/node

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:5678/healthz || exit 1

# Use startup script as entrypoint
ENTRYPOINT ["/usr/local/bin/init-n8n.sh"]
CMD []
