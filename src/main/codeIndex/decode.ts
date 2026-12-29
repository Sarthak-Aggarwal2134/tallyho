// Texts come in UTF-8, but for some from Windows: those say so with their first two bytes.

/** The same text in UTF-8. */
export function utf8Of(bytes: Uint8Array): Uint8Array {
  const isLittle = bytes[0] === 0xff && bytes[1] === 0xfe
  if (!isLittle && !(bytes[0] === 0xfe && bytes[1] === 0xff)) return bytes
  const text = Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2)))
  return Buffer.from((isLittle ? text : text.swap16()).toString('utf16le'), 'utf8')
}
