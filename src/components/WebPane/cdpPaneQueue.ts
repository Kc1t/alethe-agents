const paneTasks = new Map<string, Promise<void>>()

export function enqueuePaneTask(paneId: string, task: () => Promise<void>): Promise<void> {
  const next = (paneTasks.get(paneId) ?? Promise.resolve()).then(task).catch(() => {})
  paneTasks.set(paneId, next)
  void next.then(() => {
    if (paneTasks.get(paneId) === next) paneTasks.delete(paneId)
  })
  return next
}
