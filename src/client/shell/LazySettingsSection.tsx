import { memo, useSyncExternalStore } from 'react'
import {
  getStudioChunkServerSnapshot,
  getStudioChunkSnapshot,
  retryStudioChunk,
  subscribeStudioChunk,
} from '../chunk-loader.ts'
import { useShellMessages } from '../locale.ts'
import css from './Shell.module.css'

export const LazySettingsSection = memo(function LazySettingsSection() {
  const msg = useShellMessages()
  const snap = useSyncExternalStore(
    subscribeStudioChunk,
    getStudioChunkSnapshot,
    getStudioChunkServerSnapshot,
  )

  if (snap.chunk) {
    const SettingsSection = snap.chunk.EmbeddedSettingsSection
    return <SettingsSection />
  }

  if (snap.error !== null) {
    return (
      <div role="alert" className={css.shellStateBox}>
        <div>{msg.loadFailed}</div>
        <button type="button" className={css.shellRetryBtn} onClick={retryStudioChunk}>
          {msg.retry}
        </button>
      </div>
    )
  }

  return (
    <div role="status" aria-live="polite" className={css.shellStateBox}>
      <div>{msg.loadingStudio}</div>
    </div>
  )
})
