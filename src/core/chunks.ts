// Orca refuses storage values over 256 KB, and a big Gradle build's task list is several times that.
// Big values are saved as JSON text cut into pieces, each well under the limit.

/** Characters per piece: even at 3 bytes per character, a piece stays under 256 KB. */
export const CHUNK_CHARS = 80_000

export const splitJson = (value: unknown, size = CHUNK_CHARS): string[] => {
  const json = JSON.stringify(value)
  const parts: string[] = []
  for (let i = 0; i < json.length; i += size) parts.push(json.slice(i, i + size))
  return parts
}

/** The value back from its pieces, or null when one is missing or they do not form valid JSON. */
export const joinJson = <T>(parts: readonly unknown[]): T | null => {
  if (parts.length === 0 || parts.some((part) => typeof part !== 'string')) return null
  try {
    return JSON.parse(parts.join('')) as T
  } catch {
    return null
  }
}
