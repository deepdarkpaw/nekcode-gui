import { Emitter, VSBuffer, type ISocket } from "@zcode/rpc";
import type { StdioStream } from "./backend.js";

// One maximum V4 transfer including base64 and RPC envelopes, plus room for control traffic.
const MAX_BUFFERED_BYTES = 80 * 1024 * 1024;
const WRITE_CHUNK = 64 * 1024;
const MAX_PENDING = 4096;

/** The synchronous RPC sender may enqueue, but only this pump writes to the Node stream. */
export function createStdioSocket(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  onExit?: StdioStream["onClose"],
): ISocket {
  const onData = new Emitter<VSBuffer>();
  const onClose = new Emitter<void>();
  const onEnd = new Emitter<void>();
  const queue: Uint8Array[] = [];
  let buffered = 0;
  let offset = 0;
  let blocked = false;
  let pumping = false;
  let failure: Error | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: Promise<void> | undefined;
  let resolveDrain: (() => void) | undefined;
  let rejectDrain: ((error: Error) => void) | undefined;
  let exit: { dispose(): void } | undefined;
  const data = (chunk: Buffer) => onData.fire(VSBuffer.wrap(chunk));
  const closed = () => close(new Error("Remote RPC stream closed"));
  const close = (error: Error) => {
    if (failure) return;
    failure = error;
    clearTimeout(timer);
    queue.length = 0;
    buffered = 0;
    rejectDrain?.(error);
    waiting = resolveDrain = rejectDrain = undefined;
    exit?.dispose();
    input.removeListener("data", data);
    input.removeListener("end", closed);
    input.removeListener("close", closed);
    output.removeListener("close", closed);
    output.removeListener("finish", closed);
    output.removeListener("drain", drained);
    onClose.fire();
    onEnd.fire();
  };
  const drained = () => {
    clearTimeout(timer);
    blocked = false;
    pump();
  };
  function pump(): void {
    if (pumping || blocked || failure) return;
    pumping = true;
    try {
      while (queue.length && !failure) {
        const head = queue[0]!;
        const part = head.subarray(offset, offset + WRITE_CHUNK);
        offset += part.byteLength;
        if (offset === head.byteLength) {
          buffered -= head.byteLength;
          queue.shift();
          offset = 0;
        }
        if (!output.write(part)) {
          if (failure) return;
          blocked = true;
          output.once("drain", drained);
          timer = setTimeout(() => close(new Error("Remote RPC write stalled")), 30_000);
          timer.unref();
          return;
        }
      }
      resolveDrain?.();
      waiting = resolveDrain = rejectDrain = undefined;
    } catch (error) {
      close(error instanceof Error ? error : new Error(String(error)));
    } finally {
      pumping = false;
    }
  }
  input.on("error", close);
  output.on("error", close);
  input.once("end", closed);
  input.once("close", closed);
  output.once("close", closed);
  output.once("finish", closed);
  input.on("data", data);
  exit = onExit?.(closed);
  const end = () => {
    if (!failure) {
      closed();
      output.end();
    }
  };
  return {
    onData: onData.event,
    onClose: onClose.event,
    onEnd: onEnd.event,
    write(buffer) {
      if (failure) throw failure;
      if (queue.length >= MAX_PENDING || buffered + buffer.byteLength > MAX_BUFFERED_BYTES) {
        close(new Error("Remote RPC write backlog exhausted; reconnect"));
        throw failure;
      }
      queue.push(buffer.buffer);
      buffered += buffer.byteLength;
      pump();
      if (failure) throw failure;
    },
    drain() {
      if (failure) return Promise.reject(failure);
      if (!blocked && !queue.length) return Promise.resolve();
      return (waiting ??= new Promise<void>((resolve, reject) => {
        resolveDrain = resolve;
        rejectDrain = reject;
      }));
    },
    end,
    dispose: end,
  };
}

/** Host side: an SSH exit must settle drain even when stdin never emits drain or close. */
export function wrapStdioStream(stream: StdioStream): ISocket {
  return createStdioSocket(stream.stdout, stream.stdin, stream.onClose);
}
