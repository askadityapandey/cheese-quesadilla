# tui 0.4.1 on Windows with scriptc 0.5.2

`npm ci` runs the small, version-specific `tools/patch-tui.ts` compatibility
patch. It changes no public tui signatures. Review it when upgrading tui.

1. The recursive internal `Json` alias in `scriptc/agent/serve.ts` causes
   scriptc 0.5.2 to exit with Windows status `0xC00000FD` (stack overflow).
   A minimal import of `tui/agent` reproduces it. Replacing this internal alias
   with `any` removes the compiler recursion. All runtime JSON parsing and
   argument validation remain unchanged. The normal Node entrypoint is
   unaffected by this type-only change.
2. The library transport assumes Unix filesystem sockets. Windows Node uses
   named pipes, which scriptc 0.5.2's `node:net` runtime explicitly rejects
   with ENOTSUP. `src/agent-transport.ts` therefore supplies a Windows adapter:
   loopback-only TCP, random 256-bit per-session token, and a discovery file
   in the user's OS temp directory. `tui/agent` still supplies `createAgent`,
   `snapshot`, `act`, tool schemas, and the synchronous `allow` guard. Unix
   uses the library's `agentServer` directly. No transport runtime vendor
   patch is needed.

The real MCP transport test starts a separate live session, initializes the
stdio bridge, queries `snapshot`, sends a split action, and verifies export is
blocked. Unit tests separately prove that human approval executes once and
agent-dispatched keys cannot approve disk writes or accept agent batches.

The original compiler executable was not modified. A larger-stack copy was
tried during diagnosis and also overflowed; it is not needed for the build.
