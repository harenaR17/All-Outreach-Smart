/**
 * RFC 5322 / RFC 2047 / RFC 2045 MIME Email Builder (Deno / Edge Functions)
 *
 * Properly encodes non-ASCII headers (Subject, From display name) using
 * RFC 2047 UTF-8 Base64 encoded-words and encodes the UTF-8 text/plain body
 * using Base64 (with 76-char line wrapping) so accented characters, emojis,
 * and special characters never suffer UTF-8/Latin-1 mojibake.
 */

const textEncoder = new TextEncoder()

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/**
 * Encodes a header value using RFC 2047 (`=?UTF-8?B?...?=`) if it contains
 * non-ASCII characters. Pure printable ASCII values are returned untouched
 * (with CR/LF stripped to prevent header injection).
 */
export function encodeMimeHeaderWord(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim()
  if (!clean) return ''

  // Pure printable ASCII (0x20..0x7E) needs no RFC 2047 encoding
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean
  }

  // Max 45 raw UTF-8 bytes per encoded-word keeps `=?UTF-8?B?<b64>?=` <= 75 chars
  const maxBytesPerWord = 45
  const words: string[] = []
  let chunkBytes: number[] = []

  for (const ch of clean) {
    const chBytes = textEncoder.encode(ch)
    if (chunkBytes.length > 0 && chunkBytes.length + chBytes.length > maxBytesPerWord) {
      words.push(`=?UTF-8?B?${bytesToBase64(new Uint8Array(chunkBytes))}?=`)
      chunkBytes = []
    }
    for (let i = 0; i < chBytes.length; i++) {
      chunkBytes.push(chBytes[i])
    }
  }

  if (chunkBytes.length > 0) {
    words.push(`=?UTF-8?B?${bytesToBase64(new Uint8Array(chunkBytes))}?=`)
  }

  return words.join('\r\n ')
}

/**
 * Formats an RFC 5322 From/To mailbox header with optional display name.
 * Non-ASCII display names are RFC 2047 encoded (unquoted, per RFC 2047 §5).
 */
export function formatMailboxHeader(email: string, displayName?: string | null): string {
  const cleanEmail = email.replace(/[\r\n]+/g, '').trim()
  const cleanName = displayName?.replace(/[\r\n]+/g, ' ').trim()
  if (!cleanName) return cleanEmail

  if (!/^[\x20-\x7E]*$/.test(cleanName)) {
    return `${encodeMimeHeaderWord(cleanName)} <${cleanEmail}>`
  }

  // Quote ASCII display names containing RFC 5322 specials
  if (/[()<>@,;:\\".\[\]]/.test(cleanName)) {
    const escaped = cleanName.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    return `"${escaped}" <${cleanEmail}>`
  }

  return `${cleanName} <${cleanEmail}>`
}

/**
 * Normalizes line endings to CRLF and Base64-encodes a UTF-8 body with
 * RFC 2045 76-character line wrapping.
 */
export function encodeMimeBodyBase64(body: string): string {
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n')
  const b64 = bytesToBase64(textEncoder.encode(normalized))
  if (!b64) return ''
  return b64.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '')
}

export interface BuildRawEmailOptions {
  from: string | { email: string; name?: string | null }
  to: string
  subject: string
  body: string
  messageId: string
  inReplyTo?: string
  references?: string
}

/**
 * Builds a complete RFC 2822 / MIME plain-text message and returns its
 * Base64URL-encoded string ready for the Gmail `messages.send` API.
 */
export function buildRawEmail(opts: BuildRawEmailOptions): string {
  const fromHeader =
    typeof opts.from === 'string'
      ? opts.from.replace(/[\r\n]+/g, ' ').trim()
      : formatMailboxHeader(opts.from.email, opts.from.name)

  const headers = [
    `From: ${fromHeader}`,
    `To: ${opts.to.replace(/[\r\n]+/g, '').trim()}`,
    `Subject: ${encodeMimeHeaderWord(opts.subject)}`,
    `Message-ID: ${opts.messageId.replace(/[\r\n]+/g, '').trim()}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    `Content-Transfer-Encoding: base64`,
  ]

  if (opts.inReplyTo) headers.push(`In-Reply-To: ${opts.inReplyTo.replace(/[\r\n]+/g, '').trim()}`)
  if (opts.references) headers.push(`References: ${opts.references.replace(/[\r\n]+/g, '').trim()}`)

  const encodedBody = encodeMimeBodyBase64(opts.body)
  const raw = [...headers, '', encodedBody].join('\r\n')

  return base64UrlEncodeBytes(textEncoder.encode(raw))
}
