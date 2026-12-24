import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const MAX_LOG_BYTES = 1024 * 1024;
export const LOG_FILE_NAME = 'jvl.log';
export const OLD_LOG_FILE_NAME = 'jvl.old.log';

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export interface LogOutputSink {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface LoggerOptions {
  filePath?: string;
  fileLevel?: LogLevel;
  consoleLevel?: LogLevel | null;
  output?: LogOutputSink;
}

function formatTimestamp(date: Date): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

function getOldLogPath(filePath: string): string {
  if (/\.log$/i.test(filePath)) {
    return filePath.replace(/\.log$/i, '.old.log');
  }
  return `${filePath}.old.log`;
}

export class JvlLogger {
  private readonly _filePath: string | undefined;
  private readonly _fileLevel: LogLevel;
  private readonly _consoleLevel: LogLevel | null;
  private readonly _output: LogOutputSink | undefined;

  constructor(options: LoggerOptions = {}) {
    this._filePath = options.filePath;
    this._fileLevel = options.fileLevel ?? 'info';
    this._consoleLevel = options.consoleLevel ?? null;
    this._output = options.output;
  }

  get filePath(): string | undefined {
    return this._filePath;
  }

  debug(message: string): void {
    this.log('debug', message);
  }

  info(message: string): void {
    this.log('info', message);
  }

  warn(message: string): void {
    this.log('warn', message);
  }

  error(message: string): void {
    this.log('error', message);
  }

  log(level: LogLevel, message: string): void {
    if (this._output) {
      switch (level) {
        case 'debug':
          this._output.debug(message);
          break;
        case 'info':
          this._output.info(message);
          break;
        case 'warn':
          this._output.warn(message);
          break;
        case 'error':
          this._output.error(message);
          break;
      }
    }
    if (this._filePath && LEVEL_ORDER[level] >= LEVEL_ORDER[this._fileLevel]) {
      this.writeFile(level, message);
    }
    if (this._consoleLevel && LEVEL_ORDER[level] >= LEVEL_ORDER[this._consoleLevel]) {
      const text = `[jvl] ${message}`;
      if (level === 'error') {
        console.error(text);
      } else if (level === 'warn') {
        console.warn(text);
      }
    }
  }

  private writeFile(level: LogLevel, message: string): void {
    const filePath = this._filePath;
    if (!filePath) {
      return;
    }
    const line = `${formatTimestamp(new Date())} [${level}] ${message}\n`;
    try {
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true });
      const bytes = Buffer.byteLength(line, 'utf8');
      const stat = fs.statSync(filePath, { throwIfNoEntry: false });
      if (stat && stat.size > 0 && stat.size + bytes > MAX_LOG_BYTES) {
        const oldPath = getOldLogPath(filePath);
        if (fs.existsSync(oldPath)) {
          fs.rmSync(oldPath, { force: true });
        }
        fs.renameSync(filePath, oldPath);
      }
      fs.appendFileSync(filePath, line, 'utf8');
    } catch (err: unknown) {
      if (this._consoleLevel) {
        console.error(`[jvl] failed to write log ${filePath}: ${String(err)}`);
      }
    }
  }
}

let activeLogger = new JvlLogger({ fileLevel: 'info', consoleLevel: null });

export function initLogger(options: LoggerOptions): JvlLogger {
  activeLogger = new JvlLogger(options);
  return activeLogger;
}

export function getLogger(): JvlLogger {
  return activeLogger;
}
