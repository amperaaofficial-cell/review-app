import React, { act } from "react";
import { createRoot } from "react-dom/client";
import Templates from "./Templates";
import { api } from "@/lib/api";
import { toast } from "sonner";
jest.mock("@/lib/api", () => ({ api:{post:jest.fn()},get:jest.fn(),errMsg:e=>e.message,fmtDate:d=>d }));
jest.mock("sonner",()=>({toast:{success:jest.fn(),error:jest.fn()}}));
const mockInvalidate=jest.fn();
jest.mock("@tanstack/react-query",()=>({
  useQueryClient:()=>({invalidateQueries:mockInvalidate}),
  useQuery:({queryKey})=>queryKey[0]==="templates" ? {data:{total:2,items:["one","two"].map(id=>({id,text:`Review ${id}`,rating:5,language:"en",tags:[],source:"manual",active:true}))}} : queryKey[0]==="stores-all" ? {data:[{id:"alpha",name:"Alpha"},{id:"beta",name:"Beta"}]} : queryKey[0]==="store-template-removal-preview" ? {data:queryKey[1] ? {store_id:queryKey[1],total:34,delete_count:32,unassign_count:2} : undefined} : {data:[]},
}));
jest.mock("@/console/kit",()=>({
  PageHeader:({title,actions})=><div><h1>{title}</h1>{actions}</div>,TableWrap:({children})=><div>{children}</div>,
  Pager:()=>null,Loading:()=>null,Empty:()=>null,Badge:({children,s})=><span>{children||s}</span>,
  Field:({children})=><div>{children}</div>,Toggle:({checked,onChange,testid})=><input type="checkbox" checked={!!checked} onChange={e=>onChange(e.target.checked)} data-testid={testid}/>,
  Modal:({open,title,desc,children})=>open?<div role="dialog"><h2>{title}</h2><p>{desc}</p>{children}</div>:null,
}));
let container,root;
const find=id=>container.querySelector(`[data-testid="${id}"]`);
const click=async el=>act(async()=>{el.click();});
beforeEach(async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;jest.clearAllMocks();api.post.mockResolvedValue({data:{deleted:2}});
  container=document.createElement("div");document.body.appendChild(container);root=createRoot(container);
  await act(async()=>root.render(<Templates/>));
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
test("bulk delete requires selection, confirms exact IDs and refreshes inventory",async()=>{
  expect(find("bulk-delete-templates-btn").disabled).toBe(true);
  await click(find("select-all-templates"));
  expect(find("bulk-delete-templates-btn").textContent).toContain("(2)");
  await click(find("bulk-delete-templates-btn"));
  expect(api.post).not.toHaveBeenCalled();
  expect(container.querySelector('[role="dialog"]').textContent).toContain("Remove 2 selected templates");
  await click(find("confirm-bulk-delete-templates"));
  expect(api.post).toHaveBeenCalledWith("/super/templates/bulk-delete",{template_ids:["one","two"]});
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(find("bulk-delete-templates-btn").disabled).toBe(true);
  for(const key of ["templates","stores","review-analytics"])expect(mockInvalidate).toHaveBeenCalledWith({queryKey:[key]});
});
test("cancel deletes nothing and keeps the selection",async()=>{
  await click(find("select-template-one"));await click(find("bulk-delete-templates-btn"));
  await click(Array.from(container.querySelectorAll("button")).find(b=>b.textContent==="Cancel"));
  expect(api.post).not.toHaveBeenCalled();expect(find("select-template-one").checked).toBe(true);
});
test("failure retains selection and confirmation for retry",async()=>{
  api.post.mockRejectedValue(new Error("Deletion failed"));
  await click(find("select-template-one"));await click(find("bulk-delete-templates-btn"));await click(find("confirm-bulk-delete-templates"));
  expect(toast.error).toHaveBeenCalledWith("Deletion failed");
  expect(find("select-template-one").checked).toBe(true);expect(find("confirm-bulk-delete-templates").disabled).toBe(false);
});
test("changing filters clears the deletion selection",async()=>{
  await click(find("select-all-templates"));await click(find("lang-dept-gu"));
  expect(find("bulk-delete-templates-btn").disabled).toBe(true);
});
const selectStore=async id=>act(async()=>{const select=find("filter-store");select.value=id;select.dispatchEvent(new Event("change",{bubbles:true}));});
test("store delete button appears only for a specific store and confirms all assignments",async()=>{
  expect(find("delete-all-store-reviews-btn")).toBeNull();await selectStore("alpha");
  await click(find("delete-all-store-reviews-btn"));
  const dialog=container.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("Alpha");expect(dialog.textContent).toContain("34 store reviews");
  expect(dialog.textContent).toContain("includes inherited global reviews");
  expect(api.post).not.toHaveBeenCalled();api.post.mockResolvedValue({data:{removed:34}});
  await click(find("confirm-delete-all-store-reviews"));
  expect(api.post).toHaveBeenCalledWith("/super/stores/alpha/templates/delete-all");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  for(const key of ["templates","stores","review-analytics"])expect(mockInvalidate).toHaveBeenCalledWith({queryKey:[key]});
  await selectStore("");expect(find("delete-all-store-reviews-btn")).toBeNull();
});
test("canceling store deletion leaves all reviews unchanged",async()=>{
  await selectStore("beta");await click(find("delete-all-store-reviews-btn"));
  await click(Array.from(container.querySelectorAll("button")).find(b=>b.textContent==="Cancel"));
  expect(api.post).not.toHaveBeenCalled();expect(find("filter-store").value).toBe("beta");
});
test("bulk toolbar lets admin select a store without filtering or selecting rows",async()=>{
  await click(find("delete-store-reviews-btn"));
  expect(find("confirm-delete-all-store-reviews").disabled).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
  await act(async()=>{const select=find("delete-store-select");select.value="alpha";select.dispatchEvent(new Event("change",{bubbles:true}));});
  expect(container.querySelector('[role="dialog"]').textContent).toContain("Alpha");
  expect(container.querySelector('[role="dialog"]').textContent).toContain("34 store reviews");
  expect(api.post).not.toHaveBeenCalled();
  await act(async()=>{const select=find("delete-store-select");select.value="beta";select.dispatchEvent(new Event("change",{bubbles:true}));});
  api.post.mockResolvedValue({data:{removed:34,deleted:32,unassigned:2}});
  await click(find("confirm-delete-all-store-reviews"));
  expect(api.post).toHaveBeenCalledWith("/super/stores/beta/templates/delete-all");
  expect(find("filter-store").value).toBe("");
});
test("clearing the store selection prevents deletion",async()=>{
  await selectStore("alpha");await click(find("delete-all-store-reviews-btn"));
  await act(async()=>{const select=find("delete-store-select");select.value="";select.dispatchEvent(new Event("change",{bubbles:true}));});
  expect(find("confirm-delete-all-store-reviews").disabled).toBe(true);
  await click(find("confirm-delete-all-store-reviews"));
  expect(api.post).not.toHaveBeenCalled();
});
test("store deletion failures keep confirmation available for retry",async()=>{
  api.post.mockRejectedValue(new Error("Store deletion failed"));await selectStore("alpha");
  await click(find("delete-all-store-reviews-btn"));await click(find("confirm-delete-all-store-reviews"));
  expect(toast.error).toHaveBeenCalledWith("Store deletion failed");
  expect(find("confirm-delete-all-store-reviews").disabled).toBe(false);
});
test("selected-store bulk deletion carries store context instead of deleting other stores' reviews",async()=>{
  await selectStore("alpha");await click(find("select-template-one"));await click(find("bulk-delete-templates-btn"));
  expect(container.querySelector('[role="dialog"]').textContent).toContain("removed only from this store");
  await click(find("confirm-bulk-delete-templates"));
  expect(api.post).toHaveBeenCalledWith("/super/templates/bulk-delete",{template_ids:["one"],store_id:"alpha"});
});
test("unscoped bulk deletion reports protected shared reviews",async()=>{
  api.post.mockResolvedValue({data:{deleted:0,unassigned:0,skipped:2}});
  await click(find("select-all-templates"));await click(find("bulk-delete-templates-btn"));await click(find("confirm-bulk-delete-templates"));
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("2 shared reviews protected"));
});


