import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JvlLogger, MAX_LOG_BYTES } from './logger';

describe('JvlLogger', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvl-logger-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes levels at or above file level', () => {
    const filePath = path.join(dir, 'jvl.log');
    const logger = new JvlLogger({ filePath, fileLevel: 'info', consoleLevel: null });
    logger.debug('hidden');
    logger.info('hello');
    logger.warn('careful');
    logger.error('boom');

    const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('[info] hello');
    expect(lines[1]).toContain('[warn] careful');
    expect(lines[2]).toContain('[error] boom');
  });

  it('writes debug in e2e mode', () => {
    const filePath = path.join(dir, 'jvl.log');
    const logger = new JvlLogger({ filePath, fileLevel: 'debug', consoleLevel: null });
    logger.debug('trace');
    expect(fs.readFileSync(filePath, 'utf8')).toContain('[debug] trace');
  });

  it('rotates at 1 MiB and keeps only current + old', () => {
    const filePath = path.join(dir, 'jvl.log');
    const oldPath = path.join(dir, 'jvl.old.log');
    const logger = new JvlLogger({ filePath, fileLevel: 'debug', consoleLevel: null });
    const filler = 'x'.repeat(1024);
    for (let i = 0; i < 1100; i++) {
      logger.info(`${i} ${filler}`);
    }
    expect(fs.existsSync(oldPath)).toBe(true);
    expect(fs.statSync(filePath).size).toBeLessThanOrEqual(MAX_LOG_BYTES);
    expect(
      fs
        .readdirSync(dir)
        .filter((name) => name.endsWith('.log'))
        .sort(),
    ).toEqual(['jvl.log', 'jvl.old.log']);
  });
});
