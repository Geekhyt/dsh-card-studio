export function notifySubscribers(listeners: ReadonlySet<() => void>, label: string): void {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (err) {
      console.error(`[dsh-card-studio] ${label} subscriber failed:`, err)
    }
  }
}
