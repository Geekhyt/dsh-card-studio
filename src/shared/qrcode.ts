import { memoSet } from './constants.ts'

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)

let gfVal = 1
for (let i = 0; i < 255; i += 1) {
  GF_EXP[i] = gfVal
  GF_LOG[gfVal] = i
  gfVal <<= 1
  if (gfVal & 0x100) gfVal ^= 0x11d
}
for (let i = 255; i < 512; i += 1) {
  GF_EXP[i] = GF_EXP[i - 255]!
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]!
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount)
  const buf = new Uint8Array(data.length + ecCount)
  buf.set(data)
  for (let i = 0; i < data.length; i += 1) {
    const coef = buf[i]!
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j += 1) {
        buf[i + j] = (buf[i + j]! ^ gfMul(gen[j]!, coef)) & 0xff
      }
    }
  }
  return buf.slice(data.length)
}

type VersionRow = readonly [
  version: number,
  ecPerBlock: number,
  blocksGroup1: number,
  dataPerBlock1: number,
  blocksGroup2: number,
  dataPerBlock2: number,
]

const VERSIONS_M: readonly VersionRow[] = [
  [1, 10, 1, 16, 0, 0],
  [2, 16, 1, 28, 0, 0],
  [3, 26, 1, 44, 0, 0],
  [4, 18, 2, 32, 0, 0],
  [5, 24, 2, 43, 0, 0],
  [6, 16, 4, 27, 0, 0],
  [7, 18, 4, 31, 0, 0],
  [8, 22, 2, 38, 2, 39],
  [9, 22, 3, 36, 2, 37],
  [10, 26, 4, 43, 1, 44],
]

function totalDataCodewords(spec: VersionRow): number {
  return spec[2] * spec[3] + spec[4] * spec[5]
}

function chooseVersion(byteLen: number): VersionRow {
  for (const spec of VERSIONS_M) {
    const cap = totalDataCodewords(spec)
    const maxBytes = Math.floor((cap * 8 - 4 - (spec[0] <= 9 ? 8 : 16)) / 8)
    if (byteLen <= maxBytes) return spec
  }
  return VERSIONS_M[VERSIONS_M.length - 1]!
}

function truncateUtf8Bytes(bytes: Uint8Array, maxBytes: number): Uint8Array {
  if (bytes.length <= maxBytes) return bytes
  if (maxBytes <= 0) return bytes.slice(0, 0)
  let start = maxBytes - 1
  while (start > 0 && (bytes[start]! & 0xc0) === 0x80) {
    start -= 1
  }
  const lead = bytes[start]!
  const seqLen = lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  return bytes.slice(0, start + seqLen <= maxBytes ? maxBytes : start)
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionRow): Uint8Array {
  const totalData = totalDataCodewords(spec)
  const countBits = spec[0] <= 9 ? 8 : 16
  const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8)
  const payload = truncateUtf8Bytes(bytes, maxBytes)

  const out = new Uint8Array(totalData)
  let outIdx = 0
  let acc = 0
  let accBits = 0
  const pushBits = (val: number, len: number) => {
    acc = (acc << len) | val
    accBits += len
    while (accBits >= 8) {
      accBits -= 8
      out[outIdx++] = (acc >>> accBits) & 0xff
    }
  }

  pushBits(0b0100, 4)
  pushBits(payload.length, countBits)
  for (const b of payload) pushBits(b, 8)
  pushBits(0, Math.min(4, totalData * 8 - (outIdx * 8 + accBits)))
  if (accBits > 0) pushBits(0, 8 - accBits)

  let padToggle = true
  while (outIdx < totalData) {
    out[outIdx++] = padToggle ? 0xec : 0x11
    padToggle = !padToggle
  }
  return out
}

