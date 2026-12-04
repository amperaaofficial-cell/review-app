import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import Login from "./Login";
import {api} from "@/lib/api";
const mockNavigate=jest.fn();
jest.mock("react-router-dom",()=>({useNavigate:()=>mockNavigate,useSearchParams:()=>[new URLSearchParams()]}));
jest.mock("@/lib/api",()=>({api:{post:jest.fn()},errMsg:e=>e.message}));
let container,root,client;
beforeEach(async()=>{global.IS_REACT_ACT_ENVIRONMENT=true;jest.clearAllMocks();container=document.createElement("div");document.body.append(container);root=createRoot(container);client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});await act(async()=>root.render(<QueryClientProvider client={client}><Login/></QueryClientProvider>));});
afterEach(async()=>{await act(async()=>root.unmount());client.clear();container.remove();});
test.each([["store_admin","/admin"],["super_admin","/super"]])("email and password sign-in routes %s correctly",async(role,path)=>{
 expect(container.textContent).not.toContain("Google");
 expect(container.querySelector("h2").textContent.trim()).toBe("Sign in to console");
 expect(container.querySelector("form").className).toContain("max-w-sm");
 expect(container.textContent).toContain("Engagement console for every business you run.");
 for(const [id,value] of [["email","admin@example.test"],["password","secure-password"]]){
  const input=container.querySelector(`#${id}`);await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));});
 }
 api.post.mockResolvedValue({data:{role}});
 await act(async()=>container.querySelector("form").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
 expect(api.post).toHaveBeenCalledWith("/auth/login",{email:"admin@example.test",password:"secure-password"});
 expect(mockNavigate).toHaveBeenCalledWith(path);
});


test("uses the supplied Amperaa logo in desktop and mobile branding", () => {
 const logos=container.querySelectorAll('img[alt="Amperaa — Technology and Brand Solutions"]');
 expect(logos).toHaveLength(2);
 for(const logo of logos) expect(logo.getAttribute("src")).toBe("/amperaa_logo/amperaa-tilt-logo.svg");
});
