import ChatApp from "@/components/ChatApp";

export const dynamic = "force-dynamic";

export default function Page() {
  return <ChatApp banner={process.env.DEMO_BANNER ?? ""} />;
}
