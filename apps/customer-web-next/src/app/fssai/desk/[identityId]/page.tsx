import { notFound } from "next/navigation";
import { DeskChef } from "@/features/fssai-desk/components/desk-chef";

export default async function FssaiChefPage({ params }: { params: Promise<{ identityId: string }> }) {
  const { identityId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(identityId)) notFound();
  return <DeskChef identityId={identityId} />;
}
