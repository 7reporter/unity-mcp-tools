# Manual editor validation checklist

Not yet executed. Use a disposable, saved scene in an empty Unity 2022.3 LTS project, then repeat on the installed Unity 6 release and on OS versions you intend to support.

- [ ] Install the UPM package from disk; check Console for C# compiler errors.
- [ ] Confirm bridge is disabled by default after opening editor.
- [ ] Enable Bridge. Call unity_status, then inspect scene name/path with unity_scene_info.
- [ ] Create two objects manually; confirm hierarchy, parent IDs and selection results.
- [ ] With no server write flag, confirm write tools are hidden.
- [ ] Launch server with write flag but keep editor permission off; write call must fail.
- [ ] Enable Allow Scene Writes. Create a cube and inspect its position.
- [ ] Undo/redo creation, change transform, undo/redo, toggle active and undo/redo.
- [ ] Explicitly save the scene, reopen it, and verify expected changes.
- [ ] Open prefab stage, enter play mode, and confirm scene operations are unavailable.
- [ ] Disable bridge and confirm status goes offline. Repeat after closing Unity.
- [ ] Check domain reload (script recompilation), stale request protection and simultaneous MCP client calls.
- [ ] Check project with spaces/non-ASCII characters in the path.
