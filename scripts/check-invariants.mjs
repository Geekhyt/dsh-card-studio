#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const IGNORED_DIRS = new Set(['node_modules', 'lib', 'dist', '.git', '.dsh-dev'])

const SHELL_FILES = new Set([
  'src/client/index.ts',
  'src/client/chunk-loader.ts',
  'src/client/locale.ts',
  'src/client/theme.ts',
  'src/client/studio-bus.ts',
  'src/client/style-lifecycle.ts',
  'src/client/notify.ts',
  'src/client/i18n.ts',
])

const REQUIRED_LOCALE_FILES = ['en.json', 'zh-CN.json', 'zh-TW.json', 'zh.json']
const PURE_FORBIDDEN_PACKAGES = new Set(['react', 'react-dom'])
const PURE_FORBIDDEN_GLOBALS = new Set(['window', 'document', 'localStorage', 'sessionStorage'])
const PURE_STORAGE_GLOBALS = new Set(['localStorage', 'sessionStorage'])
const GLOBAL_ROOT_NAMES = new Set(['window', 'globalThis', 'self'])
const LOCAL_CSS_IMPORT_RE = /^@import\s+['"](\.[^'"]+\.css)['"]\s*;\s*$/
const MEDIA_WIDTH_RE = /\b(?:max|min)-width\b|\bwidth\s*[<>]=?/i

function getScriptKind(filePath) {
  const ext = extname(filePath)
  if (ext === '.tsx') return ts.ScriptKind.TSX
  if (ext === '.ts' || ext === '.mts' || ext === '.cts') return ts.ScriptKind.TS
  return ts.ScriptKind.JS
}

function collectFiles(rootDir, subDir, filterFn) {
  const start = join(rootDir, subDir)
  if (!existsSync(start)) return []
  const out = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (filterFn(full)) {
        out.push(full)
      }
    }
  }
  walk(start)
  return out.sort()
}

function lineOf(sf, pos) {
  return sf.getLineAndCharacterOfPosition(pos).line + 1
}

function normalizeRel(rootDir, absPath) {
  return relative(rootDir, absPath).replace(/\\/g, '/')
}

function unwrapExpression(expr) {
  let cur = expr
  while (cur) {
    if (
      ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isSatisfiesExpression(cur) ||
      ts.isNonNullExpression(cur) ||
      ts.isTypeAssertionExpression(cur)
    ) {
      cur = cur.expression
      continue
    }
    break
  }
  return cur
}

function isGlobalRoot(expr) {
  const inner = unwrapExpression(expr)
  return ts.isIdentifier(inner) && GLOBAL_ROOT_NAMES.has(inner.text)
}

function isFreeIdentifierRead(node) {
  const parent = node.parent
  if (!parent) return false
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return false
  }
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent)) &&
    parent.name === node
  ) {
    return false
  }
  if (ts.isBindingElement(parent) && parent.propertyName === node) {
    return false
  }
  if (
    (ts.isImportSpecifier(parent) ||
      ts.isExportSpecifier(parent) ||
      ts.isImportClause(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isBindingElement(parent) ||
      ts.isParameter(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isEnumMember(parent) ||
      ts.isTypeReferenceNode(parent) ||
      ts.isTypeQueryNode(parent) ||
      ts.isQualifiedName(parent) ||
      ts.isLabeledStatement(parent) ||
      ts.isJsxAttribute(parent)) &&
    parent.name === node
  ) {
    return false
  }
  if (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent)) {
    return false
  }
  let cur = parent
  while (cur) {
    if (ts.isTypeNode(cur) || ts.isInterfaceDeclaration(cur) || ts.isTypeAliasDeclaration(cur)) {
      return false
    }
    cur = cur.parent
  }
  return true
}

function hasValueImportBinding(importDecl) {
  const clause = importDecl.importClause
  if (!clause) return true
  if (clause.isTypeOnly) return false
  if (clause.name) return true
  const bindings = clause.namedBindings
  if (!bindings) return false
  if (ts.isNamespaceImport(bindings)) return true
  return bindings.elements.some((el) => !el.isTypeOnly)
}

function hasValueExportBinding(exportDecl) {
  if (exportDecl.isTypeOnly) return false
  const clause = exportDecl.exportClause
  if (!clause) return true
  if (ts.isNamespaceExport(clause)) return true
  return clause.elements.some((el) => !el.isTypeOnly)
}

function isPackageMatch(specifier, blockedSet) {
  if (blockedSet.has(specifier)) return true
  for (const pkg of blockedSet) {
    if (specifier.startsWith(`${pkg}/`)) return true
  }
  return false
}

