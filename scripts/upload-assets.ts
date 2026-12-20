/**
 * Prepare game art for the web client. Never commit source art or the output.
 *
 * Usage:
 *   ASSET_SOURCE=D:\projects\minis_game npm run upload-assets
 *
 * Trims the transparent padding, shrinks to WebP, and writes to .asset-cache (gitignored). The dev
 * server reads that folder directly; for production, copy it to the bucket's private art/ prefix
 * (see README, Art).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import sharp from 'sharp'

const SOURCE = process.env.ASSET_SOURCE || 'D:\\projects\\minis_game'
const OUT = join(process.cwd(), '.asset-cache')

interface Item {
  key: string
  src: string
  /** Longest side in pixels. */
  size: number
  trim?: boolean
}

/**
 * Finished, drawn art only; never the sculpt renders. Used for standees, cards, tokens and the cover.
 * Keyed by character id. When adding one, also add its face to FACE in apps/web/src/lib/art.ts.
 */
const CHARACTERS: Record<string, string> = {
  blaze: 'Blaze.png',
  eagle: 'eagle.png',
  'mountain-jack': 'Mountain Jack.png',
  wolffe: 'wolffe.png',
}

const ITEMS: Item[] = [
  ...Object.entries(CHARACTERS).map(([id, f]) => ({
    key: `characters/${id}.webp`, src: `character designs/final/transparent/${f}`, size: 1100, trim: true,
  })),
  { key: 'logo/space_background.webp', src: 'logo/space_background_v1.png', size: 1920 },
  { key: 'logo/card_back.webp', src: 'printables/cards/version_0_1/card_back.png', size: 700 },
]

async function main() {
  // Only clear what this script writes; anything else in the cache is left alone.
  for (const dir of ['characters', 'splash']) rmSync(join(OUT, dir), { recursive: true, force: true })

  const manifest: Record<string, { source: string; sha256: string; storagePath: string }> = {}
  let missing = 0
  for (const item of ITEMS) {
    const full = join(SOURCE, item.src)
    if (!existsSync(full)) {
      console.warn('skip missing', item.src)
      missing++
      continue
    }
    let img = sharp(readFileSync(full))
    if (item.trim) img = img.trim({ threshold: 8 })
    const buf = await img
      .resize({ width: item.size, height: item.size, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86, alphaQuality: 95 })
      .toBuffer()
    const dest = join(OUT, item.key)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, buf)
    const storagePath = `art/${item.key}`
    manifest[item.key] = {
      source: item.src,
      sha256: createHash('sha256').update(buf).digest('hex'),
      storagePath,
    }
    console.log('cached', storagePath, `(${Math.round(buf.length / 1024)} kB)`)
  }

  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`\nWrote ${Object.keys(manifest).length} files to ${OUT}${missing ? `, ${missing} missing` : ''}.`)
  console.log('The dev server uses them now. To publish them, see README, Art.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
