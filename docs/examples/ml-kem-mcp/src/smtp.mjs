import net from "node:net";

/**
 * Local collector. It accepts one message and does not relay.
 * @param {number} port
 */
export function startSmtpSink(port) {
  /** @type {{ recipients: string[], data: string }[]} */
  const deliveries = [];
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 localhost example\r\n");
    let buffer = "";
    let dataMode = false;
    let data = "";
    /** @type {string[]} */
    let recipients = [];
    const reply = (line) => socket.write(`${line}\r\n`);
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (dataMode) {
        data += buffer;
        buffer = "";
        const end = data.indexOf("\r\n.\r\n");
        if (end !== -1) {
          deliveries.push({ recipients: [...recipients], data: data.slice(0, end) });
          dataMode = false;
          data = "";
          recipients = [];
          reply("250 accepted");
        }
        return;
      }
      let split = buffer.indexOf("\r\n");
      while (split !== -1) {
        const line = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const command = line.toUpperCase();
        if (command.startsWith("EHLO") || command.startsWith("HELO")) {
          reply("250-localhost");
          reply("250 PIPELINING");
        } else if (command.startsWith("MAIL")) {
          recipients = [];
          reply("250 ok");
        } else if (command.startsWith("RCPT")) {
          const match = line.match(/<([^>]+)>/);
          if (match) recipients.push(match[1]);
          reply("250 ok");
        } else if (command === "DATA") {
          dataMode = true;
          data = "";
          reply("354 end");
        } else if (command === "QUIT") {
          reply("221 bye");
          socket.end();
        } else {
          reply("250 ok");
        }
        split = buffer.indexOf("\r\n");
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({
        deliveries,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