function getPropertyAccessKey(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return node.argumentExpression.text
  }
  return null
}

function isEvalCallee(expr) {
  const inner = unwrapExpression(expr)
  if (ts.isIdentifier(inner) && inner.text === 'eval') return true
  if (
    ts.isBinaryExpression(inner) &&
    inner.operatorToken.kind === ts.SyntaxKind.CommaToken &&
    isEvalCallee(inner.right)
  ) {
    return true
  }
  const key = getPropertyAccessKey(inner)
  if (
    key === 'eval' &&
    (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner))
  ) {
    return isGlobalRoot(inner.expression)
  }
  return false
}

function isFunctionConstructorExpr(expr) {
  const inner = unwrapExpression(expr)
  if (ts.isIdentifier(inner) && inner.text === 'Function') return true
  if (
    ts.isBinaryExpression(inner) &&
    inner.operatorToken.kind === ts.SyntaxKind.CommaToken &&
    isFunctionConstructorExpr(inner.right)
  ) {
    return true
  }
  const key = getPropertyAccessKey(inner)
  if (
    key === 'Function' &&
    (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner))
  ) {
    return isGlobalRoot(inner.expression)
  }
  return false
}

function isDocumentTarget(expr) {
  const target = unwrapExpression(expr)
  if (ts.isIdentifier(target) && target.text === 'document') return true
  if (
    (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) &&
    getPropertyAccessKey(target) === 'document' &&
    isGlobalRoot(target.expression)
  ) {
    return true
  }
  return false
}

