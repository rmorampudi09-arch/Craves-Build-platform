import { AdminGlobalSearch } from "@/features/admin/directory/components/admin-global-search";
export default async function AdminSearchPage({searchParams}:{searchParams:Promise<{reference?:string;q?:string}>}){
 const {reference,q}=await searchParams;
 const initialReference=typeof reference==="string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference)?reference:"";
 // q: a name handed over by the All users list, whose own search cannot see names kept in customer and chef profiles.
 const handed=typeof q==="string"?q.replace(/\p{Cc}/gu," ").trim().slice(0,255):"";
 return <AdminGlobalSearch initialReference={initialReference||handed}/>;
}
