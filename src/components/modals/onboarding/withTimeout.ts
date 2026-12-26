/** The promise's value, or the fallback when it fails or takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback), ms)
    void promise
      .catch(() => fallback)
      .then((value) => {
        window.clearTimeout(timer)
        resolve(value)
      })
  })
}
