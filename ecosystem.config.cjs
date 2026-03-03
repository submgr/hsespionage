module.exports = {
  apps: [{
    name: 'hsespionage',
    script: '.output/server/index.mjs', 
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
      HOST: '0.0.0.0',
      NITRO_PORT: 3000,
      NITRO_HOST: '0.0.0.0'
    },
    instances: 1,
    autorestart: true,
    max_memory_restart: '1013M',
    error_file: './logs/error.log',
    out_file: './logs/output.log',
    merge_logs: true,
    log_date_format: 'YYYY-MM-DD HH:mm:ss'
  }]
};
