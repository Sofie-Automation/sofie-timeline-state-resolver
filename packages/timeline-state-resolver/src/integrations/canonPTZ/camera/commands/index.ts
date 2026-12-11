/**
 * XC commands (§3.2), one file per command family. Each command serialises itself into an XC
 * request and reads its typed result. Commands with values implement `validate`, which
 * `CanonPtzClient.executeCommand` runs before sending.
 *
 * Add a command family as a new file here and re-export it.
 */
export * from './command.js'
export * from './capabilities.js'
export * from './power.js'
export * from './preset.js'
