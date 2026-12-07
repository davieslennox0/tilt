// pm2 start ecosystem.config.cjs   (dist/ is built in the codespace: npm run build)
module.exports = {
  apps: [
    {
      name: 'tilt-api',
      script: 'dist/index.js',
      cwd: __dirname,
      node_args: '--enable-source-maps',
      max_memory_restart: '200M',
      env: { NODE_ENV: 'production' },
    },
  ],
}
