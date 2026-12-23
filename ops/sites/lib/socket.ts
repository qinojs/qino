// One request per connection: a JSON line in, a JSON line out, after it the bytes of a stream if there is one.
import { chmod, rm } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { errMsg } from "@qino/qino";

import type { Server, Socket } from "node:net";

const MAX = 64 * 1024; // of a request
const TIMEOUT = 10 * 60_000;
const DEC = new TextDecoder();

/** The first line, and an iterator over what follows it. */
async function line(sock: Socket, max = Infinity) {
  const chunks = sock[Symbol.asyncIterator]();
  let head = new Uint8Array(), end;
  while ((end = head.indexOf(10)) < 0) {
    const { value, done } = await chunks.next();
    if (done || head.length > max) throw new Error("no complete line");
    head = Buffer.concat([head, value]);
  }
  if (end > max) throw new Error("line too long"); // the newline may come with the last chunk
  async function* rest(): AsyncGenerator<Uint8Array> {
    if (end! + 1 < head.length) yield head.subarray(end! + 1);
    yield* chunks; // stopped early, it closes the socket
  }
  return { json: JSON.parse(DEC.decode(head.subarray(0, end))), rest: rest() };
}

/** Ask; rejects with the other side's error. `rest` is the stream of verbs that answer with one; without it, `close`. */
export async function open(path: string, verb: string, args: Record<string, unknown> = {}) {
  const sock = createConnection(path);
  sock.setTimeout(TIMEOUT, () => sock.destroy(new Error(`${path} timed out`)));
  sock.write(JSON.stringify({ ...args, verb }) + "\n");
  try {
    const { json, rest } = await line(sock);
    if (!json.ok) throw new Error(json.error);
    return { data: json.data as unknown, rest, close: () => sock.destroy() };
  } catch (e) {
    sock.destroy();
    throw e;
  }
}

/** Answer on a socket that its owner and group may open. */
export async function listen(path: string, answer: (verb: string, args: Record<string, unknown>) => Promise<unknown>): Promise<Server> {
  const server = createServer({ allowHalfOpen: true }, async (sock) => {
    sock.on("error", () => {}); // the asker went away
    sock.setTimeout(TIMEOUT, () => sock.destroy());
    try {
      const { verb, ...args } = (await line(sock, MAX)).json;
      const data = await answer(String(verb), args);
      if (!(data instanceof Readable)) return sock.end(JSON.stringify({ ok: true, data }) + "\n");
      sock.write('{"ok":true}\n');
      await pipeline(data, sock);
    } catch (e) {
      sock.writable && !sock.writableEnded ? sock.end(JSON.stringify({ ok: false, error: errMsg(e) }) + "\n") : sock.destroy();
    }
  });
  await rm(path, { force: true });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(path, resolve));
  await chmod(path, 0o660);
  return server;
}