export function checkSourceInvariants(source, relPath) {
  const violations = []
  const sf = ts.createSourceFile(
    relPath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(relPath),
  )

  const isShell = relPath.startsWith('src/client/shell/') || SHELL_FILES.has(relPath)
  const isPureShared = relPath.startsWith('src/shared/')
  const isStudioUiTsx =
    relPath.startsWith('src/client/studio/') &&
    relPath.endsWith('.tsx') &&
    relPath !== 'src/client/studio/ui-kit.tsx'
  const allowEffectHook = relPath === 'src/client/dom-hooks.ts'

  const report = (rule, node, message) => {
    violations.push({
      rule,
      file: relPath,
      line: lineOf(sf, node.getStart(sf)),
      message,
    })
  }

  const checkRuntimeSpecifier = (spec, node, verb) => {
    if (spec === 'react-aria-components' || spec.startsWith('react-aria-components/')) {
      report(
        'no-react-aria',
        node,
        `react-aria-components is banned in src/; do not ${verb} "${spec}".`,
      )
    }

    if (isPureShared && isPackageMatch(spec, PURE_FORBIDDEN_PACKAGES)) {
      report(
        'pure-shared-boundary',
        node,
        `Pure shared module "${relPath}" must not ${verb} "${spec}".`,
      )
    }

    if (isShell) {
      if (/(?:^|\/)studio(?:\/|$)/.test(spec)) {
        report(
          'shell-studio-boundary',
          node,
          `Cold-boot shell "${relPath}" must not ${verb} studio module "${spec}"; use chunk-loader or "import type".`,
        )
      }
      if (/(?:^|\/)api-client(?:\.(?:ts|tsx|js|mjs|cjs))?$/.test(spec)) {
        report(
          'shell-api-client-boundary',
          node,
          `Cold-boot shell "${relPath}" must not ${verb} api-client "${spec}"; use chunk-loader or "import type".`,
        )
      }
      if (spec === 'zod' || spec.startsWith('zod/')) {
        report(
          'shell-zod-boundary',
          node,
          `Cold-boot shell "${relPath}" must not ${verb} "${spec}"; keep zod out of lib/client.js.`,
        )
      }
    }
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text
      const hasVal = hasValueImportBinding(node)

      if (hasVal) {
        checkRuntimeSpecifier(spec, node, 'import')
      }

      if (node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
        for (const el of node.importClause.namedBindings.elements) {
          const orig = el.propertyName?.text ?? el.name.text
          if (
            !allowEffectHook &&
            spec === 'react' &&
            (orig === 'useEffect' || orig === 'useLayoutEffect')
          ) {
            report(
              'no-use-effect-outside-dom-hooks',
              el,
              `Importing "${orig}" is restricted strictly to src/client/dom-hooks.ts.`,
            )
          }
          if (orig === 'useMountTask' || el.name.text === 'useMountTask') {
            report(
              'no-use-mount-task',
              el,
              'useMountTask is removed; use useAbortableLoad or useSyncExternalStore.',
            )
          }
        }
      }
    }

    if (ts.isExportDeclaration(node)) {
      const hasVal = hasValueExportBinding(node)
      const spec =
        node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null

      if (spec !== null && hasVal) {
        checkRuntimeSpecifier(spec, node, 're-export')
      }

      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          const orig = el.propertyName?.text ?? el.name.text
          if (
            !allowEffectHook &&
            spec === 'react' &&
            (orig === 'useEffect' || orig === 'useLayoutEffect')
          ) {
            report(
              'no-use-effect-outside-dom-hooks',
              el,
              `Re-exporting "${orig}" is restricted strictly to src/client/dom-hooks.ts.`,
            )
          }
          if (orig === 'useMountTask' || el.name.text === 'useMountTask') {
            report(
              'no-use-mount-task',
              el,
              'useMountTask is removed; use useAbortableLoad or useSyncExternalStore.',
            )
          }
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const expr = node.expression
      if (
        expr.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        checkRuntimeSpecifier(node.arguments[0].text, node, 'dynamically import')
      }

      if (
        ts.isIdentifier(expr) &&
        expr.text === 'require' &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        checkRuntimeSpecifier(node.arguments[0].text, node, 'require')
      }

      if (!allowEffectHook) {
        const key = getPropertyAccessKey(expr)
        if (
          (ts.isIdentifier(expr) &&
            (expr.text === 'useEffect' || expr.text === 'useLayoutEffect')) ||
          key === 'useEffect' ||
          key === 'useLayoutEffect'
        ) {
          report(
            'no-use-effect-outside-dom-hooks',
            node,
            'Calling useEffect/useLayoutEffect is restricted strictly to src/client/dom-hooks.ts.',
          )
        }
      }

      if (
        (ts.isIdentifier(expr) && expr.text === 'useMountTask') ||
        getPropertyAccessKey(expr) === 'useMountTask'
      ) {
        report(
          'no-use-mount-task',
          node,
          'useMountTask is removed; use useAbortableLoad or useSyncExternalStore.',
        )
      }

      if (isEvalCallee(expr)) {
        report('light-dom-only', node, 'Direct or indirect eval() is forbidden.')
      }

      if (isFunctionConstructorExpr(expr)) {
        report('light-dom-only', node, 'Dynamic Function() is forbidden.')
      }

      const callKey = getPropertyAccessKey(expr)
      if (callKey === 'attachShadow' || (ts.isIdentifier(expr) && expr.text === 'attachShadow')) {
        report('light-dom-only', node, 'Shadow DOM attachShadow() is forbidden; use Light DOM.')
      }

      if (callKey === 'insertAdjacentHTML') {
        report('light-dom-only', node, 'insertAdjacentHTML() is forbidden.')
      }

      if (
        (callKey === 'write' || callKey === 'writeln') &&
        (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr))
      ) {
        if (isDocumentTarget(expr.expression)) {
          report('light-dom-only', node, `document.${callKey}() is forbidden.`)
        }
      }

      if (
        callKey === 'createElement' &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        node.arguments[0].text.toLowerCase() === 'iframe'
      ) {
        report('light-dom-only', node, 'Creating <iframe> elements is forbidden; use Light DOM.')
      }
    }

    if (ts.isNewExpression(node) && isFunctionConstructorExpr(node.expression)) {
      report('light-dom-only', node, 'Dynamic new Function() is forbidden.')
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken)
    ) {
      const left = unwrapExpression(node.left)
      const sinkKey = getPropertyAccessKey(left)
      if (sinkKey === 'innerHTML' || sinkKey === 'outerHTML') {
        report('light-dom-only', node, `Direct assignment to .${sinkKey} is forbidden.`)
      }
    }

    if (
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'dangerouslySetInnerHTML'
    ) {
      report('light-dom-only', node, 'dangerouslySetInnerHTML is forbidden.')
    }

    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      ((ts.isIdentifier(node.name) && node.name.text === 'dangerouslySetInnerHTML') ||
        (ts.isStringLiteral(node.name) && node.name.text === 'dangerouslySetInnerHTML'))
    ) {
      report('light-dom-only', node, 'dangerouslySetInnerHTML is forbidden.')
    }

    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName)
    ) {
      const tag = node.tagName.text
      if (tag.toLowerCase() === 'iframe') {
        report('light-dom-only', node, '<iframe> is forbidden; render Light DOM only.')
      }
      if (isStudioUiTsx && tag === 'select') {
        report(
          'studio-ui-kit-select',
          node,
          `${relPath} renders raw <select>; use selectBox from ui-kit.tsx.`,
        )
      }
      if (isStudioUiTsx && tag === 'header') {
        report(
          'studio-ui-kit-topbar',
          node,
          `${relPath} renders raw <header>; use StudioTopBar from ui-kit.tsx.`,
        )
      }
    }

    if (
      !allowEffectHook &&
      ts.isBindingElement(node) &&
      node.parent &&
      ts.isObjectBindingPattern(node.parent)
    ) {
      const propName =
        node.propertyName && ts.isIdentifier(node.propertyName)
          ? node.propertyName.text
          : ts.isIdentifier(node.name)
            ? node.name.text
            : ''
      if (propName === 'useEffect' || propName === 'useLayoutEffect') {
        report(
          'no-use-effect-outside-dom-hooks',
          node,
          `Destructuring "${propName}" is restricted strictly to src/client/dom-hooks.ts.`,
        )
      }
    }

    if (
      (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'useMountTask'
    ) {
      report(
        'no-use-mount-task',
        node,
        'useMountTask is removed; use useAbortableLoad or useSyncExternalStore.',
      )
    }

    if (
      ts.isIdentifier(node) &&
      node.text === 'useMountTask' &&
      isFreeIdentifierRead(node) &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node)
    ) {
      report(
        'no-use-mount-task',
        node,
        'useMountTask is removed; use useAbortableLoad or useSyncExternalStore.',
      )
    }

    if (isPureShared) {
      if (
        ts.isIdentifier(node) &&
        PURE_FORBIDDEN_GLOBALS.has(node.text) &&
        isFreeIdentifierRead(node)
      ) {
        report(
          'pure-shared-boundary',
          node,
          `Pure shared module "${relPath}" must not reference browser global "${node.text}".`,
        )
      } else if (
        ts.isPropertyAccessExpression(node) &&
        PURE_FORBIDDEN_GLOBALS.has(node.name.text) &&
        isGlobalRoot(node.expression) &&
        !(
          ts.isIdentifier(unwrapExpression(node.expression)) &&
          unwrapExpression(node.expression).text === 'window'
        )
      ) {
        report(
          'pure-shared-boundary',
          node,
          `Pure shared module "${relPath}" must not access "${node.name.text}" via global object.`,
        )
      } else if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        (PURE_STORAGE_GLOBALS.has(node.argumentExpression.text) ||
          (PURE_FORBIDDEN_GLOBALS.has(node.argumentExpression.text) &&
            isGlobalRoot(node.expression) &&
            !(
              ts.isIdentifier(unwrapExpression(node.expression)) &&
              unwrapExpression(node.expression).text === 'window'
            )))
      ) {
        report(
          'pure-shared-boundary',
          node,
          `Pure shared module "${relPath}" must not access "${node.argumentExpression.text}" via bracket notation.`,
        )
      } else if (
        ts.isBindingElement(node) &&
        node.parent &&
        ts.isObjectBindingPattern(node.parent)
      ) {
        const propName =
          node.propertyName && ts.isIdentifier(node.propertyName)
            ? node.propertyName.text
            : ts.isIdentifier(node.name)
              ? node.name.text
              : ''
        const owner = node.parent.parent
        const fromGlobalRoot =
          owner &&
          ts.isVariableDeclaration(owner) &&
          owner.initializer != null &&
          isGlobalRoot(owner.initializer)
        if (
          PURE_STORAGE_GLOBALS.has(propName) ||
          (fromGlobalRoot && PURE_FORBIDDEN_GLOBALS.has(propName))
        ) {
          report(
            'pure-shared-boundary',
            node,
            `Pure shared module "${relPath}" must not destructure "${propName}".`,
          )
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)
  return violations
}

