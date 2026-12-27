import { NextRequest, NextResponse } from "next/server";
import { isSameOrigin } from "@/shared/lib/request-security";
import { authenticatedApiFetch, SessionRequiredError } from "@/shared/lib/server-api";
import { isDataset, parseExplorerRequest, parseExplorerResult, type ExplorerRequest, type ExplorerResult, type ExplorerRow } from "@/features/admin/explorer/lib/admin-explorer";
import { parseAdminDirectorySearch } from "@/features/admin/directory/lib/admin-directory-contract";
export const dynamic = "force-dynamic";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow"};
const fail=(code:string,status:number) => NextResponse.json({code},{status,headers});
async function boundedJson(body: ReadableStream<Uint8Array>|null, limit:number): Promise<unknown> {
  if (!body) throw new Error("Missing body");
  const reader=body.getReader(); const parts:Uint8Array[]=[];let size=0;
  try { for (;;) { const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new Error("Body limit");}parts.push(value); } }
  finally { reader.releaseLock(); }
  const bytes=new Uint8Array(size);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
// Accounts are in Auth and names are in User/Chef: one audited lookup fills the names of a page. If it fails, the list stays as Auth gave it.
async function addNames(request:NextRequest,rows:ExplorerRow[]) {
  try {
    const upstream=await authenticatedApiFetch(request,"/admin/directory/search",{method:"POST",headers:{"Content-Type":"application/json","X-Admin-Reason":"Names for the admin All users list"},body:JSON.stringify({query:rows.map(row=>row.id).join(",")})},8_000);
    if(!upstream.ok){await upstream.body?.cancel();return;}
    const names=new Map<string,string>();
    for(const hit of parseAdminDirectorySearch(await boundedJson(upstream.body,1_048_576))?.hits??[])if(!names.has(hit.identityId))names.set(hit.identityId,hit.displayName);
    for(const row of rows){const name=names.get(row.id);if(name)row.label=name;}
  } catch { /* names are optional */ }
}
// The All users search box also finds names kept in customer and chef profiles, which Auth does not hold: User/Chef gives
// the matching accounts, Auth returns their rows in one more read, and they are added to the first page with the counts kept consistent.
// shortcut: at most 10 profile matches, first page only; page them when admins search names shared by more people than that.
const PROFILE_NAME=/^[\p{L} .'-]{2,120}$/u;
async function addProfileNameMatches(request:NextRequest,data:ExplorerResult,query:ExplorerRequest) {
  try {
    const found=await authenticatedApiFetch(request,"/admin/directory/search",{method:"POST",headers:{"Content-Type":"application/json","X-Admin-Reason":"Name search in the admin All users list"},body:JSON.stringify({query:query.search})},8_000);
    if(!found.ok){await found.body?.cancel();return;}
    const have=new Set(data.rows.map(row=>row.id));
    const ids=[...new Set((parseAdminDirectorySearch(await boundedJson(found.body,1_048_576))?.hits??[]).map(hit=>hit.identityId))].filter(id=>!have.has(id)).slice(0,10);
    if(!ids.length)return;
    const upstream=await authenticatedApiFetch(request,"/admin/explorer/users/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...query,search:ids.join(",")})},10_000);
    if(!upstream.ok){await upstream.body?.cancel();return;}
    for(const row of parseExplorerResult(await boundedJson(upstream.body,1_048_576),"users")?.rows??[]) {
      if(have.has(row.id)||data.rows.length>=data.pageSize)continue;
      have.add(row.id);data.rows.push(row);data.total++;data.populationTotal++;
      const status=data.statuses.find(item=>item.key===row.status);if(status)status.count++;else data.statuses.push({key:row.status,count:1});
      const day=new Date(Date.parse(row.createdAt)+19_800_000).toISOString().slice(0,10); // the IST calendar day, like Auth's own buckets
      const bucket=data.trend.find(item=>item.fromDate<=day&&day<=item.toDate);
      if(bucket)bucket.count++;else{data.trend.push({fromDate:day,toDate:day,count:1});data.trend.sort((a,b)=>a.fromDate<b.fromDate?-1:1);}
    }
    data.rows.sort((a,b)=>(a.createdAt<b.createdAt?-1:a.createdAt>b.createdAt?1:0)*(data.sort==="oldest"?1:-1));
  } catch { /* the list still shows what Auth itself matched */ }
}
export async function POST(request:NextRequest,{params}:{params:Promise<{dataset:string}>}) {
  if(!isSameOrigin(request))return fail("CROSS_ORIGIN_REQUEST_REJECTED",403);
  const {dataset}=await params;if(!isDataset(dataset))return fail("EXPLORER_NOT_FOUND",404);
  let raw:unknown;try{raw=await boundedJson(request.body,8192);}catch{return fail("INVALID_EXPLORER_BODY",400);}
  const query=parseExplorerRequest(raw,dataset);if(!query)return fail("INVALID_EXPLORER_QUERY",400);
  try {
    const upstream=await authenticatedApiFetch(request,`/admin/explorer/${dataset}/query`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(query)},10_000);
    if(!upstream.ok){
      const retry=upstream.headers.get("Retry-After");
      await upstream.body?.cancel();
      if(upstream.status===429)return NextResponse.json({code:"EXPLORER_BUSY"},{status:429,headers:{...headers,"Retry-After":retry && /^(?:[1-9]|[1-5][0-9]|60)$/.test(retry)?retry:"1"}});
      return fail(upstream.status===403?"EXPLORER_ACCESS_REQUIRED":upstream.status===401?"AUTHENTICATION_REQUIRED":upstream.status===400?"INVALID_EXPLORER_QUERY":"EXPLORER_UNAVAILABLE",[400,401,403,429].includes(upstream.status)?upstream.status:503); }
    const data=parseExplorerResult(await boundedJson(upstream.body,1_048_576),dataset);
    if(!data || data.mode!==query.mode || data.pageSize!==query.pageSize || data.sort!==query.sort)return fail("INVALID_EXPLORER_RESPONSE",502);
    if(dataset==="users"&&query.mode==="records"&&!query.cursor&&PROFILE_NAME.test(query.search))await addProfileNameMatches(request,data,query);
    if(dataset==="users"&&data.rows.length)await addNames(request,data.rows);
    return NextResponse.json(data,{headers:{...headers,"X-Correlation-ID":data.correlationId}});
  } catch(error) {return fail(error instanceof SessionRequiredError?"AUTHENTICATION_REQUIRED":"EXPLORER_UNAVAILABLE",error instanceof SessionRequiredError?401:503);}
}
