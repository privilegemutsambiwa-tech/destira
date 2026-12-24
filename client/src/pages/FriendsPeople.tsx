// Friends, People: who's here, and why you might get on.
import { FriendsShell } from "@/components/friends/friends-shell";
import { PeopleTab } from "@/components/friends/people-tab";

export default function FriendsPeople() {
  return <FriendsShell testId="page-friends-people">{() => <PeopleTab />}</FriendsShell>;
}
