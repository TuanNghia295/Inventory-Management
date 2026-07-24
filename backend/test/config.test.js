// Unit tests for src/config.js. It reads process.env and backend/.env at import
// time, so each case runs in a child process with a controlled environment.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const backendDir = new URL('..', import.meta.url).pathname;
const envPath = path.join(backendDir, '.env');

// Import config in a child process and return the resolved object.
function loadConfig({ env = {}, envFile = null } = {}) {
  const script = `import { config } from ${JSON.stringify(path.join(backendDir, 'src/config.js'))};
    process.stdout.write(JSON.stringify(config));`;
  const scriptPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-')), 'load.mjs');
  fs.writeFileSync(scriptPath, script);

  const hadEnvFile = fs.existsSync(envPath);
  const backup = hadEnvFile ? fs.readFileSync(envPath) : null;
  if (envFile !== null) fs.writeFileSync(envPath, envFile);
  else if (hadEnvFile) fs.rmSync(envPath);
  try {
    const out = execFileSync(process.execPath, [scriptPath], {
      env: { PATH: process.env.PATH, ...env },
      encoding: 'utf8',
    });
    return JSON.parse(out);
  } finally {
    if (backup !== null) fs.writeFileSync(envPath, backup);
    else if (fs.existsSync(envPath)) fs.rmSync(envPath);
    fs.rmSync(path.dirname(scriptPath), { recursive: true, force: true });
  }
}

describe('config', () => {
  test('falls back to local defaults when nothing is set', () => {
    const config = loadConfig();
    assert.deepEqual(config, {
      port: 4000,
      databaseUrl: 'postgres://rfid:rfid@localhost:5432/rfid',
      kafka: { brokers: ['localhost:9092'], topic: 'movement-logs', groupId: 'rfid-grouping' },
    });
  });

  test('reads overrides from the environment and splits multiple brokers', () => {
    const config = loadConfig({
      env: {
        PORT: '5555',
        DATABASE_URL: 'postgres://u:p@db:5432/x',
        KAFKA_BROKERS: 'b1:9092,b2:9092',
        KAFKA_TOPIC: 'other-topic',
        KAFKA_GROUP_ID: 'other-group',
      },
    });
    assert.equal(config.port, 5555);
    assert.equal(config.databaseUrl, 'postgres://u:p@db:5432/x');
    assert.deepEqual(config.kafka, {
      brokers: ['b1:9092', 'b2:9092'], topic: 'other-topic', groupId: 'other-group',
    });
  });

  test('loads a .env file, trimming values and ignoring comments/blank lines', () => {
    const config = loadConfig({
      envFile: '# comment\n\nPORT = 4321 \nKAFKA_TOPIC=from-file\nnot a var\n',
    });
    assert.equal(config.port, 4321);
    assert.equal(config.kafka.topic, 'from-file');
  });

  test('a real environment variable wins over the .env file', () => {
    const config = loadConfig({ env: { PORT: '7000' }, envFile: 'PORT=4321\n' });
    assert.equal(config.port, 7000);
  });
});
