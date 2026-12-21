# Unity MCP Tools

Local, opt-in bridge between an MCP-compatible AI client and the Unity Editor. It lets assistants inspect an active scene and, only when explicitly enabled, make undoable scene changes. No network listener, cloud service, paid API, external Node dependency, or arbitrary C# execution is required.

**Status:** v0.1.0 experimental. Node bridge tests pass using a simulated editor; the Unity C# package has not yet been compiled or tested in a real Unity editor. Target: Unity 2022.3 LTS and Unity 6 Editor on Windows/macOS/Linux; actual compatibility needs manual testing.

## Quick start

1. Install Node.js 20 or newer.
2. Clone or extract this repository; keep it outside the Unity project's Assets folder.
3. Open the Unity project. In Window → Package Manager, choose **+ → Add package from disk**, then select `unity-package/package.json`. Wait for compilation and verify the Console has no errors.
4. Open a regular saved scene. Choose **Tools → Unity MCP Tools → Bridge** to enable the local read-only bridge.
5. In the terminal, run:

    ```bash
    node server/index.mjs --project "/absolute/path/to/MyUnityProject"
    ```

   This command is an MCP stdio server, so it waits for JSON-RPC messages on stdin. Configure your MCP client to launch it instead of typing into it manually.

## Client configuration

Use an absolute path to the repository and to the actual Unity project root (the directory containing Assets and ProjectSettings).

For Claude Code:

```bash
claude mcp add --transport stdio unity -- node "/absolute/path/Unity-MCP-Tools/server/index.mjs" --project "/absolute/path/MyUnityProject"
```

Use quotes around paths with spaces; adjust the command for your shell. See `examples/mcp.json` for JSON configuration used by compatible stdio clients. On Windows use escaped backslashes or absolute forward-slash paths in JSON. A client that only supports remote HTTP cannot use this server directly.

**Write mode requires two independent opt-ins:** configure the server with `--allow-write` and in Unity use **Tools → Unity MCP Tools → Allow Scene Writes**. Only enable this in a test scene or a version-controlled project you trust. Without the flag, write tools are not advertised. Turning off the editor bridge also disables write mode. Closing and reopening the editor resets the permission.

## Tool reference

| Tool | Arguments | Mode |
|---|---|---|
| unity_status | none | read |
| unity_scene_info | none | read |
| unity_hierarchy | limit (optional 1–500, default 200) | read |
| unity_selection | none | read |
| unity_get_object | instanceId | read |
| unity_create_primitive | name, primitive, optional position {x,y,z} | write, Undo |
| unity_set_transform | instanceId, one or more of position/rotation/scale {x,y,z} | write, Undo |
| unity_set_active | instanceId, active boolean | write, Undo |
| unity_save_scene | none | explicit save |

Hierarchy and selection return names, instance IDs, parent IDs, active states, local transforms and component type names. IDs are ephemeral and should be re-queried after scene changes or reloads. Primitive types: Cube, Sphere, Capsule, Cylinder, Plane, Quad. Rotation is local Euler degrees; coordinates are Unity units. Only the active loaded scene is inspected or modified. Prefab stage, compilation and play mode are not supported. A new unsaved scene must be saved manually before the save tool can work.

Example safe prompt: "Use unity_status and unity_hierarchy. Inspect the active scene. Do not change anything." With writes enabled: "Create a cube called TestCube at x=2, y=1, z=3. Don't save."

## Architecture and trust boundary

```
MCP client -- newline JSON-RPC/stdin+stdout --> Node server
                       |
            project/Library/UnityMcpTools/
               requests + responses
                       |
          Unity Editor main-thread update
```

- The editor publishes a short-lived heartbeat; requests include a session ID, expiry and UUID. Files are atomically published before processing.
- The Node server has a fixed tool allowlist and input validation; scene mutations are opt-in on both sides. No remote listener or code execution tool.
- It is a **local same-user trust boundary**, not an authentication sandbox. Anyone with write access to the Unity project's Library folder could tamper with the queue. Do not use a shared/untrusted directory or expose it over the network.
- Each request is claimed before execution; a timeout may leave an uncertain mutation result. Inspect before retrying. Disable the bridge when idle.
- Do not commit Unity's Library directory. No runtime code is packaged into player builds.
- The server targets handshake-based stdio MCP revisions 2024-11-05 through 2025-11-25. It does not implement the native stateless 2026-07-28 revision; newer clients must support legacy fallback.

## Tests

```bash
npm test
```

The automated suite checks schema validation, write policy, offline/stale status, a simulated editor request/response, timeout cleanup, and the real JSON-RPC subprocess. See [manual Unity test checklist](UNITY-TESTING.md) for work still required.

## Contribute

Please use a small reproduction scene, explain Unity version/OS, and run the Node tests. Contributions welcome for real Unity integration tests, richer hierarchy filtering, materials, prefabs, scene validation and newer MCP protocol support. Avoid tools that execute unrestricted scripts or bypass the write gates. See CONTRIBUTING.md and SECURITY.md.

## License

MIT. Unity and Claude are their respective owners' trademarks; this independent project is not affiliated with Unity or Anthropic. 
