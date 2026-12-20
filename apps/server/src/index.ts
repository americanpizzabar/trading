import { buildApp, createServices, startServices, stopServices } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const services = createServices(config);
const app = await buildApp(config, services);

startServices(services);
await app.listen({ port: config.port, host: config.host });
app.log.info(
  { llm: services.llmEnabled, assistantModel: config.llm.assistantModel, simSpeed: config.simSpeed, seed: config.seed },
  services.llmEnabled ? 'ATLAS server started (Claude enabled)' : 'ATLAS server started (rule-based mode: set ANTHROPIC_API_KEY to enable Claude)',
);

const shutdown = async () => {
  stopServices(services);
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
