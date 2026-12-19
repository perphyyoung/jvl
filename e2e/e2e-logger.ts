import path from 'node:path';
import { JvlLogger } from '../src/extension/logger';

export const e2eLog = new JvlLogger({
  filePath: path.join(process.cwd(), 'jvl.log'),
  fileLevel: 'debug',
  consoleLevel: null,
});
