import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildApp, createServices, startServices, stopServices } from './app';
import { loadConfig } from './config';

// リポジトリ直下の .env に設定をまとめて書ける（.env.example を参照）。設定済みの環境変数を優先する
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const services = createServices(config);
const app = await buildApp(config, services);

if (config.realData.blocked) {
  app.log.warn('ATLAS_REAL_DATA=on は無視されました: 誰でも見られるサーバーでは実データを使いません。ATLAS_PASSWORD（12 文字以上）を設定してください');
}
startServices(services);
await app.listen({ port: config.port, host: config.host });
app.log.info(
  { access: config.access.mode, realData: config.realData.enabled, llm: services.llmEnabled, assistantModel: config.llm.assistantModel, simSpeed: config.simSpeed, seed: config.seed },
  services.llmEnabled ? 'ATLAS server started (Claude enabled)' : 'ATLAS server started (rule-based mode: set ANTHROPIC_API_KEY to enable Claude)',
);

const shutdown = async () => {
  stopServices(services);
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
