# Architecture Decision Records (`dsh-card-studio`)

This directory holds the architectural, security, bundling, React, CSS, and persistence decisions for `dsh-card-studio`.

The repository enforces zero code comments through `npm run check:comments` and `.comment-ratchet.json` (`totalLimit: 0`). When a design constraint is not obvious from types, file paths, or function names, document the reasoning in an ADR here instead of adding inline comments.

## Index

| ID | Title | Status |
| :--- | :--- | :--- |
| [ADR-0001](./ADR-0001-three-chunk-cold-boot-and-zero-deps.md) | Three-chunk cold-boot split and zero runtime npm dependencies | Accepted |
| [ADR-0002](./ADR-0002-zero-useeffect-light-dom-and-container-queries.md) | Zero `useEffect` outside `dom-hooks.ts`, Light DOM, and `@container` layout | Accepted |
| [ADR-0003](./ADR-0003-single-dom-renderer-and-svg-raster-export.md) | Single Light DOM card renderer and SVG `foreignObject` raster export | Accepted |
| [ADR-0004](./ADR-0004-host-http-security-and-atomic-local-store.md) | Loopback Host HTTP security and atomic local store with `.bak` recovery | Accepted |

## Related references

- [Developer and Architecture Guide (English)](../DEVELOPMENT.md)
- [开发与技术架构文档（简体中文）](../DEVELOPMENT.zh-CN.md)
- [Agent Engineering Guide](../../AGENTS.md)