function splitCssTopLevel(input, delimiter) {
  const parts = []
  let start = 0
  let paren = 0
  let bracket = 0
  let quote = ''
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (quote) {
      if (ch === '\\') {
        i += 1
      } else if (ch === quote) {
        quote = ''
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(') {
      paren += 1
    } else if (ch === ')') {
      paren = Math.max(0, paren - 1)
    } else if (ch === '[') {
      bracket += 1
    } else if (ch === ']') {
      bracket = Math.max(0, bracket - 1)
    } else if (ch === delimiter && paren === 0 && bracket === 0) {
      parts.push(input.slice(start, i))
      start = i + 1
    }
  }
  parts.push(input.slice(start))
  return parts
}

function stripCssCommentsAndStrings(input) {
  let out = ''
  let i = 0
  const len = input.length
  while (i < len) {
    const ch = input[i]
    if (ch === '"' || ch === "'") {
      const quote = ch
      out += ' '
      i += 1
      while (i < len) {
        if (input[i] === '\\' && i + 1 < len) {
          out += '  '
          i += 2
          continue
        }
        const cur = input[i]
        out += cur === '\n' ? '\n' : ' '
        i += 1
        if (cur === quote) break
      }
      continue
    }
    if (ch === '/' && input[i + 1] === '*') {
      out += '  '
      i += 2
      while (i < len && !(input[i] === '*' && input[i + 1] === '/')) {
        out += input[i] === '\n' ? '\n' : ' '
        i += 1
      }
      if (i < len) {
        out += '  '
        i += 2
      }
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function parseCssNodes(cssText) {
  const len = cssText.length
  let i = 0
  let line = 1

  const advance = (ch) => {
    if (ch === '\n') line += 1
  }

  const skipComment = () => {
    i += 2
    while (i < len && !(cssText[i] === '*' && cssText[i + 1] === '/')) {
      advance(cssText[i])
      i += 1
    }
    if (i < len) i += 2
  }

  const skipString = (quote) => {
    let out = quote
    i += 1
    while (i < len) {
      const ch = cssText[i]
      if (ch === '\\' && i + 1 < len) {
        out += ch + cssText[i + 1]
        advance(ch)
        advance(cssText[i + 1])
        i += 2
        continue
      }
      out += ch
      advance(ch)
      i += 1
      if (ch === quote) break
    }
    return out
  }

  const parseBody = () => {
    const declarations = []
    const children = []
    let buf = ''
    let bufStartLine = line

    const flushDeclaration = () => {
      const trimmed = buf.trim()
      if (trimmed && !trimmed.startsWith('@')) {
        const colonIdx = trimmed.indexOf(':')
        if (colonIdx > 0) {
          const prop = trimmed.slice(0, colonIdx).trim().toLowerCase()
          const value = trimmed.slice(colonIdx + 1).trim()
          if (prop) declarations.push({ prop, value, line: bufStartLine })
        }
      }
      buf = ''
    }

    while (i < len) {
      const ch = cssText[i]
      if (ch === '/' && cssText[i + 1] === '*') {
        skipComment()
        continue
      }
      if (ch === '"' || ch === "'") {
        if (buf.trim() === '') bufStartLine = line
        buf += skipString(ch)
        continue
      }
      if (ch === '}') {
        flushDeclaration()
        i += 1
        break
      }
      if (ch === ';') {
        flushDeclaration()
        i += 1
        continue
      }
      if (ch === '{') {
        const header = buf.replace(/\s+/g, ' ').trim()
        const startLine = buf.trim() === '' ? line : bufStartLine
        buf = ''
        i += 1
        const inner = parseBody()
        if (header) {
          children.push({
            header,
            startLine,
            declarations: inner.declarations,
            children: inner.children,
          })
        }
        continue
      }
      if (buf.trim() === '' && !/\s/.test(ch)) {
        bufStartLine = line
      }
      buf += ch
      advance(ch)
      i += 1
    }

    flushDeclaration()
    return { declarations, children }
  }

  return parseBody().children
}

function resolveNestedSelectors(header, parentSelectors) {
  const parts = splitCssTopLevel(header, ',')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (parentSelectors.length === 0) return parts
  const resolved = []
  for (const parent of parentSelectors) {
    for (const part of parts) {
      if (part.includes('&')) {
        resolved.push(part.replace(/&/g, parent).replace(/\s+/g, ' ').trim())
      } else {
        resolved.push(`${parent} ${part}`.replace(/\s+/g, ' ').trim())
      }
    }
  }
  return resolved
}

function stripGlobalPseudos(selector) {
  let out = ''
  let i = 0
  while (i < selector.length) {
    if (selector.startsWith(':global(', i)) {
      let depth = 1
      i += ':global('.length
      while (i < selector.length && depth > 0) {
        if (selector[i] === '(') depth += 1
        else if (selector[i] === ')') depth -= 1
        i += 1
      }
      out += ' '
      continue
    }
    out += selector[i]
    i += 1
  }
  return out
}

function extractSubjectClasses(selector) {
  const cleaned = stripCssCommentsAndStrings(selector)
    .replace(/\[[^\]]*\]/g, '')
    .trim()
  if (!cleaned) return []
  const subject = (cleaned.split(/[\s>+~]+/).pop() ?? '').replace(/:not\([^)]*\)/g, '')
  const out = []
  for (const m of subject.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)) {
    if (m[1]) out.push(m[1])
  }
  return out
}

function findOverlappingProp(responsiveProps, baseProps) {
  for (const rp of responsiveProps) {
    if (baseProps.has(rp)) return rp
    for (const bp of baseProps) {
      if (rp.startsWith(`${bp}-`) || bp.startsWith(`${rp}-`)) return `${rp}/${bp}`
    }
  }
  return null
}

export function checkCssInvariants(source, relPath) {
  const violations = []
  const roots = parseCssNodes(source)
  const containerHosts = new Set()

  const collectHosts = (nodes, parentSelectors) => {
    for (const node of nodes) {
      if (node.header.startsWith('@')) {
        if (node.header.startsWith('@keyframes') || node.header.startsWith('@font-face')) continue
        collectHosts(node.children, parentSelectors)
        continue
      }
      const selectors = resolveNestedSelectors(node.header, parentSelectors)
      const declaresContainer = node.declarations.some(
        (d) => d.prop === 'container-type' && /^(?:inline-size|size)\b/i.test(d.value),
      )
      if (declaresContainer) {
        for (const sel of selectors) {
          for (const cls of extractSubjectClasses(sel)) {
            containerHosts.add(cls)
          }
        }
      }
      collectHosts(node.children, selectors)
    }
  }
  collectHosts(roots, [])

  const responsiveDeclByClass = new Map()

  const inspectNodes = (nodes, parentSelectors, activeContainer, inConditional) => {
    for (const node of nodes) {
      if (node.header.startsWith('@media')) {
        if (MEDIA_WIDTH_RE.test(node.header)) {
          violations.push({
            rule: 'css-no-media-width-queries',
            file: relPath,
            line: node.startLine,
            message: `${node.header} uses viewport width query; use @container instead.`,
          })
        }
        inspectNodes(node.children, parentSelectors, activeContainer, true)
        continue
      }

      if (node.header.startsWith('@container')) {
        inspectNodes(
          node.children,
          parentSelectors,
          { header: node.header, line: node.startLine },
          true,
        )
        continue
      }

      if (node.header.startsWith('@')) {
        if (node.header.startsWith('@keyframes') || node.header.startsWith('@font-face')) continue
        inspectNodes(node.children, parentSelectors, activeContainer, true)
        continue
      }

      const selectors = resolveNestedSelectors(node.header, parentSelectors)
      const propSet = new Set(
        node.declarations.map((d) => d.prop).filter((p) => /^[a-z-]+$/.test(p)),
      )

      if (activeContainer !== null) {
        for (const sel of selectors) {
          for (const cls of extractSubjectClasses(sel)) {
            if (containerHosts.has(cls)) {
              violations.push({
                rule: 'css-no-container-self-query',
                file: relPath,
                line: node.startLine,
                message: `@container targets ".${cls}" ("${sel}"), which declares container-type; style an inner descendant instead.`,
              })
            }
          }
          const bare = /^\.([A-Za-z_][A-Za-z0-9_-]*)$/.exec(sel)
          if (bare?.[1] && propSet.size > 0) {
            const list = responsiveDeclByClass.get(bare[1]) ?? []
            list.push({ line: node.startLine, header: activeContainer.header, props: propSet })
            responsiveDeclByClass.set(bare[1], list)
          }
        }
      } else if (!inConditional && propSet.size > 0) {
        for (const sel of selectors) {
          const bare = /^\.([A-Za-z_][A-Za-z0-9_-]*)$/.exec(sel)
          if (!bare?.[1]) continue
          const priorList = responsiveDeclByClass.get(bare[1])
          if (!priorList) continue
          for (const prior of priorList) {
            const overlap = findOverlappingProp(prior.props, propSet)
            if (overlap) {
              violations.push({
                rule: 'css-no-shadowed-container-query',
                file: relPath,
                line: prior.line,
                message: `${prior.header} overrides ".${bare[1]}" (${overlap}) before its base rule at line ${node.startLine}; move the @container block after the base rule.`,
              })
            }
          }
        }
      }

      inspectNodes(node.children, selectors, activeContainer, inConditional)
    }
  }
  inspectNodes(roots, [], null, false)

  const stripped = stripCssCommentsAndStrings(source)
  if (/\blight-dark\s*\(/.test(stripped)) {
    const hasLightScheme = /\bcolor-scheme\s*:\s*light\b/i.test(stripped)
    const hasDarkScheme = /\bcolor-scheme\s*:\s*dark\b/i.test(stripped)
    if (!hasLightScheme || !hasDarkScheme) {
      violations.push({
        rule: 'css-light-dark-requires-color-scheme',
        file: relPath,
        line: 1,
        message: `${relPath} uses light-dark(...) without declaring both color-scheme: light and color-scheme: dark.`,
      })
    }
  }

  return violations
}

function collectDefinedCssClasses(cssSource) {
  const defined = new Set()
  const walk = (nodes) => {
    for (const node of nodes) {
      if (!node.header.startsWith('@')) {
        const cleanedHeader = stripGlobalPseudos(stripCssCommentsAndStrings(node.header))
        for (const m of cleanedHeader.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)) {
          if (m[1]) defined.add(m[1])
        }
      }
      if (!node.header.startsWith('@keyframes') && !node.header.startsWith('@font-face')) {
        walk(node.children)
      }
    }
  }
  walk(parseCssNodes(cssSource))
  return defined
}

export function checkCssModuleKeys(tsxSource, cssSource, relPath, targetSpecifier) {
  const violations = []
  const sf = ts.createSourceFile(
    relPath,
    tsxSource,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(relPath),
  )

  const cssVars = new Set()
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text.endsWith('.module.css') &&
      (targetSpecifier === undefined || stmt.moduleSpecifier.text === targetSpecifier) &&
      stmt.importClause
    ) {
      if (stmt.importClause.name) {
        cssVars.add(stmt.importClause.name.text)
      } else if (
        stmt.importClause.namedBindings &&
        ts.isNamespaceImport(stmt.importClause.namedBindings)
      ) {
        cssVars.add(stmt.importClause.namedBindings.name.text)
      }
    }
  }

  if (cssVars.size === 0) return violations

  const defined = collectDefinedCssClasses(cssSource)

  const visit = (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      cssVars.has(node.expression.text)
    ) {
      const key = node.name.text
      if (!defined.has(key)) {
        violations.push({
          rule: 'css-module-key-exists',
          file: relPath,
          line: lineOf(sf, node.getStart(sf)),
          message: `${node.expression.text}.${key} does not match any class defined in the imported CSS module.`,
        })
      }
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      cssVars.has(node.expression.text) &&
      ts.isStringLiteralLike(node.argumentExpression)
    ) {
      const key = node.argumentExpression.text
      if (!defined.has(key)) {
        violations.push({
          rule: 'css-module-key-exists',
          file: relPath,
          line: lineOf(sf, node.getStart(sf)),
          message: `${node.expression.text}[${JSON.stringify(key)}] does not match any class defined in the imported CSS module.`,
        })
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return violations
}

export function readExpandedCss(filePath, seen = new Set()) {
  const abs = resolve(filePath)
  if (seen.has(abs) || !existsSync(abs)) return ''
  seen.add(abs)
  const raw = readFileSync(abs, 'utf8')
  const parts = []
  for (const line of raw.split('\n')) {
    const match = LOCAL_CSS_IMPORT_RE.exec(line.trim())
    if (match?.[1]) {
      parts.push(readExpandedCss(resolve(dirname(abs), match[1]), seen))
    } else {
      parts.push(line)
    }
  }
  return parts.join('\n')
}

function collectJsonKeyPaths(obj, prefix = '') {
  const out = []
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    return out
  }
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix === '' ? k : `${prefix}.${k}`
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      out.push(...collectJsonKeyPaths(v, next))
    } else {
      out.push({ key: next, value: v })
    }
  }
  return out
}

