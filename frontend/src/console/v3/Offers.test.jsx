import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {Offers} from "./Engage";
import {api} from "@/lib/api";
const mockInvalidate=jest.fn();let mockCrud;
jest.mock("@tanstack/react-query",()=>({useQueryClient:()=>({invalidateQueries:mockInvalidate}),useQuery:()=>({})}));
jest.mock("@/lib/api",()=>({api:{post:jest.fn()},get:jest.fn(),fmtDateTime:d=>d}));
jest.mock("@/console/v3/kitv3",()=>({Guard:({children})=>children({can:()=>true}),Crud:props=>{mockCrud=props;return <div>{props.fields.map(f=><span key={f.k}>{f.l}</span>)}</div>},run:async fn=>fn(),dt:value=>value||"",toIso:value=>value||null}));
jest.mock("@/console/TablePagination",()=>({usePagedTableQuery:()=>({data:[{id:"claim",title:"Welcome offer",code:"ABC123",status:"redeemed",points_awarded:25,balance:25,customer:{name:"Customer A",email:"customer@test.com"}}],paging:{}})}));
jest.mock("@/console/kit",()=>({TableWrap:({children})=><div>{children}</div>,Badge:()=>null,Empty:()=>null}));
let container,root;
beforeEach(async()=>{global.IS_REACT_ACT_ENVIRONMENT=true;jest.clearAllMocks();container=document.createElement("div");document.body.append(container);root=createRoot(container);await act(async()=>root.render(<Offers storeId="store-a"/>));});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
test("offers carry automatic claim points and show customer redemption history",()=>{
 expect(container.textContent).toContain("Points awarded when claimed");
 expect(container.textContent).toContain("Customer A");expect(container.textContent).toContain("Welcome offer");
 expect(mockCrud.toBody({title:"Offer",kind:"percent",value:10,points_on_claim:"25",eligibility:"all"}).points_on_claim).toBe(25);
 expect(container.textContent).not.toContain("Points per visit");
});
test("redeeming displays the customer receipt and refreshes claim history",async()=>{
 const input=container.querySelector('[data-testid="offer-redeem-input"]');
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"ABC123");input.dispatchEvent(new Event("input",{bubbles:true}));});
 api.post.mockResolvedValue({data:{title:"Welcome offer",code:"ABC123",points_awarded:25,customer:{name:"Customer A",email:"customer@test.com"}}});
 await act(async()=>container.querySelector('[data-testid="offer-redeem-btn"]').click());
 const receipt=container.querySelector('[role="status"]');expect(receipt.textContent).toContain("customer@test.com");expect(receipt.textContent).toContain("25 points");
 expect(mockInvalidate).toHaveBeenCalledWith({queryKey:["offer-claims","store-a"]});
});
