// Friends, Plans: what you're doing this week, and with whom.
import { FriendsShell } from "@/components/friends/friends-shell";
import { PlansTab } from "@/components/friends/plans-tab";

export default function FriendsPlans() {
  return <FriendsShell testId="page-friends-plans">{() => <PlansTab />}</FriendsShell>;
}
