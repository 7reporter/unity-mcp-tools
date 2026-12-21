const string = (description, extra = {}) => ({type:'string',description,...extra});
const number = (description) => ({type:'number',description,minimum:-100000,maximum:100000});
const integer = (description, extra = {}) => ({type:'integer',description,...extra});
const object = (properties, required = []) => ({type:'object',properties,required,additionalProperties:false});
const vector = object({x:number('X'),y:number('Y'),z:number('Z')}, ['x','y','z']);
const instanceId = integer('Unity instance ID from the current scene hierarchy', {minimum:-2147483648,maximum:2147483647});
const define = (name, description, inputSchema, write = false, save = false) => ({
  name,description,inputSchema,annotations:{readOnlyHint:!write,destructiveHint:save,openWorldHint:false,idempotentHint:!write},write
});
export const tools = [
  define('unity_status','Check whether the local Unity editor bridge is online.',object({})),
  define('unity_scene_info','Get active scene name, path, dirty state and root count.',object({})),
  define('unity_hierarchy','List scene objects and transforms, up to 500 items.',object({limit:integer('Maximum objects to return (default 200)',{minimum:1,maximum:500})})),
  define('unity_selection','Get currently selected scene objects.',object({})),
  define('unity_get_object','Inspect a scene object using its instance ID.',object({instanceId},['instanceId'])),
  define('unity_create_primitive','Create an undoable primitive in the active scene. Requires write permissions.',object({name:string('Object name',{minLength:1,maxLength:100}),primitive:string('Primitive shape',{enum:['Cube','Sphere','Capsule','Cylinder','Plane','Quad']}),position:vector},['name','primitive']),true),
  define('unity_set_transform','Set local position, local Euler rotation in degrees and/or local scale; undoable.',object({instanceId,position:vector,rotation:vector,scale:vector},['instanceId']),true),
  define('unity_set_active','Set an active-scene object active or inactive; undoable.',object({instanceId,active:{type:'boolean'}},['instanceId','active']),true),
  define('unity_save_scene','Save the active existing scene to its current path. Does not choose a new file.',object({}),true,true)
];
export const publicTools = (allowWrite) => tools.filter(t=>allowWrite||!t.write).map(({write,...rest})=>rest);
export function validate(value,schema,path='arguments'){
  if(schema.type==='object'){
    if(!value || typeof value!=='object' || Array.isArray(value)) throw Error(path+' must be an object');
    for(const k of schema.required??[]) if(!Object.hasOwn(value,k)) throw Error(path+'.'+k+' is required');
    for(const [k,v] of Object.entries(value)){
      if(!Object.hasOwn(schema.properties,k)) throw Error(path+'.'+k+' is not allowed');
      validate(v,schema.properties[k],path+'.'+k);
    }
  }else if(schema.type==='string'){
    if(typeof value!=='string'||(schema.minLength!==undefined&&value.length<schema.minLength)||(schema.maxLength!==undefined&&value.length>schema.maxLength)||(schema.enum&&!schema.enum.includes(value))) throw Error(path+' is invalid');
  }else if(schema.type==='integer'||schema.type==='number'){
    if(typeof value!=='number'||!Number.isFinite(value)||(schema.type==='integer'&&!Number.isInteger(value))||(schema.minimum!==undefined&&value<schema.minimum)||(schema.maximum!==undefined&&value>schema.maximum)) throw Error(path+' is outside allowed numeric range');
  }else if(schema.type==='boolean'&&typeof value!=='boolean') throw Error(path+' must be a boolean');
}
export function getTool(name,args,allowWrite){
  const tool=tools.find(t=>t.name===name);
  if(!tool || (tool.write&&!allowWrite)) throw Error('Unknown or disabled tool: '+name);
  validate(args,tool.inputSchema);
  if(name==='unity_set_transform'&&!['position','rotation','scale'].some(k=>Object.hasOwn(args,k))) throw Error('At least one transform field is required');
  if(name==='unity_create_primitive'&&!args.name.trim()) throw Error('Object name cannot be blank');
  return tool;
}
