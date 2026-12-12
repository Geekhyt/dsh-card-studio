import { useRef, useState } from 'react'
import type { CardStudioMessages } from '../../shared/i18n.ts'
import type { BrandDefaultLabels } from '../../shared/schema.ts'

export function brandDefaultLabels(msg: CardStudioMessages): BrandDefaultLabels {
  return {
    name: msg.defaultBrandName,
    author: msg.defaultBrandAuthor,
    handle: msg.defaultBrandHandle,
    avatarText: msg.defaultBrandAvatarText,
  }
}

const EXPORT_ACTION_ERROR_RE =
  /^(?:[A-Z0-9_]+$|HTTP \d|Invalid |Unsupported |Missing |Internal )|not found$/

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (err instanceof Error && err.name === 'AbortError')
}

export function linkAbortSignal(signal?: AbortSignal) {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  return {
    controller,
    cleanup: () => signal?.removeEventListener('abort', onAbort),
  }
}

export function localizeExportError(raw: string, msg: CardStudioMessages): string {
  if (raw === 'READ_ONLY_WORKSPACE') return msg.readOnlyBanner
  if (raw === 'CLIPBOARD_UNSUPPORTED') return msg.exportCopyBlocked
  if (EXPORT_ACTION_ERROR_RE.test(raw)) {
    return msg.actionFailed
  }
  return raw
}

export function useBusyIds() {
  const [busyIds, setBusyIds] = useState<readonly string[]>([])
  const busySetRef = useRef<Set<string>>(new Set())

  const isBusy = (id: string) => busyIds.includes(id)

  const runWithBusyId = async <T>(id: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (busySetRef.current.has(id)) return undefined
    busySetRef.current.add(id)
    setBusyIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
    try {
      return await task()
    } finally {
      busySetRef.current.delete(id)
      setBusyIds((prev) => prev.filter((item) => item !== id))
    }
  }

  return { busyIds, isBusy, runWithBusyId } as const
}
