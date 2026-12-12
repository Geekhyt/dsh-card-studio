import { toTraditional } from './i18n.ts'
import type { TemplateId } from './schema.ts'

export interface TemplateSpec {
  readonly id: TemplateId
  readonly labelZh: string
  readonly labelTw: string
  readonly labelEn: string
}

export const TEMPLATES: readonly TemplateSpec[] =
  'note|便笺|Note;quote|金句|Quote;article|文章|Article;qa|问答|Q&A;list|清单|List;cover|封面|Cover;post|动态|Post'
    .split(';')
    .map((row) => {
      const [id, labelZh, labelEn] = row.split('|')
      return {
        id: id as TemplateId,
        labelZh: labelZh!,
        labelTw: toTraditional(labelZh!),
        labelEn: labelEn!,
      }
    })

export const TEMPLATE_MAP: ReadonlyMap<TemplateId, TemplateSpec> = new Map(
  TEMPLATES.map((t) => [t.id, t]),
)
