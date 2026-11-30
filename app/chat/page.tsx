import AuthGate from "@/components/auth/AuthGate";
import ChatLayout from "@/components/chat/ChatLayout";

export default function ChatPage() {
  return (
    <AuthGate>
      <ChatLayout />
    </AuthGate>
  );
}
