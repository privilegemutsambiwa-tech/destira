// Friends, Plans: ways to be in the same place this week.
import { FriendsShell } from "@/components/friends/friends-shell";
import { PlansTab } from "@/components/friends/plans-tab";

export default function FriendsPlans() {
  return <FriendsShell title="Plans" testId="page-friends-plans">{() => <PlansTab />}</FriendsShell>;
}