test("CSV selection disables sharing and submits only the chosen store",async()=>{
  await click(find("import-csv-btn"));
  expect(find("csv-global-toggle").checked).toBe(true);
  await click(find("csv-stores").querySelector('input[type="checkbox"]'));
  expect(find("csv-global-toggle").checked).toBe(false);
  const input=find("csv-file-input");
  await act(async()=>{
    Object.defineProperty(input,"files",{value:[new File(["rating,text\n5,Review"],"reviews.csv",{type:"text/csv"})]});
    input.dispatchEvent(new Event("change",{bubbles:true}));
  });
  api.post.mockResolvedValue({data:{summary:{new:1,duplicate:0,invalid:0},rows:[]}});
  await click(find("csv-preview-btn"));
  const preview=api.post.mock.calls[0][1];
  expect(preview.get("is_global")).toBe("false");
  expect(preview.get("store_ids")).toBe("alpha");
  api.post.mockResolvedValue({data:{created:1,skipped:0,invalid:0}});
  await click(find("csv-import-confirm-btn"));
  const imported=api.post.mock.calls[1][1];
  expect(imported.get("is_global")).toBe("false");
  expect(imported.get("store_ids")).toBe("alpha");
});

test("switching a CSV import back to shared clears store targeting",async()=>{
  await click(find("import-csv-btn"));
  await click(find("csv-stores").querySelector('input[type="checkbox"]'));
  await click(find("csv-global-toggle"));
  expect(find("csv-global-toggle").checked).toBe(true);
  expect(find("csv-stores").querySelector('input[type="checkbox"]').checked).toBe(false);
});
