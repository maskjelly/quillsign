// @quillsign/core: DOM-free, Node-builtin-free shared code (docs/ARCHITECTURE.md §1, §11).
// Runs unchanged in the browser and in Node. Node-only helpers live in ./fonts-node (not exported here).
// Web code that does not need PDF work should import subpaths ('@quillsign/core/plans', '/envelope',
// '/consent', '/audit-text', '/api/schemas', ...) or `import type` from here (decision platform:core-imports).
export type * from './api/index'
export * from './api/schemas'
export * from './plans'
export * from './ids'
export * from './errors'
export * from './hash'
export * from './audit'
export * from './audit-text'
export * from './envelope'
export * from './consent'
export * from './png'
export * from './completion'
export * from './pdf/index'