function interleaveCodewords(data: Uint8Array, spec: VersionRow): Uint8Array {
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  const ecPerBlock = spec[1]
  let offset = 0

  for (const [count, len] of [
    [spec[2], spec[3]],
    [spec[4], spec[5]],
  ] as const) {
    for (let i = 0; i < count; i += 1) {
      const blk = data.slice(offset, offset + len)
      offset += len
      dataBlocks.push(blk)
      ecBlocks.push(rsRemainder(blk, ecPerBlock))
    }
  }

  const out: number[] = []
  const maxDataLen = Math.max(spec[3], spec[5])
  for (const [blocks, limit] of [
    [dataBlocks, maxDataLen],
    [ecBlocks, ecPerBlock],
  ] as const) {
    for (let i = 0; i < limit; i += 1) {
      for (const blk of blocks) {
        if (i < blk.length) out.push(blk[i]!)
      }
    }
  }
  return new Uint8Array(out)
}

function bchEncode(val: number, shift: number, top: number, poly: number): number {
  let rem = val << shift
  for (let i = top; i >= shift; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - shift)
  }
  return (val << shift) | rem
}

function buildMatrix(
  spec: VersionRow,
  codewords: Uint8Array,
): { readonly size: number; readonly modules: Uint8Array } {
  const version = spec[0]
  const size = version * 4 + 17
  const modules = new Uint8Array(size * size)
  const isFunc = new Uint8Array(size * size)

  const setFunc = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const idx = y * size + x
    modules[idx] = dark ? 1 : 0
    isFunc[idx] = 1
  }

  const drawSquare = (cx: number, cy: number, radius: number, lightDist: number) => {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy))
        setFunc(cx + dx, cy + dy, dist !== lightDist && dist !== 4)
      }
    }
  }

  drawSquare(3, 3, 4, 2)
  drawSquare(size - 4, 3, 4, 2)
  drawSquare(3, size - 4, 4, 2)

  for (let i = 0; i < size; i += 1) {
    if (!isFunc[6 * size + i]) setFunc(i, 6, i % 2 === 0)
    if (!isFunc[i * size + 6]) setFunc(6, i, i % 2 === 0)
  }

  const end = size - 7
  const centers = version === 1 ? [] : version < 7 ? [6, end] : [6, (6 + end) >> 1, end]
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue
      }
      drawSquare(centers[i]!, centers[j]!, 2, 1)
    }
  }

  const forFormatCells = (fn: (x: number, y: number, idx: number) => void) => {
    for (let i = 0; i < 15; i += 1) {
      fn(i < 8 ? 8 : i === 8 ? 7 : 14 - i, i <= 5 ? i : i === 6 ? 7 : 8, i)
      fn(i < 8 ? size - 1 - i : 8, i < 8 ? 8 : size - 15 + i, i)
    }
  }

  forFormatCells((x, y) => setFunc(x, y, false))
  setFunc(8, size - 8, true)

  if (version >= 7) {
    const vbits = bchEncode(version, 12, 17, 0x1f25)
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vbits >>> i) & 1) === 1
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      setFunc(a, b, bit)
      setFunc(b, a, bit)
    }
  }

  let bitIdx = 0
  let upward = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert
      for (let j = 0; j < 2; j += 1) {
        const x = right - j
        if (isFunc[y * size + x]) continue
        let dark = false
        if (bitIdx < codewords.length * 8) {
          const byte = codewords[bitIdx >>> 3]!
          dark = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1
        }
        modules[y * size + x] = dark ? 1 : 0
        bitIdx += 1
      }
    }
    upward = !upward
  }

  const maskCond = (mask: number, x: number, y: number): boolean => {
    switch (mask) {
      case 0:
        return (x + y) % 2 === 0
      case 1:
        return y % 2 === 0
      case 2:
        return x % 3 === 0
      case 3:
        return (x + y) % 3 === 0
      case 4:
        return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0
      case 5:
        return ((x * y) % 2) + ((x * y) % 3) === 0
      case 6:
        return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0
      default:
        return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
    }
  }

  const applyFormat = (grid: Uint8Array, mask: number) => {
    const bits = bchEncode(mask & 7, 10, 14, 0x537) ^ 0x5412
    forFormatCells((x, y, idx) => {
      grid[y * size + x] = (bits >>> idx) & 1
    })
    grid[(size - 8) * size + 8] = 1
  }

  const penaltyScore = (grid: Uint8Array): number => {
    let score = 0
    for (let axis = 0; axis < 2; axis += 1) {
      for (let a = 0; a < size; a += 1) {
        let runColor = grid[axis === 0 ? a * size : a]!
        let runLen = 1
        for (let b = 1; b < size; b += 1) {
          const c = grid[axis === 0 ? a * size + b : b * size + a]!
          if (c === runColor) {
            runLen += 1
            if (runLen === 5) score += 3
            else if (runLen > 5) score += 1
          } else {
            runColor = c
            runLen = 1
          }
        }
      }
    }
    for (let y = 0; y < size - 1; y += 1) {
      for (let x = 0; x < size - 1; x += 1) {
        const c = grid[y * size + x]!
        if (
          c === grid[y * size + x + 1] &&
          c === grid[(y + 1) * size + x] &&
          c === grid[(y + 1) * size + x + 1]
        ) {
          score += 3
        }
      }
    }
    return score
  }

  let bestScore = Number.POSITIVE_INFINITY
  let bestGrid = modules

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(modules)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!isFunc[y * size + x] && maskCond(mask, x, y)) {
          candidate[y * size + x] ^= 1
        }
      }
    }
    applyFormat(candidate, mask)
    const score = penaltyScore(candidate)
    if (score < bestScore) {
      bestScore = score
      bestGrid = candidate
    }
  }

  return { size, modules: bestGrid }
}

