import { StartForm } from "@/components/StartForm";
import { getProfile } from "@/lib/profile";

export default function StartPage() {
  return <StartForm first={!getProfile()} />;
}
