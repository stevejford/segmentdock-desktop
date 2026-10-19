import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cloudroomCommands, cloudroomThreads, createThread, getThread } from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { CloudroomClient } from "../../src/services/cloudroom/client.js";
import { binding, command, commands, saveBinding } from "../../src/services/cloudroom/store.js";
import * as fork from "../../src/services/cloudroom/fork.js";
import * as copy from "../../src/services/cloudroom/project-copy.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const model="gpt-6.1-sol";
async function fixture(relay:boolean,parentShared=false,liveRelay=relay,parentRelay=liveRelay) {
 const harness=await createTestAppHarness();const {host}=seedHostSession(harness.deps);const {project}=seedProjectWithSource(harness.deps,{hostId:host.id});
 const parent=createThread(harness.db,harness.hub,{projectId:project.id,executionTarget:"cloud",providerId:"codex",title:"Parent",status:"idle"});
 const child=createThread(harness.db,harness.hub,{projectId:project.id,executionTarget:"cloud",providerId:"codex",parentThreadId:parent.id,title:"Child",status:"pending"});
 for(const thread of [parent,child])harness.db.insert(cloudroomThreads).values({threadId:thread.id,coreUrl:`sandbox:${thread.id===parent.id&&parentShared?"shared-root":thread.id}`,sessionId:thread.id===parent.id?"cr_parent":null,startRequestId:`start_${thread.id}`,model,reasoning:"medium"}).run();
 harness.db.insert(cloudroomCommands).values({id:`first_${child.id}`,threadId:child.id,command:"prompt",state:"sending",input:JSON.stringify({text:"Do the child task",code_from:parent.id}),createdAt:Date.now()}).run();
 await writeFile(join(harness.config.dataDir,"cloudroom.json"),JSON.stringify({account:{id:"11111111-1111-4111-8111-111111111111",email:"delegation@example.test"},websiteUrl:"http://127.0.0.1:9",sandboxToken:"a".repeat(64)}),{mode:0o600});
 const catalog={version:1,repository:"/code",stop:true,resume:true,launch_settings:true,direct_workspaces:true,root_workspace:true,relay,harnesses:[{id:"codex",model,service_tier:true,models:[{model,reasoning_levels:["medium"]}]}]};
 const calls:Array<{url:string;body:any}>=[];const order:string[]=[];
 let answer:(input:any)=>Promise<Response>=async()=>Response.json({},{status:202});
 vi.stubGlobal("fetch",vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{
  const url=String(input),body=init?.body?JSON.parse(String(init.body)):null;calls.push({url,body});
  if(url.endsWith("/v1/capabilities"))return Response.json({...catalog,relay:url.startsWith("https://parent-core.example.test/")?parentRelay:liveRelay});
  if(url.endsWith("/v1/ready"))return Response.json({ready:true});
  if(url.endsWith("/v1/health"))return Response.json({});
  if(url.endsWith("/v1/sessions")){order.push("start");return Response.json({session_id:`cr_${body.request_id}`,receipt:{request_id:body.request_id,command:"start",input:body,state:"accepted"},saving:{}},{status:202});}
  if(url.endsWith("/prompts")){order.push("prompt");return Response.json({session_id:url.split("/").at(-2),receipt:{request_id:body.request_id,command:"prompt",input:body,state:"accepted"},saving:{}},{status:202});}
  if(url.endsWith("/workspace"))return Response.json({path:"/code",branch:null,head:null});
  if(url.endsWith("/v1/vm/run")){order.push(Buffer.from(body.stdin??"","hex").toString());return Response.json({code:0,stdout:"",stderr:"",truncated:false});}
  if(url.includes("/children/"))return answer(body);
  throw new Error(`Unexpected fixture request ${url}`);
 }));
 const service=cloudroom(harness.deps);
 Object.assign(service,{stopped:false,syncLogins:async()=>{},uploadMacConfig:async()=>{},syncLabel:()=>{},follow:()=>{},selectOnboardingProject:async()=>{},newThreadsInSandboxes:async()=>true,ensureBranch:async(_id:string,first:boolean)=>{order.push(first?"branch-before":"branch-after");}});
 vi.spyOn(service,"start").mockImplementation(()=>{});vi.spyOn(service.sandboxes,"connection").mockImplementation(async thread=>({url:thread===parent.id?"https://parent-core.example.test":"https://core.example.test",token:"x".repeat(64)}));vi.spyOn(service.sandboxes,"capabilities").mockResolvedValue(catalog);
 vi.spyOn(copy,"planProjectCopy").mockResolvedValue(null);vi.spyOn(fork,"threadCode").mockResolvedValue({data:Buffer.from("snapshot"),origin:""});vi.spyOn(fork,"landForkCode").mockImplementation(async()=>{order.push("land");return null;});
 return {harness,parent,child,service,calls,order,catalog,answer:(fn:typeof answer)=>{answer=fn;},cleanup:async()=>{service.stop();await harness.cleanup();}};
}

