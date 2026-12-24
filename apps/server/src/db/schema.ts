// Schema aggregator (decision arch:schema-ownership). One `export *` line per module that owns tables.
// Adding a module = appending one line here (surgical edit, no lock needed). Never define tables here.
export * from '../modules/auth/schema'
export * from '../modules/workspaces/schema'
export * from '../modules/files/schema'
export * from '../modules/envelopes/schema'
export * from '../modules/signing/schema'
export * from '../modules/audit/schema'
export * from '../modules/apikeys/schema'
export * from '../modules/entitlements/schema'
