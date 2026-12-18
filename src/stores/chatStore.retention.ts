export const FILE_INDEX_CWD_LIMIT = 4

export type FileIndex = Record<string, { files: string[]; at: number }>

export function withFileIndexEntry(
  index: FileIndex,
  cwd: string,
  files: string[],
  at: number,
): FileIndex {
  const kept = Object.entries(index)
    .filter(([key]) => key !== cwd)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, FILE_INDEX_CWD_LIMIT - 1)
  return Object.fromEntries([...kept, [cwd, { files, at }]])
}
