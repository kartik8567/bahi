// Draws the Bahi mark (a ledger page on a dark tile) and writes every icon file in public/.
// No dependencies: shapes are tested per pixel with supersampling, and PNG/ICO are encoded by hand.
// The same geometry and colours are in public/logo.svg; change both together.
// Run: npm run icons

import { writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')

const TILE = [0x0f, 0x17, 0x2a]   // slate tile, the app's dark ink
const PAGE = [0xf8, 0xfa, 0xfc]   // near-white page
const BLUE = [0x33, 0x8c, 0xed]   // the dashboard's first chart colour

const roundRect = (x, y, x0, y0, w, h, r) => {
  if (x < x0 || x > x0 + w || y < y0 || y > y0 + h) return false
  const cx = Math.min(Math.max(x, x0 + r), x0 + w - r)
  const cy = Math.min(Math.max(y, y0 + r), y0 + h - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

// The page: a 240 x 260 sheet with the top-right and bottom-left corners rounded.
const page = (x, y) => {
  if (x < 136 || x > 376 || y < 132 || y > 392) return false
  if (x > 312 && y < 196) return (x - 312) ** 2 + (y - 196) ** 2 <= 64 * 64
  if (x < 200 && y > 328) return (x - 200) ** 2 + (y - 328) ** 2 <= 64 * 64
  return true
}

// Colour of one point in the 512 x 512 design, or null where the corner is cut away.
const sample = (x, y, radius) => {
  if (!roundRect(x, y, 0, 0, 512, 512, radius)) return null
  if (page(x, y)) {
    if (roundRect(x, y, 184, 186, 136, 20, 10)) return TILE
    if (roundRect(x, y, 184, 232, 100, 20, 10)) return TILE
    if (roundRect(x, y, 184, 278, 120, 20, 10)) return BLUE
    return PAGE
  }
  return TILE
}

const render = (size, radius) => {
  const SS = 6, px = Buffer.alloc(size * size * 4), k = 512 / size
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, a = 0
    for (let sj = 0; sj < SS; sj++) for (let si = 0; si < SS; si++) {
      const c = sample((i + (si + .5) / SS) * k, (j + (sj + .5) / SS) * k, radius)
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++ }
    }
    const o = (j * size + i) * 4
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a) }
    px[o + 3] = Math.round(a * 255 / (SS * SS))
  }
  return px
}

const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1')
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, tail])
}

const png = (size, radius) => {
  const px = render(size, radius), raw = Buffer.alloc(size * (size * 4 + 1))
  for (let j = 0; j < size; j++) px.copy(raw, j * (size * 4 + 1) + 1, j * size * 4, (j + 1) * size * 4)
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

const ico = (size, radius) => {
  const img = png(size, radius), head = Buffer.alloc(22)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4)
  head[6] = size; head[7] = size; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12)
  head.writeUInt32LE(img.length, 14); head.writeUInt32LE(22, 18)
  return Buffer.concat([head, img])
}

const ROUND = 112   // corner radius of the tile in the 512 design
const files = {
  'pwa-64x64.png': png(64, ROUND),
  'pwa-192x192.png': png(192, ROUND),
  'pwa-512x512.png': png(512, ROUND),
  'maskable-icon-512x512.png': png(512, 0),      // full square: the launcher cuts its own shape
  'apple-touch-icon-180x180.png': png(180, 0),   // full square: iOS rounds it and fills gaps with black
  'favicon.ico': ico(48, ROUND),
}
for (const [name, buf] of Object.entries(files)) { writeFileSync(join(OUT, name), buf); console.log(name, buf.length + ' bytes') }
