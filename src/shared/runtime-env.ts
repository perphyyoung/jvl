interface RuntimeProcessLike {
  platform?: string;
}

function getRuntimeProcess(): RuntimeProcessLike | undefined {
  return (globalThis as { process?: RuntimeProcessLike }).process;
}

export function isWindowsPlatform(): boolean {
  return getRuntimeProcess()?.platform === 'win32';
}
