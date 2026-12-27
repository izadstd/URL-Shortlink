require('dotenv').config();
const { createApp } = require('./app');
const logger = require('./utils/logger');

const PORT = Number(process.env.PORT) || 3000;
const app = createApp();

app.listen(PORT, () => {
  logger.info('ShortLink API server started', {
    port: PORT,
    baseUrl: process.env.BASE_URL || `http://localhost:${PORT}`,
  });
});
