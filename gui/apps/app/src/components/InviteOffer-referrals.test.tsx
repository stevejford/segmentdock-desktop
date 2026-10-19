// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {Provider} from "jotai";
import {afterEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({fetch:vi.fn(),copy:vi.fn()}));
vi.mock("@/hooks/queries/cloudroom-queries",()=>({useCloudroomAccount:()=>({data:{account:{id:"referral-owner"}}})}));
vi.mock("@/lib/app-surface",()=>({fetchWithAppSurface:mocks.fetch}));
vi.mock("@/lib/clipboard",()=>({copyToClipboardWithToast:mocks.copy}));
afterEach(()=>{cleanup();localStorage.clear();vi.clearAllMocks();});
async function open(){
 const {InviteOffer,InviteSettingsCard}=await import("./InviteOffer");
 render(<Provider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><InviteSettingsCard/><InviteOffer/></QueryClientProvider></Provider>);
 fireEvent.click(await screen.findByRole("button",{name:"Invite a friend"}));await screen.findByRole("dialog");
}
it("uses honest open-signup copy, retries the same persisted request and copies the full URL while abbreviating long labels",async()=>{
 const initial={codes:[],left:3,created:null,waiting:null,inviteOnly:false},code="ab12"+"c".repeat(56)+"de34",url="https://segmentdock.test/i/"+code;
 let count=0;const posts:unknown[]=[];
 mocks.fetch.mockImplementation(async(_path:string,init?:RequestInit)=>{
  if(init?.method!=="POST")return Response.json(initial);
  posts.push(JSON.parse(init.body as string));count++;return count===1?Response.json({message:"Connection lost"},{status:503}):Response.json({...initial,codes:[{code,url,used:false}],left:2,created:code});
 });
 await open();expect(screen.getByText("Sign-up is open. Share up to 3 referral invitations.")).toBeTruthy();expect(screen.queryByText(/invite-only/)).toBeNull();expect(screen.queryByText(/Cloudroom/)).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Create my ticket"}));await screen.findByText("Connection lost");
 const pending=localStorage.getItem("segmentdock.invites.pending:referral-owner");expect(pending).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"Create my ticket"}));await screen.findByRole("button",{name:"Copy link"});
 expect(posts).toEqual([{requestId:pending},{requestId:pending}]);expect(localStorage.getItem("segmentdock.invites.pending:referral-owner")).toBeNull();
 expect(screen.getAllByText("ab12…de34").length).toBeGreaterThan(0);expect(screen.queryByText(code)).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Copy link"}));await waitFor(()=>expect(mocks.copy).toHaveBeenCalledWith(url,{successMessage:"Invite link copied"}));
});
it("keeps upstream invite-only copy and legacy create body when the website omits its policy field",async()=>{
 mocks.fetch.mockImplementation(async()=>Response.json({codes:[],left:3,created:null,waiting:null}));
 await open();expect(screen.getByText("It's invite-only. Share it with up to 3 friends.")).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"Create my ticket"}));await waitFor(()=>expect(mocks.fetch.mock.calls.some(([,init])=>init?.method==="POST")).toBe(true));
 expect(JSON.parse(mocks.fetch.mock.calls.find(([,init])=>init?.method==="POST")![1].body)).toEqual({});
});
