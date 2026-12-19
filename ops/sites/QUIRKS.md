# Deno 2.9.9

[SQLite copies](lib/Pool.ts#L407) fail with `too many attached databases - max 0` under scoped permissions, even with unrestricted file and network access. The same tests pass with `deno test -A`. See the [test task limitations](../../docs/feedback/issues.md#L9).
