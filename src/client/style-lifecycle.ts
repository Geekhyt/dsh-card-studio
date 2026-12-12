import { PLUGIN_ID } from '../shared/shell-meta.ts'

export interface PluginCssRegistry {
  mounted: boolean
  sheets: Map<string, string>
}

export function getPluginCssRegistry(pluginId = PLUGIN_ID): PluginCssRegistry {
  const key = `__dshPluginCss__:${pluginId}`
  const bag = globalThis as unknown as Record<string, PluginCssRegistry | undefined>
  let reg = bag[key]
  if (!reg) {
    reg = { mounted: true, sheets: new Map() }
    bag[key] = reg
  }
  return reg
}

export function mountPluginCssSheets(pluginId = PLUGIN_ID): void {
  const reg = getPluginCssRegistry(pluginId)
  reg.mounted = true
  if (typeof document === 'undefined' || !document.head) return
  for (const [tagId, css] of reg.sheets.entries()) {
    const existing = document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`)
    if (existing === null) {
      const tag = document.createElement('style')
      tag.dataset.plugin = pluginId
      tag.dataset.pluginCss = tagId
      tag.textContent = css
      document.head.appendChild(tag)
    } else if (existing.textContent !== css) {
      existing.textContent = css
    }
  }
}

export function unmountPluginCssSheets(pluginId = PLUGIN_ID): void {
  const reg = getPluginCssRegistry(pluginId)
  reg.mounted = false
  if (typeof document === 'undefined') return
  for (const node of document.querySelectorAll(`style[data-plugin=${JSON.stringify(pluginId)}]`)) {
    node.remove()
  }
}
