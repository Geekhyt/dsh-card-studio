import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const DSH_PRIMITIVES_VIRTUAL = '\0dsh-client-ui-primitives-stub'
const LOCAL_CSS_IMPORT_RE = /^@import\s+['"](\.[^'"]+\.css)['"]\s*;\s*$/

function expandLocalCssSync(filePath: string, seen = new Set<string>()): string {
  const abs = resolve(filePath)
  if (seen.has(abs)) return ''
  seen.add(abs)
  const raw = readFileSync(abs, 'utf8')
  const parts: string[] = []
  for (const line of raw.split('\n')) {
    const match = LOCAL_CSS_IMPORT_RE.exec(line.trim())
    if (match?.[1]) {
      parts.push(expandLocalCssSync(resolve(dirname(abs), match[1]), seen))
    } else {
      parts.push(line)
    }
  }
  return parts.join('\n')
}

function expandCssModulePartialsPlugin() {
  return {
    name: 'dsh-expand-css-module-partials',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const cleanId = id.split('?')[0] ?? id
      if (!cleanId.endsWith('.module.css') || !code.includes('@import')) return null
      return { code: expandLocalCssSync(cleanId), map: null }
    },
  }
}

const PRIMITIVES_STUB_CODE = `
import React from 'react';
export const Button = React.forwardRef(({ variant, size, icon, children, ...rest }, ref) =>
  React.createElement('button', { type: 'button', 'data-dsh-variant': variant, ref, ...rest }, icon, children),
);
export const Input = React.forwardRef(({ icon, className, ...props }, ref) =>
  React.createElement(
    'span',
    { className },
    icon ? React.createElement('span', null, icon) : null,
    React.createElement('input', { ref, ...props }),
  ),
);
export const Switch = ({ checked, onChange, label, disabled, className, title }) =>
  React.createElement('button', {
    type: 'button',
    role: 'switch',
    'aria-checked': checked,
    'aria-label': label,
    disabled,
    className,
    title,
    onClick: () => !disabled && onChange(!checked),
  });
export const SegmentedControl = ({ value, options, onChange, label, disabled, className }) =>
  React.createElement(
    'div',
    { role: 'tablist', 'aria-label': label, className },
    (options || []).map((opt) => {
      const selected = opt.value === value;
      return React.createElement(
        'button',
        {
          key: opt.value,
          type: 'button',
          role: 'tab',
          'aria-selected': selected,
          disabled: Boolean(disabled || opt.disabled),
          title: opt.title,
          onClick: () => {
            if (!selected) onChange(opt.value);
          },
        },
        opt.label,
      );
    }),
  );
export const SegmentedTabs = ({ value, items, onChange, label, disabled, className }) =>
  React.createElement(
    'div',
    { role: 'tablist', 'aria-label': label, className },
    (items || []).map((it) => {
      const selected = it.value === value;
      const isDisabled = Boolean(disabled || it.disabled);
      return React.createElement(
        'button',
        {
          key: it.value,
          type: 'button',
          role: 'tab',
          'aria-selected': selected,
          disabled: isDisabled,
          onClick: () => {
            if (!selected && !isDisabled) onChange(it.value);
          },
        },
        it.label,
      );
    }),
  );
export const Tag = ({ children, className, tone }) =>
  React.createElement('span', { className, 'data-tone': tone }, children);
export const Pill = ({ active, children, ...rest }) =>
  React.createElement('button', { type: 'button', 'aria-pressed': active, ...rest }, children);
export const Modal = ({ open, onClose, title, closeLabel, footer, children, className }) => {
  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKey = (ev) => {
      if (ev.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return React.createElement(
    'div',
    {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': title,
      className,
      onClick: (e) => {
        if (e.target === e.currentTarget) onClose?.();
      },
      onKeyDown: (e) => {
        if (e.key === 'Escape') onClose?.();
      },
    },
    title ? React.createElement('div', null, title) : null,
    closeLabel
      ? React.createElement('button', { type: 'button', 'aria-label': closeLabel, onClick: onClose })
      : null,
    children,
    footer,
  );
};
const mkIcon = () => ({ size = 14, className }) =>
  React.createElement('svg', { width: size, height: size, className, 'aria-hidden': 'true' });
export const IconBrowseOutlineRegular = mkIcon();
export const IconLayersOutlineRegular = mkIcon();
export const IconChevronDownOutlineRegular = mkIcon();
export const IconChevronLeftOutlineRegular = mkIcon();
export const IconChevronRightOutlineRegular = mkIcon();
export const IconChevronUpOutlineRegular = mkIcon();
export const IconChecklistOutlineRegular = mkIcon();
export const IconCopyOutlineRegular = mkIcon();
export const IconDownloadOutlineRegular = mkIcon();
export const IconDragHandleOutlineRegular = mkIcon();
export const IconFlatListOutlineRegular = mkIcon();
export const IconPanelLeftOutlineRegular = mkIcon();
export const IconQuestionOutlineRegular = mkIcon();
export const IconSettingsOutlineRegular = mkIcon();
export const IconPlusOutlineRegular = mkIcon();
export const IconSearchOutlineRegular = mkIcon();
export const IconTrashOutlineRegular = mkIcon();
export const IconRefreshOutlineRegular = mkIcon();
export const IconUploadOutlineRegular = mkIcon();
export const IconCloseOutlineRegular = mkIcon();
export const IconCheckOutlineRegular = mkIcon();
export const IconEditOutlineRegular = mkIcon();
export const IconSaveOutlineRegular = mkIcon();
export default {};
`

function dshHostPrimitivesStubPlugin() {
  return {
    name: 'dsh-host-primitives-test-stub',
    resolveId(source: string) {
      if (source === '@deepseek-ai/dsh-client-ui-primitives') return DSH_PRIMITIVES_VIRTUAL
      return null
    },
    load(id: string) {
      if (id === DSH_PRIMITIVES_VIRTUAL) return PRIMITIVES_STUB_CODE
      return null
    },
  }
}

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [expandCssModulePartialsPlugin()],
        test: {
          name: 'node',
          include: ['tests/**/*.spec.{ts,tsx}'],
          exclude: ['tests/**/*.dom.spec.{ts,tsx}'],
          environment: 'node',
        },
      },
      {
        plugins: [expandCssModulePartialsPlugin(), dshHostPrimitivesStubPlugin()],
        test: {
          name: 'dom',
          include: ['tests/**/*.dom.spec.{ts,tsx}'],
          environment: 'happy-dom',
        },
      },
    ],
  },
})
