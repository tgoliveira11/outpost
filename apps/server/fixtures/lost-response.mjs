// The parent kills this synthetic host after commit, before HTTP response headers.
process.once("message", async ({port, body, key}) => {
  await fetch(`http://127.0.0.1:${port}/messages`, {
    method: "POST", body, headers: {"Idempotency-Key": key},
  });
  process.exit(1);
});
