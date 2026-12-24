// Friends, Chats: the people you've made friends with, your circles and your
// plans. Matches and your twin stay on the Love side.
import { FriendsShell } from "@/components/friends/friends-shell";
import { ChatsTab } from "@/components/friends/chats-tab";

export default function FriendsChats() {
  return <FriendsShell testId="page-friends-chats">{() => <ChatsTab />}</FriendsShell>;
}
