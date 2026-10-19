import {afterEach,expect,it,vi} from "vitest";
import {SandboxDirectory} from "./sandboxes.js";
import {withTestHarness} from "../../../test/helpers/test-app.js";
import {cloudroom} from "./commands.js";
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it("keeps upstream invitation policy by default and forwards explicit create retry identity",async()=>{
 const bodies:unknown[]=[];let response:unknown={codes:[],left:3,created:null};
 vi.stubGlobal("fetch",vi.fn(async(_url:string,init:RequestInit)=>{bodies.push(JSON.parse(init.body as string));return Response.json(response);}));
 const directory=new SandboxDirectory(async()=>({website:"https://segmentdock.test",userId:"owner",token:"synthetic-grant"}));
 expect(await directory.invites("list")).toMatchObject({inviteOnly:true,waiting:null});
 response={codes:[],left:3,created:null,waiting:null,inviteOnly:false};
 expect(await directory.invites("create","retry-id-1")).toMatchObject({inviteOnly:false});
 await directory.invites("create");expect(bodies).toEqual([{action:"list"},{action:"create",requestId:"retry-id-1"},{action:"create"}]);
});

it("validates native invitation retry identities and preserves empty legacy create requests",async()=>{
 await withTestHarness(async harness=>{
  const create=vi.spyOn(cloudroom(harness.deps).sandboxes,"invites").mockResolvedValue({codes:[],left:3,created:null,waiting:null,inviteOnly:false});
  const post=(body:unknown)=>harness.app.request("/api/v1/cloudroom/account/invites",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  expect((await post({requestId:"retry-id-1"})).status).toBe(200);expect(create).toHaveBeenLastCalledWith("create","retry-id-1");
  expect((await post({})).status).toBe(200);expect(create).toHaveBeenLastCalledWith("create",undefined);
  for(const body of [{requestId:"bad!"},{requestId:"x".repeat(81)},{requestId:"retry-id-1",owner:"foreign"}])expect((await post(body)).status).toBe(400);
  expect(create).toHaveBeenCalledTimes(2);
 });
});
