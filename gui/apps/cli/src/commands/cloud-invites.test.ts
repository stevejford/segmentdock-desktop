import {Command} from "commander";
import {afterEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({list:vi.fn(),create:vi.fn()}));
vi.mock("../client.js",()=>({createCliBbSdk:()=>({cloudroom:{invites:mocks.list,createInvite:mocks.create}})}));
import {registerCloudCommands} from "./cloudroom.js";
afterEach(()=>vi.restoreAllMocks());
it("requires a retry identity for creating a referral and passes it unchanged through the CLI",async()=>{
 mocks.create.mockResolvedValue({codes:[],left:2,created:"fixture",waiting:null,inviteOnly:false});
 const log=vi.spyOn(console,"log").mockImplementation(()=>{}),program=new Command();program.exitOverride();registerCloudCommands(program,()=>"http://localhost:1234");
 await program.parseAsync(["cloud","invites","create","--request-id","retry-id-1","--json"],{from:"user"});expect(mocks.create).toHaveBeenCalledWith({requestId:"retry-id-1"});expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({inviteOnly:false});
 const missing=new Command().exitOverride();missing.configureOutput({writeErr:()=>{}});registerCloudCommands(missing,()=>"http://localhost:1234");
 await expect(missing.parseAsync(["cloud","invites","create"],{from:"user"})).rejects.toMatchObject({code:"commander.missingMandatoryOptionValue"});
});
it("lists invitation policy and links through JSON without creating a code",async()=>{
 mocks.create.mockClear();mocks.list.mockResolvedValue({codes:[],left:3,created:null,waiting:null,inviteOnly:false});const log=vi.spyOn(console,"log").mockImplementation(()=>{}),program=new Command();registerCloudCommands(program,()=>"http://localhost:1234");
 await program.parseAsync(["cloud","invites","list","--json"],{from:"user"});expect(mocks.list).toHaveBeenCalled();expect(mocks.create).not.toHaveBeenCalled();expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({left:3,inviteOnly:false});
});
