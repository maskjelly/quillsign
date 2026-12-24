/*
 * Minimal ambient declarations for the Web platform APIs core relies on.
 * Core compiles with lib ES2023 only (no DOM, no Node types) so that nothing
 * runtime-specific sneaks in. These match the real DOM / Node signatures
 * structurally; this file is only part of core's own typecheck (apps get the
 * real definitions from lib.dom / @types/node).
 */
interface QsSubtleCrypto {
  digest(algorithm: 'SHA-256' | 'SHA-384' | 'SHA-512', data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>
}
interface QsCrypto {
  getRandomValues<T extends Uint8Array>(array: T): T
  readonly subtle: QsSubtleCrypto
}
declare var crypto: QsCrypto

declare class TextEncoder {
  encode(input?: string): Uint8Array<ArrayBuffer>
}
declare class TextDecoder {
  constructor(label?: string)
  decode(input?: Uint8Array): string
}
declare var console: { warn(...args: unknown[]): void; log(...args: unknown[]): void }
declare function atob(data: string): string
declare function btoa(data: string): string
