// Minimal Server-Sent-Events parser over a fetch ReadableStream.
// Yields the raw payload string after each `data:` field.

export async function* parseSSE(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        if (line.startsWith('data:')) {
          yield line.slice(5).trim();
        }
      }
    }
    const last = buffer.trim();
    if (last.startsWith('data:')) yield last.slice(5).trim();
  } finally {
    reader.releaseLock();
  }
}
