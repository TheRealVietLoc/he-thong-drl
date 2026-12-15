// PM2: pm2 start deploy/ecosystem.config.cjs && pm2 save
// Chạy 1 tiến trình (fork) vì kênh realtime (SSE) dùng bộ phát sự kiện trong bộ nhớ.
module.exports = {
  apps: [
    {
      name: 'drl',
      cwd: __dirname + '/..',
      script: 'server/index.ts',
      interpreter: 'node',
      node_args: '--import tsx',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '600M',
      env: {
        NODE_ENV: 'production',
      },
      out_file: 'logs/out.log',
      error_file: 'logs/error.log',
      time: true,
    },
  ],
};
