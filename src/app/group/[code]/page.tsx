import { GroupPage } from "@/components/twiggy/group-page";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <GroupPage code={(await params).code} />;
}
