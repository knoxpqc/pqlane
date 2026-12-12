// Preload: make all fetch() calls in this process originate from SOURCE_IP (e.g. 127.0.0.2),
// so a local test is treated as a separate, non-exempt network by the gateway. Plain http only.
import net from "node:net";
import { Agent, setGlobalDispatcher, fetch } from "undici"; // npm i -D undici@6
const localAddress = process.env.SOURCE_IP ?? "127.0.0.2";
setGlobalDispatcher(new Agent({
  connect(opts, cb) {
    const sock = net.connect({ host: opts.hostname, port: Number(opts.port) || 80, localAddress });
    sock.once("connect", () => cb(null, sock)).once("error", (e) => cb(e, null));
  },
}));
globalThis.fetch = fetch;
