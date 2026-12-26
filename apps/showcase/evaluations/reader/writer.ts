// Enforce distinct principals on the same primary, even when URL options differ.
// A separate privilege and trigger audit is required before enabling the writer.
export function projectionWriter(env: Record<string, string | undefined>) {
  const deny = (): never => {
    throw Error("Restricted Outpost writer required");
  };
  const parse = (value: string | undefined, role: string) => {
    const u = new URL(value || deny());
    if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") deny();
    if (
      u.username !== role ||
      !u.password ||
      !u.hostname.endsWith(".neon.tech") ||
      u.hostname.split(".")[0]!.endsWith("-pooler") ||
      u.pathname !== "/outpost_showcase" ||
      u.hash ||
      (role === "outpost_showcase_writer" && !!u.search) ||
      [...u.searchParams].some(([key,value]) =>
        u.searchParams.getAll(key).length !== 1 ||
        !(key === "sslmode" && ["require","verify-ca","verify-full"].includes(value) ||
          key === "channel_binding" && value === "require")
      ) ||
      (u.port && u.port !== "5432")
    )
      deny();
    return u;
  };
  const writer = parse(env.READER_WRITER_URL, "outpost_showcase_writer");
  for (const other of [
    parse(env.DATABASE_URL, "outpost_showcase_app"),
    parse(env.POSTFORGE_DATABASE_URL, "outpost_showcase_publisher"),
  ]) {
    if (
      other.hostname !== writer.hostname ||
      decodeURIComponent(other.password) === decodeURIComponent(writer.password)
    )
      deny();
  }
  return writer.href;
}
