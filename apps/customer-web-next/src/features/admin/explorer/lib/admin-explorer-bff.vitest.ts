import {afterEach,describe,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import {POST} from "../../../../app/api/admin/explorer/[dataset]/route";
import {EMPTY_FILTERS,parseExplorerResult} from "./admin-explorer";
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
const id="00000000-0000-4000-8000-000000000001";
function request(body:unknown,origin="https://admin.example.test"){
 return new NextRequest("https://admin.example.test/api/admin/explorer/users",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Cookie:"craves_access_token=synthetic-not-valid-in-production"},body:JSON.stringify(body)});
}
function response(){return {dataset:"users",correlationId:id,generatedAt:"2026-09-14T12:00:00Z",boundary:"2026-09-14T12:00:00Z",total:0,populationTotal:0,statuses:[],trend:[],bucketUnit:"day",rows:[],nextCursor:null,pageSize:25,sort:"newest",mode:"summary"};}
const params={params:Promise.resolve({dataset:"users"})};
describe("Explorer same-origin BFF",()=>{
 it.each([["37","37"],["9999","1"],["unexpected","1"],[null,"1"]])("forwards only bounded retry seconds (%s)",async(value,expected)=>{
  vi.stubEnv("CRAVES_API_BASE_URL","https://api.example.test/api/v1");
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>String(input).endsWith('/auth/me')?Response.json({identity:{status:"ACTIVE",roles:["PLATFORM_ADMIN"]}}):Response.json({secret:"private-error"},{status:429,headers:value?{"Retry-After":value}:{}})));
  const r=await POST(request({...EMPTY_FILTERS,mode:"summary"}),params);expect(r.status).toBe(429);expect(r.headers.get("Retry-After")).toBe(expected);expect(r.headers.get("Cache-Control")).toBe("no-store");expect(await r.json()).toEqual({code:"EXPLORER_BUSY"});
 });
 it("denies cross-origin calls without contacting a service",async()=>{const f=vi.fn();vi.stubGlobal("fetch",f);const r=await POST(request({...EMPTY_FILTERS,mode:"summary"},"https://evil.test"),params);expect(r.status).toBe(403);expect(f).not.toHaveBeenCalled();expect(r.headers.get("cache-control")).toBe("no-store");});
 it("rejects oversized input before upstream work",async()=>{const f=vi.fn();vi.stubGlobal("fetch",f);expect((await POST(request({search:"x".repeat(9000)}),params)).status).toBe(400);expect(f).not.toHaveBeenCalled();});
 it("uses an exact source-owned endpoint after the shared identity gate",async()=>{
  vi.stubEnv("CRAVES_API_BASE_URL","https://api.example.test/api/v1");const calls:string[]=[];
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input);calls.push(url);expect(new Headers(init?.headers).get('Authorization')).toContain('Bearer synthetic');return Response.json(url.endsWith('/auth/me')?{identity:{status:"ACTIVE",roles:["PLATFORM_ADMIN"],displayName:"Test operator"}}:response());}));
  const r=await POST(request({...EMPTY_FILTERS,mode:"summary"}),params);expect(r.status).toBe(200);expect(calls).toEqual(["https://api.example.test/api/v1/auth/me","https://api.example.test/api/v1/admin/explorer/users/query"]);expect(JSON.stringify(await r.json())).not.toContain("synthetic-not-valid");
 });
 it("does not forward raw upstream errors",async()=>{
  vi.stubEnv("CRAVES_API_BASE_URL","https://api.example.test/api/v1");
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>String(input).endsWith('/auth/me')?Response.json({identity:{status:"ACTIVE",roles:["PLATFORM_ADMIN"]}}):Response.json({secret:"provider-credential"},{status:500})));
  const r=await POST(request({...EMPTY_FILTERS,mode:"summary"}),params);expect(r.status).toBe(503);expect(JSON.stringify(await r.json())).not.toContain("provider-credential");
 });
 it.each([[true,"Asha Rao"],[false,"Unnamed user"]])("fills user names from User/Chef, and keeps the list when that lookup fails (%s)",async(ok,label)=>{
  vi.stubEnv("CRAVES_API_BASE_URL","https://api.example.test/api/v1");
  const row={id,identityId:id,label:"Unnamed user",status:"ACTIVE",createdAt:"2026-09-10T12:00:00Z",updatedAt:"2026-09-10T12:00:00Z",phone:"+919999991111",email:null,city:null,roles:["CUSTOMER"],orderSource:null,amount:null,currency:null,customerId:null,chefId:null,kitchenId:null,checkoutId:null};
  const hit={entityType:"CUSTOMER",identityId:id,recordId:id,displayName:"Asha Rao",secondaryLabel:"Customer account",status:"ACTIVE_PROFILE",matchField:"ID",maskedMatchValue:"00000000…0001"};
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input);
   if(url.endsWith('/auth/me'))return Response.json({identity:{status:"ACTIVE",roles:["PLATFORM_ADMIN"]}});
   if(url.endsWith('/admin/directory/search')){expect(JSON.parse(String(init?.body))).toEqual({query:id});return ok?Response.json({correlationId:id,queryType:"UUID",hits:[hit]}):Response.json({code:"x"},{status:400});}
   return Response.json({...response(),total:1,populationTotal:1,statuses:[{key:"ACTIVE",count:1}],trend:[{fromDate:"2026-09-10",toDate:"2026-09-10",count:1}],rows:[row],mode:"records"});}));
  const r=await POST(request({...EMPTY_FILTERS,mode:"records",reason:"Review customer onboarding"}),params);expect(r.status).toBe(200);expect((await r.json()).rows[0].label).toBe(label);
 });
 it("finds a name that only the customer profile holds",async()=>{
  vi.stubEnv("CRAVES_API_BASE_URL","https://api.example.test/api/v1");
  const row={id,identityId:id,label:"Unnamed user",status:"ACTIVE",createdAt:"2026-09-10T20:00:00Z",updatedAt:"2026-09-10T20:00:00Z",phone:"+919999991111",email:null,city:null,roles:["CUSTOMER"],orderSource:null,amount:null,currency:null,customerId:null,chefId:null,kitchenId:null,checkoutId:null};
  const hit={entityType:"CUSTOMER",identityId:id,recordId:id,displayName:"Asha Rao",secondaryLabel:"Customer account",status:"ACTIVE_PROFILE",matchField:"NAME",maskedMatchValue:"Start of a name"};
  const searches:string[]=[];
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input);
   if(url.endsWith('/auth/me'))return Response.json({identity:{status:"ACTIVE",roles:["PLATFORM_ADMIN"]}});
   if(url.endsWith('/admin/directory/search'))return Response.json({correlationId:id,queryType:"NAME",hits:[hit]});
   const search=JSON.parse(String(init?.body)).search as string;searches.push(search);
   return search===id?Response.json({...response(),total:1,populationTotal:1,statuses:[{key:"ACTIVE",count:1}],trend:[{fromDate:"2026-09-01",toDate:"2026-09-30",count:1}],rows:[row],mode:"records"}):Response.json({...response(),mode:"records"});}));
  const r=await POST(request({...EMPTY_FILTERS,search:"asha",mode:"records",reason:"Review customer onboarding"}),params);expect(r.status).toBe(200);
  const body=await r.json();expect(searches).toEqual(["asha",id]);
  expect(parseExplorerResult(body,"users")).toMatchObject({total:1,populationTotal:1,statuses:[{key:"ACTIVE",count:1}],trend:[{fromDate:"2026-09-11",toDate:"2026-09-11",count:1}],rows:[{id,label:"Asha Rao"}]});
 });
});