export interface QrMatrix {
  readonly version: number
  readonly size: number
  readonly modules: Uint8Array
}

const QR_MATRIX_CACHE = new Map<string, QrMatrix>()
const QR_SVG_CACHE = new WeakMap<
  QrMatrix,
  Map<number, { readonly viewBox: string; readonly path: string }>
>()
const MAX_QR_CACHE = 32

export function generateQrMatrix(text: string): QrMatrix {
  const key = text || 'https://deepseek.com'
  const cached = QR_MATRIX_CACHE.get(key)
  if (cached) return cached
  const bytes = new TextEncoder().encode(key)
  const spec = chooseVersion(bytes.length)
  const data = encodeDataCodewords(bytes, spec)
  const interleaved = interleaveCodewords(data, spec)
  const { size, modules } = buildMatrix(spec, interleaved)
  const result: QrMatrix = { version: spec[0], size, modules }
  return memoSet(QR_MATRIX_CACHE, key, result, MAX_QR_CACHE)
}

export function qrMatrixToSvgPath(
  matrix: QrMatrix,
  quietZone = 2,
): {
  readonly viewBox: string
  readonly path: string
} {
  let byZone = QR_SVG_CACHE.get(matrix)
  const cached = byZone?.get(quietZone)
  if (cached) return cached
  const dim = matrix.size + quietZone * 2
  const parts: string[] = []
  for (let y = 0; y < matrix.size; y += 1) {
    let x = 0
    while (x < matrix.size) {
      if (matrix.modules[y * matrix.size + x] === 1) {
        let run = 1
        while (x + run < matrix.size && matrix.modules[y * matrix.size + x + run] === 1) {
          run += 1
        }
        parts.push(`M${x + quietZone},${y + quietZone}h${run}v1h-${run}z`)
        x += run
      } else {
        x += 1
      }
    }
  }
  const result = { viewBox: `0 0 ${dim} ${dim}`, path: parts.join('') }
  if (!byZone) {
    byZone = new Map()
    QR_SVG_CACHE.set(matrix, byZone)
  }
  byZone.set(quietZone, result)
  return result
}
