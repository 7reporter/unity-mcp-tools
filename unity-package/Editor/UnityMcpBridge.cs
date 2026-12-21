using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Faevex.UnityMcp
{
    [InitializeOnLoad]
    internal static class UnityMcpBridge
    {
        private const string EnabledKey = "Faevex.UnityMcp.Enabled";
        private const string WriteKey = "Faevex.UnityMcp.Write";
        private const string Menu = "Tools/Unity MCP Tools/";
        private static readonly string Root = Path.Combine(Path.GetDirectoryName(Application.dataPath), "Library", "UnityMcpTools");
        private static readonly string Session = Guid.NewGuid().ToString("N");
        private static double nextPoll, nextHeartbeat, nextCleanup;
        private static bool Enabled => SessionState.GetBool(EnabledKey, false);
        private static bool WriteEnabled => Enabled && SessionState.GetBool(WriteKey, false);
        private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        [Serializable] private class Heartbeat { public string session, editorVersion; public long timeMs; public bool writeEnabled; }
        [Serializable] private class Request { public string id, session, tool, argsJson; public long expiresAt; }
        [Serializable] private class Response { public string id, dataJson, error; public bool ok; }
        [Serializable] private class Vec { public float x,y,z; public Vector3 Value => new Vector3(x,y,z); }
        [Serializable] private class Args { public string name, primitive; public int instanceId, limit; public bool active; public Vec position, rotation, scale; }
        [Serializable] private class SceneInfo { public string name,path; public bool dirty; public int rootCount; }
        [Serializable] private class ObjectInfo { public int instanceId,parentId; public string name; public bool activeSelf,activeInHierarchy; public Vector3 position,rotation,scale; public string[] components; }
        [Serializable] private class ObjectList { public ObjectInfo[] objects; public bool truncated; }
        [Serializable] private class Saved { public bool saved; public string path; }

        static UnityMcpBridge()
        {
            EditorApplication.update += Tick;
            EditorApplication.quitting += Disable;
            AssemblyReloadEvents.beforeAssemblyReload += RemoveHeartbeat;
        }

        [MenuItem(Menu + "Bridge", false, 100)]
        private static void ToggleBridge()
        {
            if (Enabled) { Disable(); return; }
            try {
                Directory.CreateDirectory(Path.Combine(Root, "requests"));
                Directory.CreateDirectory(Path.Combine(Root, "responses"));
                SessionState.SetBool(EnabledKey, true);
                SessionState.SetBool(WriteKey, false);
                nextHeartbeat = nextPoll = 0;
                WriteHeartbeat();
                Debug.Log("[Unity MCP Tools] Local bridge enabled (read-only).");
            } catch (Exception e) { Disable(); Debug.LogError("[Unity MCP Tools] " + e.Message); }
        }
        [MenuItem(Menu + "Bridge", true)]
        private static bool ValidateBridge() { UnityEditor.Menu.SetChecked(Menu + "Bridge", Enabled); return true; }

        [MenuItem(Menu + "Allow Scene Writes", false, 101)]
        private static void ToggleWrite()
        {
            if (!Enabled) return;
            if (WriteEnabled) SessionState.SetBool(WriteKey, false);
            else if (EditorUtility.DisplayDialog("Enable Unity MCP writes?", "Local MCP clients can create primitives, edit transforms, toggle objects and explicitly save the active scene. Only enable when you trust the local client.", "Enable", "Cancel"))
                SessionState.SetBool(WriteKey, true);
            nextHeartbeat = 0;
        }
        [MenuItem(Menu + "Allow Scene Writes", true)]
        private static bool ValidateWrites() { UnityEditor.Menu.SetChecked(Menu + "Allow Scene Writes", WriteEnabled); return Enabled; }

        private static void Disable()
        {
            SessionState.SetBool(EnabledKey, false);
            SessionState.SetBool(WriteKey, false);
            RemoveHeartbeat();
        }
        private static void RemoveHeartbeat() {
            try { File.Delete(Path.Combine(Root, "heartbeat.json")); } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }

        private static void AtomicWrite(string file, string data)
        {
            string tmp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try {
                File.WriteAllText(tmp,data);
                if (File.Exists(file)) File.Replace(tmp,file,null);
                else File.Move(tmp,file);
            } finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }
        private static void WriteHeartbeat()
        {
            AtomicWrite(Path.Combine(Root,"heartbeat.json"),JsonUtility.ToJson(new Heartbeat {
                session=Session, timeMs=Now, editorVersion=Application.unityVersion, writeEnabled=WriteEnabled
            }));
        }

        private static void Tick()
        {
            if (!Enabled || EditorApplication.isCompiling || EditorApplication.isPlayingOrWillChangePlaymode) return;
            var t=EditorApplication.timeSinceStartup;
            if(t<nextPoll) return;
            nextPoll=t+0.15;
            try {
                Directory.CreateDirectory(Path.Combine(Root,"requests"));
                Directory.CreateDirectory(Path.Combine(Root,"responses"));
                if(t>=nextHeartbeat){nextHeartbeat=t+1;WriteHeartbeat();}
                int count=0;
                foreach(var file in Directory.EnumerateFiles(Path.Combine(Root,"requests"),"*.json")){
                    if(count++>=4) break;
                    Process(file);
                }
                if(t>=nextCleanup){
                    nextCleanup=t+60;
                    CleanupResponses();
                }
            } catch(Exception e) { Debug.LogWarning("[Unity MCP Tools] "+e.Message); nextPoll=t+2; }
        }

        private static void CleanupResponses()
        {
            foreach (var file in Directory.EnumerateFiles(Path.Combine(Root,"responses"),"*.json")){
                if(Guid.TryParse(Path.GetFileNameWithoutExtension(file),out _) && File.GetLastWriteTimeUtc(file)<DateTime.UtcNow.AddMinutes(-2))
                    File.Delete(file);
            }
        }

        private static void Process(string file)
        {
            string id=Path.GetFileNameWithoutExtension(file);
            if(!Guid.TryParse(id,out _)) return;
            var response=new Response{id=id};
            try {
                if(new FileInfo(file).Length>32768) throw new InvalidOperationException("Request too large");
                var request=JsonUtility.FromJson<Request>(File.ReadAllText(file));
                File.Delete(file); // claim before executing; no implicit retries
                if(request==null||request.id!=id||request.session!=Session) throw new InvalidOperationException("Invalid or stale session");
                if(request.expiresAt<Now||request.expiresAt>Now+60000) throw new InvalidOperationException("Expired or invalid request");
                var args=JsonUtility.FromJson<Args>(request.argsJson??"{}")??new Args();
                response.dataJson=Dispatch(request.tool,args);
                response.ok=true;
            } catch(Exception e) { response.error=e.Message; try {File.Delete(file);} catch {} }
            AtomicWrite(Path.Combine(Root,"responses",id+".json"),JsonUtility.ToJson(response));
        }

        private static Scene ActiveScene()
        {
            var scene=SceneManager.GetActiveScene();
            if(!scene.IsValid()||!scene.isLoaded) throw new InvalidOperationException("No loaded active scene");
            if(PrefabStageUtility.GetCurrentPrefabStage()!=null) throw new InvalidOperationException("Exit prefab stage before using scene tools");
            return scene;
        }
        private static void RequireWrite()
        {
            if(!WriteEnabled) throw new InvalidOperationException("Enable Allow Scene Writes in the Unity MCP Tools menu");
            if(EditorApplication.isPlayingOrWillChangePlaymode) throw new InvalidOperationException("Scene writes are disabled in play mode");
        }
        private static GameObject Find(int id,Scene scene)
        {
            var go=EditorUtility.InstanceIDToObject(id) as GameObject;
            if(go==null||go.scene!=scene||EditorUtility.IsPersistent(go)) throw new InvalidOperationException("Object not found in the active scene");
            return go;
        }
        private static ObjectInfo Describe(GameObject go)
        {
            var t=go.transform;
            var components=new List<string>();
            foreach(var c in go.GetComponents<Component>()) components.Add(c==null?"MissingScript":c.GetType().Name);
            return new ObjectInfo {
                instanceId=go.GetInstanceID(), parentId=t.parent==null?0:t.parent.gameObject.GetInstanceID(), name=go.name,
                activeSelf=go.activeSelf,activeInHierarchy=go.activeInHierarchy,
                position=t.localPosition, rotation=t.localEulerAngles, scale=t.localScale, components=components.ToArray()
            };
        }
        private static ObjectList Hierarchy(Scene scene,int limit)
        {
            limit=limit<=0?200:Math.Min(limit,500);
            var result=new List<ObjectInfo>();
            var stack=new Stack<Transform>();
            var roots=scene.GetRootGameObjects();
            for(int i=roots.Length-1;i>=0;i--) stack.Push(roots[i].transform);
            while(stack.Count>0 && result.Count<limit){
                var t=stack.Pop();
                result.Add(Describe(t.gameObject));
                for(int i=t.childCount-1;i>=0;i--) stack.Push(t.GetChild(i));
            }
            return new ObjectList{objects=result.ToArray(),truncated=stack.Count>0};
        }
        private static Vector3 Checked(Vec v)
        {
            var x=v.Value;
            if(float.IsNaN(x.x)||float.IsNaN(x.y)||float.IsNaN(x.z)||float.IsInfinity(x.x)||float.IsInfinity(x.y)||float.IsInfinity(x.z)||
               Mathf.Abs(x.x)>100000||Mathf.Abs(x.y)>100000||Mathf.Abs(x.z)>100000) throw new InvalidOperationException("Invalid vector");
            return x;
        }

        private static string Dispatch(string tool,Args a)
        {
            var scene=ActiveScene();
            switch(tool){
                case "unity_scene_info":
                    return JsonUtility.ToJson(new SceneInfo{name=scene.name,path=scene.path,dirty=scene.isDirty,rootCount=scene.rootCount});
                case "unity_hierarchy":
                    return JsonUtility.ToJson(Hierarchy(scene,a.limit));
                case "unity_selection":
                    var selection=new List<ObjectInfo>();
                    bool truncated=false;
                    foreach(var selectedObject in Selection.gameObjects) if(selectedObject!=null&&selectedObject.scene==scene&&!EditorUtility.IsPersistent(selectedObject)){
                        if(selection.Count==500){truncated=true;break;} selection.Add(Describe(selectedObject));
                    }
                    return JsonUtility.ToJson(new ObjectList{objects=selection.ToArray(),truncated=truncated});
                case "unity_get_object":
                    return JsonUtility.ToJson(Describe(Find(a.instanceId,scene)));
                case "unity_create_primitive":
                    RequireWrite();
                    if(string.IsNullOrWhiteSpace(a.name)||a.name.Length>100) throw new InvalidOperationException("Invalid object name");
                    if(!Enum.TryParse<PrimitiveType>(a.primitive,false,out var primitive)||!Enum.IsDefined(typeof(PrimitiveType),primitive)||primitive.ToString()!=a.primitive) throw new InvalidOperationException("Invalid primitive");
                    Vector3 pos=a.position==null?Vector3.zero:Checked(a.position);
                    var created=GameObject.CreatePrimitive(primitive);
                    created.name=a.name;
                    created.transform.position=pos;
                    Undo.RegisterCreatedObjectUndo(created,"MCP Create Primitive");
                    EditorSceneManager.MarkSceneDirty(scene);
                    return JsonUtility.ToJson(Describe(created));
                case "unity_set_transform":
                    RequireWrite();
                    var go=Find(a.instanceId,scene);
                    var p=a.position==null?go.transform.localPosition:Checked(a.position);
                    var r=a.rotation==null?go.transform.localEulerAngles:Checked(a.rotation);
                    var s=a.scale==null?go.transform.localScale:Checked(a.scale);
                    if(a.position==null&&a.rotation==null&&a.scale==null) throw new InvalidOperationException("No transform field provided");
                    Undo.RecordObject(go.transform,"MCP Set Transform");
                    if(a.position!=null) go.transform.localPosition=p;
                    if(a.rotation!=null) go.transform.localEulerAngles=r;
                    if(a.scale!=null) go.transform.localScale=s;
                    PrefabUtility.RecordPrefabInstancePropertyModifications(go.transform);
                    EditorSceneManager.MarkSceneDirty(scene);
                    return JsonUtility.ToJson(Describe(go));
                case "unity_set_active":
                    RequireWrite();
                    var target=Find(a.instanceId,scene);
                    Undo.RecordObject(target,"MCP Set Active");
                    target.SetActive(a.active);
                    PrefabUtility.RecordPrefabInstancePropertyModifications(target);
                    EditorSceneManager.MarkSceneDirty(scene);
                    return JsonUtility.ToJson(Describe(target));
                case "unity_save_scene":
                    RequireWrite();
                    if(string.IsNullOrEmpty(scene.path)) throw new InvalidOperationException("Save the scene manually for the first time");
                    if(!EditorSceneManager.SaveScene(scene)) throw new InvalidOperationException("Unity did not save the scene");
                    return JsonUtility.ToJson(new Saved{saved=true,path=scene.path});
                default:throw new InvalidOperationException("Unsupported tool");
            }
        }
    }
}