export function checkLocaleParity(rootDir) {
  const violations = []
  const localeDir = join(rootDir, 'locale')
  if (!existsSync(localeDir)) {
    violations.push({
      rule: 'locale-key-parity',
      file: 'locale',
      line: 1,
      message: 'Missing locale/ directory.',
    })
    return violations
  }

  const existingFiles = readdirSync(localeDir)
    .filter((f) => f.endsWith('.json'))
    .sort()

  for (const reqFile of REQUIRED_LOCALE_FILES) {
    if (!existingFiles.includes(reqFile)) {
      violations.push({
        rule: 'locale-key-parity',
        file: `locale/${reqFile}`,
        line: 1,
        message: `Missing required locale file locale/${reqFile}.`,
      })
    }
  }

  const parsed = existingFiles.map((f) => {
    const rel = `locale/${f}`
    const json = JSON.parse(readFileSync(join(localeDir, f), 'utf8'))
    const entries = collectJsonKeyPaths(json)
    return { rel, json, entries, keySet: new Set(entries.map((e) => e.key)) }
  })

  if (parsed.length === 0) return violations

  const baseline = parsed[0]
  const resolvedRoot = resolve(rootDir)

  for (const item of parsed) {
    for (const e of item.entries) {
      if (typeof e.value === 'string' && e.value.trim() === '') {
        violations.push({
          rule: 'locale-key-parity',
          file: item.rel,
          line: 1,
          message: `Empty locale string at "${e.key}".`,
        })
      }
    }

    for (const k of baseline.keySet) {
      if (!item.keySet.has(k)) {
        violations.push({
          rule: 'locale-key-parity',
          file: item.rel,
          line: 1,
          message: `Missing key "${k}" present in ${baseline.rel}.`,
        })
      }
    }

    for (const k of item.keySet) {
      if (!baseline.keySet.has(k)) {
        violations.push({
          rule: 'locale-key-parity',
          file: item.rel,
          line: 1,
          message: `Extra key "${k}" missing from ${baseline.rel}.`,
        })
      }
    }

    const detail = item.json?.meta?.detail
    if (typeof detail === 'string' && detail.trim() !== '') {
      const detailAbs = resolve(resolvedRoot, detail)
      const relFromRoot = relative(resolvedRoot, detailAbs)
      const escapesRoot = relFromRoot.startsWith('..') || isAbsolute(relFromRoot)
      if (escapesRoot || !existsSync(detailAbs)) {
        violations.push({
          rule: 'locale-detail-exists',
          file: item.rel,
          line: 1,
          message: `meta.detail path "${detail}" does not exist inside workspace.`,
        })
      }
    }
  }

  return violations
}

