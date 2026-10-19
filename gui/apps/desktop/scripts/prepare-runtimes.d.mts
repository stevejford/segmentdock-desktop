export type RuntimeArchive = readonly [name: string, url: string, sha256: string];

export function runtimeArchives(
  platform?: string,
  hostArch?: string,
  targetArch?: string,
): RuntimeArchive[];

export function prepareRuntimes(targetArch?: string): Promise<void>;
