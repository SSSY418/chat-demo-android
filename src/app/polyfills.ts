/**
 * 老内核补丁：Chrome < 110 没有这几个 ES2023 数组方法，而聊天与导入逻辑用到了。
 * 只在缺失时定义，新内核完全不受影响。
 */

type Compare<T> = (a: T, b: T) => number

const define = (name: string, value: unknown) => {
  Object.defineProperty(Array.prototype, name, {
    value,
    writable: true,
    configurable: true,
    enumerable: false,
  })
}

/** 把类数组读成新数组；空位按 undefined 处理，与原生 toSorted/toReversed 一致。 */
const copyOf = <T>(source: ArrayLike<T>): T[] => {
  const length = Number(source.length) || 0
  const copy: T[] = []
  for (let index = 0; index < length; index++) {
    copy.push(source[index])
  }
  return copy
}

const toRelativeIndex = (index: number, length: number) => {
  const value = Math.trunc(Number(index)) || 0
  return value < 0 ? Math.max(length + value, 0) : Math.min(value, length)
}

const installToSorted = () => {
  define('toSorted', function toSorted<T>(this: ArrayLike<T>, compare?: Compare<T>) {
    if (compare !== undefined && typeof compare !== 'function') {
      throw new TypeError('The comparison function must be either a function or undefined')
    }
    const copy = copyOf(this)
    return compare ? copy.sort(compare) : copy.sort()
  })
}

const installToReversed = () => {
  define('toReversed', function toReversed<T>(this: ArrayLike<T>) {
    return copyOf(this).reverse()
  })
}

const installToSpliced = () => {
  define(
    'toSpliced',
    function toSpliced<T>(this: ArrayLike<T>, start?: number, deleteCount?: number, ...items: T[]) {
      const copy = copyOf(this)
      const length = copy.length
      const begin = toRelativeIndex(start ?? 0, length)
      // 与原生一致：完全不带参数时一个都不删；只给 start 时删到末尾
      const given = arguments.length
      const remove =
        given === 0
          ? 0
          : given === 1
            ? length - begin
            : Math.min(Math.max(Math.trunc(deleteCount as number) || 0, 0), length - begin)
      copy.splice(begin, remove, ...items)
      return copy
    },
  )
}

const installWith = () => {
  define('with', function withValue<T>(this: ArrayLike<T>, index: number, value: T) {
    const copy = copyOf(this)
    const length = copy.length
    const position = Math.trunc(Number(index)) || 0
    const target = position < 0 ? length + position : position
    if (target < 0 || target >= length) {
      throw new RangeError('Invalid index')
    }
    copy[target] = value
    return copy
  })
}

export const installArrayPolyfills = () => {
  const installers: [string, () => void][] = [
    ['toSorted', installToSorted],
    ['toReversed', installToReversed],
    ['toSpliced', installToSpliced],
    ['with', installWith],
  ]
  for (const [name, install] of installers) {
    if (typeof (Array.prototype as unknown as Record<string, unknown>)[name] !== 'function') {
      install()
    }
  }
}

installArrayPolyfills()
