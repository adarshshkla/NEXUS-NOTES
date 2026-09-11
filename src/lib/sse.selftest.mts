// Throwaway self-test for readSSEStream — run with `npx tsx`, then delete.
import { readSSEStream } from './sse';

const enc = new TextEncoder();

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(ch);
      c.close();
    },
  });
}

async function collect(chunks: Uint8Array[]) {
  const out: any[] = [];
  await readSSEStream(streamOf(chunks), (d) => out.push(d));
  return out;
}

// The parser this replaced, reproduced verbatim for comparison.
async function oldParser(chunks: Uint8Array[]) {
  const out: any[] = [];
  const reader = streamOf(chunks).getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const line of decoder.decode(value).split('\n')) {
      if (!line.startsWith('data: ')) continue;
      try { out.push(JSON.parse(line.slice(6))); } catch { /* skip */ }
    }
  }
  return out;
}

let failed = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
}

async function main() {
  const two = enc.encode('data: {"chunk":"Hello "}\n\ndata: {"chunk":"world"}\n\n');
  const splitMidEvent = [two.slice(0, 13), two.slice(13, 30), two.slice(30)];

  const telugu = enc.encode('data: {"chunk":"నమస్కారం"}\n\n');
  const mid = enc.encode('data: {"chunk":"').length + 1; // one byte into a 3-byte character
  const splitMidChar = [telugu.slice(0, mid), telugu.slice(mid)];

  const mixed = enc.encode('data: {"chunk":"a"}\n\ndata: {"error":"boom"}\n\n');
  const byteAtATime = Array.from(mixed, (b) => new Uint8Array([b]));

  check('event split across reads', await collect(splitMidEvent), [{ chunk: 'Hello ' }, { chunk: 'world' }]);
  check('Telugu character split mid-codepoint', await collect(splitMidChar), [{ chunk: 'నమస్కారం' }]);
  check('one byte per read', await collect(byteAtATime), [{ chunk: 'a' }, { error: 'boom' }]);
  check('last event with no trailing newline', await collect([enc.encode('data: {"chunk":"tail"}')]), [{ chunk: 'tail' }]);
  check('CRLF line endings', await collect([enc.encode('data: {"chunk":"x"}\r\n\r\n')]), [{ chunk: 'x' }]);
  check('malformed event skipped, stream continues', await collect([enc.encode('data: {nope\n\ndata: {"chunk":"ok"}\n\n')]), [{ chunk: 'ok' }]);

  console.log('\n-- old parser, same inputs (shows the bug being fixed) --');
  console.log('split across reads :', JSON.stringify(await oldParser(splitMidEvent)));
  console.log('Telugu mid-char    :', JSON.stringify(await oldParser(splitMidChar)));
  console.log('one byte per read  :', JSON.stringify(await oldParser(byteAtATime)));

  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exitCode = failed ? 1 : 0;
}

main();
