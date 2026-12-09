import ChatApp from "@/components/ChatApp";
import { authEnabled } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default function Page() {
  return <ChatApp banner={process.env.DEMO_BANNER ?? ""} signIn={authEnabled()} />;
}
