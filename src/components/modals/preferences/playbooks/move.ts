export function move<T>(list: T[], from: number, to: number) {
  if (to < 0 || to >= list.length) return
  ;[list[from], list[to]] = [list[to], list[from]]
}
