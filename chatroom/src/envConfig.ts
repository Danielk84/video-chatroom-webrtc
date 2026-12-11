import { loadEnvConfig } from '@next/env';

try {
  const projectDir = process.cwd();
  loadEnvConfig(projectDir);
} catch {
  throw new Error('failed to read .env file');
}