it.each([
 {relay:true,shared:false,live:true,parent:true,relayed:true},
 {relay:false,shared:false,live:false,parent:false,relayed:false},
 {relay:true,shared:true,live:true,parent:true,relayed:false},
 {relay:false,shared:false,live:true,parent:true,relayed:true},
 {relay:true,shared:false,live:false,parent:true,relayed:false},
 {relay:true,shared:false,live:true,parent:false,relayed:false},
])("binds the exact parent only when both actual Cores support relay, independently of the model catalog (%j)",async options=>{
 const f=await fixture(options.relay,options.shared,options.live,options.parent);
 try {
  await (f.service as any).deliver(f.child.id);
  const start=f.calls.find(call=>call.url.endsWith("/v1/sessions"));expect(start?.body).toMatchObject({request_id:`start_${f.child.id}`,model,reasoning:"medium"});
  expect(start?.body.parent_thread).toBe(options.relayed?f.parent.id:undefined);
  expect(JSON.parse(command(f.harness.db,`first_${f.child.id}`)!.input).parent_thread).toBe(options.relayed?f.parent.id:undefined);
  const parentConnections=vi.mocked(f.service.sandboxes.connection).mock.calls.filter(([id])=>id===f.parent.id);
  expect(parentConnections).toHaveLength(options.shared?0:1);expect(parentConnections.every(call=>call[2]===false)).toBe(true);
  expect(f.order.indexOf("copying")).toBeGreaterThan(-1);expect(f.order.indexOf("copying")).toBeLessThan(f.order.indexOf("prompt"));
  await vi.waitFor(()=>expect(f.order).toContain("ready"));expect(f.order.indexOf("branch-after")).toBeGreaterThan(f.order.indexOf("land"));expect(f.order.indexOf("ready")).toBeGreaterThan(f.order.indexOf("branch-after"));
  saveBinding(f.harness.db,f.parent.id,{queuePaused:true});vi.spyOn(f.service as any,"deliver").mockResolvedValue(undefined);
  for(let i=0;i<2;i++)(f.service as any).noticeCloudParent(f.child.id,"completed","turn-one");
  expect(commands(f.harness.db,f.parent.id)).toHaveLength(options.relayed?0:1);expect(binding(f.harness.db,f.parent.id)?.queuePaused).toBe(true);
  (f.service as any).noticeCloudParent(f.child.id,"not_started","start","Account unavailable");expect(commands(f.harness.db,f.parent.id)).toHaveLength(options.relayed?1:2);
 } finally {await f.cleanup();}
});

it("keeps a child waiting until Core confirms, reuses its request on replay, and preserves requested service tier",async()=>{
 const f=await fixture(true);
 try {
  vi.spyOn(f.service as any,"deliver").mockResolvedValue(undefined);
  let accept!:(value:Response)=>void;f.answer(async()=>new Promise(resolve=>{accept=resolve;}));
  const input={id:"spawn-one",prompt:"Check synthetic files",provider:"codex",model,reasoning:"medium",title:"Worker",service_tier:"fast"};
  const record={sequence:1,session_id:"cr_parent",kind:"child_request",data:input};
  const work=(f.service as any).ownSandboxChild(binding(f.harness.db,f.parent.id),new CloudroomClient({url:"https://core.example.test",token:"x".repeat(64)}),record);
  await vi.waitFor(()=>expect(accept).toBeTypeOf("function"));
  const requestId=`child_${createHash("sha256").update(`${f.parent.id}:spawn-one`).digest("hex").slice(0,40)}`;
  const row=f.harness.db.select().from(cloudroomThreads).all().find(row=>row.startRequestId===requestId)!;
  expect(row.coreUrl).toBe(`sandbox:${row.threadId}`);expect(getThread(f.harness.db,row.threadId)?.parentThreadId).toBe(f.parent.id);
  expect(JSON.parse(command(f.harness.db,`first_${row.threadId}`)!.input)).toMatchObject({code_from:f.parent.id,awaiting_core:true,service_tier:"fast"});
  expect(f.calls.filter(call=>call.url.endsWith("/v1/sessions"))).toHaveLength(0);
  accept(Response.json({},{status:202}));await work;
  expect(JSON.parse(command(f.harness.db,`first_${row.threadId}`)!.input).awaiting_core).toBeUndefined();
  f.answer(async()=>Response.json({},{status:202}));await (f.service as any).ownSandboxChild(binding(f.harness.db,f.parent.id),new CloudroomClient({url:"https://core.example.test",token:"x".repeat(64)}),record);
  expect(f.harness.db.select().from(cloudroomThreads).all().filter(row=>row.startRequestId===requestId)).toHaveLength(1);
 } finally {await f.cleanup();}
});

it("archives an unconfirmed own-sandbox child without clearing its start fence when Core has already chosen its fallback",async()=>{
 const f=await fixture(false);
 try {
  const deliver=vi.spyOn(f.service as any,"deliver").mockResolvedValue(undefined),archive=vi.fn();Object.assign(f.service,{archiveRequest:archive});
  f.answer(async()=>Response.json({error:"Decision already made"},{status:409}));
  await (f.service as any).ownSandboxChild(binding(f.harness.db,f.parent.id),new CloudroomClient({url:"https://core.example.test",token:"x".repeat(64)}),{sequence:1,session_id:"cr_parent",kind:"child_request",data:{id:"expired",prompt:"Do not duplicate",provider:"codex",model,title:"Fallback"}});
  const row=f.harness.db.select().from(cloudroomThreads).all().find(row=>row.threadId!==f.parent.id&&row.threadId!==f.child.id)!;
  expect(archive).toHaveBeenCalledExactlyOnceWith(row.threadId);expect(JSON.parse(command(f.harness.db,`first_${row.threadId}`)!.input).awaiting_core).toBe(true);
  expect(f.calls.filter(call=>call.url.endsWith("/v1/sessions"))).toHaveLength(0);expect(deliver.mock.calls.filter(([id])=>id===row.threadId)).toHaveLength(1);
 } finally {await f.cleanup();}
});
