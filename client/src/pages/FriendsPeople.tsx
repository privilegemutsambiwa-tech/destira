// Friends, People: who's here, one at a time.
import { FriendsShell } from "@/components/friends/friends-shell";
import { PeopleTab } from "@/components/friends/people-tab";

export default function FriendsPeople() {
  return <FriendsShell title="People" testId="page-friends-people">{() => <PeopleTab />}</FriendsShell>;
}
