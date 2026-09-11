/**
 * Reads a `text/event-stream` response body and calls `onEvent` with each
 * parsed `data: {json}` payload, in order.
 *
 * Network reads don't line up with SSE event boundaries: one `data:` line can
 * arrive split across two reads, and a multi-byte UTF-8 character (Hindi and
 * Telugu are 3 bytes per character) can be split mid-character. Parsing each
 * read on its own silently drops the split line and garbles the character, so
 * this buffers partial lines across reads and decodes in streaming mode.
 */
export async function readSSEStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (data: any) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    // The last element is an incomplete line until the stream ends.
    buffer = done ? '' : (lines.pop() ?? '');

    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line.startsWith('data: ')) continue;
      try {
        onEvent(JSON.parse(line.slice(6)));
      } catch {
        /* malformed event — skip it rather than abort the whole stream */
      }
    }

    if (done) break;
  }
}