function extractCssModuleSpecifiers(source, relPath) {
  const sf = ts.createSourceFile(
    relPath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(relPath),
  )
  const specs = []
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text.endsWith('.module.css')
    ) {
      specs.push(stmt.moduleSpecifier.text)
    }
  }
  return specs
}

export function checkWorkspaceInvariants(rootDir) {
  const violations = []
  const tsFiles = collectFiles(rootDir, 'src', (f) => /\.(?:ts|tsx)$/.test(f))
  const cssFiles = collectFiles(rootDir, 'src/client', (f) => f.endsWith('.css'))
  const cssCache = new Map()

  for (const abs of tsFiles) {
    const rel = normalizeRel(rootDir, abs)
    const src = readFileSync(abs, 'utf8')
    violations.push(...checkSourceInvariants(src, rel))

    if (rel.startsWith('src/client/')) {
      for (const spec of extractCssModuleSpecifiers(src, rel)) {
        const cssAbs = resolve(dirname(abs), spec)
        if (existsSync(cssAbs)) {
          let cssSrc = cssCache.get(cssAbs)
          if (cssSrc === undefined) {
            cssSrc = readExpandedCss(cssAbs)
            cssCache.set(cssAbs, cssSrc)
          }
          violations.push(...checkCssModuleKeys(src, cssSrc, rel, spec))
        }
      }
    }
  }

  const importedPartials = new Set()
  const moduleCssFiles = cssFiles.filter((f) => f.endsWith('.module.css'))
  for (const abs of moduleCssFiles) {
    const rel = normalizeRel(rootDir, abs)
    const seen = new Set()
    const expanded = readExpandedCss(abs, seen)
    for (const visited of seen) {
      if (visited !== resolve(abs)) importedPartials.add(visited)
    }
    violations.push(...checkCssInvariants(expanded, rel))
  }

  for (const abs of cssFiles) {
    if (abs.endsWith('.module.css') || importedPartials.has(resolve(abs))) continue
    const rel = normalizeRel(rootDir, abs)
    violations.push(...checkCssInvariants(readExpandedCss(abs), rel))
  }

  violations.push(...checkLocaleParity(rootDir))

  return {
    ok: violations.length === 0,
    filesScanned: tsFiles.length + cssFiles.length,
    violations,
  }
}

function runCli() {
  const rootDir = resolve(import.meta.dirname, '..')
  const report = checkWorkspaceInvariants(rootDir)
  if (!report.ok) {
    console.error(
      `[check-invariants] FAILED: ${report.violations.length} violation(s) across ${report.filesScanned} file(s):`,
    )
    for (const v of report.violations) {
      console.error(`  - [${v.rule}] ${v.file}:${v.line} — ${v.message}`)
    }
    process.exit(1)
  }
  console.log(
    `[check-invariants] OK: all AST, CSS, Light DOM, shell/shared boundary, and locale invariants verified across ${report.filesScanned} file(s).`,
  )
}

const normEntryPath = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
const isEntry =
  process.argv[1] !== undefined &&
  normEntryPath(process.argv[1]) === normEntryPath(fileURLToPath(import.meta.url))

if (isEntry) {
  runCli()
}
