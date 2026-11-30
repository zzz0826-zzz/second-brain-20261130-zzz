/* pm2 裸机部署配置（与 Docker 路径共用 migrate / build / backup / probe）。 */
require('dotenv').config();
const fs = require('node:fs');

fs.mkdirSync('logs', { recursive: true });

module.exports = {
  apps: [
    {
      name: 'second-brain',
      script: 'node',
      args: '--import tsx src/server.ts',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 2000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: process.env.PORT || '3000',
        HOST: process.env.HOST || '0.0.0.0',
      },
      error_file: 'logs/pm2-error.log',
      out_file: 'logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
    },
  ],
};
