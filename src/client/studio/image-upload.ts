import { cardApi } from '../api-client.ts'
import { getHostBridge } from '../studio-bus.ts'
import { loadHtmlImage, withCanvas2D } from './exporter.ts'

const ALLOWED_RASTER_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => resolve('')
    reader.readAsDataURL(file)
  })
}

async function compressDataUrl(
  rawDataUrl: string,
  mimeType: string,
  fileSize: number,
  maxEdge: number,
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return rawDataUrl
  if (mimeType === 'image/gif' && fileSize <= 1_500_000) return rawDataUrl
  try {
    const img = await loadHtmlImage(rawDataUrl, 1500)
    if (img === null || img.naturalWidth <= 0 || img.naturalHeight <= 0) return ''
    const longest = Math.max(img.naturalWidth, img.naturalHeight)
    const needsResize = longest > maxEdge
    const needsReencode = fileSize > 320_000
    if (!needsResize && !needsReencode) return rawDataUrl
    const ratio = needsResize ? maxEdge / longest : 1
    const targetW = Math.max(1, Math.round(img.naturalWidth * ratio))
    const targetH = Math.max(1, Math.round(img.naturalHeight * ratio))
    const encoded = await withCanvas2D(targetW, targetH, (ctx, canvas) => {
      ctx.drawImage(img, 0, 0, targetW, targetH)
      const webp = canvas.toDataURL('image/webp', 0.88)
      return webp.startsWith('data:image/webp')
        ? webp
        : canvas.toDataURL(mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.88)
    })
    if (!encoded || !ALLOWED_RASTER_DATA_RE.test(encoded)) return rawDataUrl
    return !needsResize && encoded.length >= rawDataUrl.length ? rawDataUrl : encoded
  } catch {
    return rawDataUrl
  }
}

export const isRasterImageFile = (f: File): boolean =>
  f.type.startsWith('image/') && f.type !== 'image/svg+xml'

export function filterImageFiles(files: FileList | readonly File[]): File[] {
  return [...files].filter((f) => f.type.startsWith('image/'))
}

export function extractClipboardImageFiles(dt: DataTransfer | null): File[] {
  if (!dt) return []
  const files: File[] = []
  for (const item of [...dt.items]) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return files.length === 0 ? filterImageFiles(dt.files) : files
}

export async function processAndUploadImage(
  file: File,
  options: {
    readonly maxEdge: number
    readonly readOnly?: boolean
    readonly workspaceDir?: string
  },
): Promise<string> {
  if (!isRasterImageFile(file)) return ''
  const rawDataUrl = await readFileAsDataUrl(file)
  if (!ALLOWED_RASTER_DATA_RE.test(rawDataUrl)) return ''
  const prepared = await compressDataUrl(rawDataUrl, file.type, file.size, options.maxEdge)
  if (!prepared) return ''
  if (options.readOnly) return prepared
  try {
    const uploaded = await cardApi.uploadAsset(
      prepared,
      options.workspaceDir ?? getHostBridge().getWorkspaceDir(),
    )
    if (uploaded?.urlPath) return uploaded.urlPath
    return ''
  } catch (err) {
    return err instanceof TypeError ||
      (err instanceof Error && err.message === 'READ_ONLY_WORKSPACE')
      ? prepared
      : ''
  }
}
