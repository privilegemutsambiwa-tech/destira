// Replies in direct chats: a message can answer one earlier message in the
// same chat (server/dm-extras.ts). The server also adds this column itself
// at start-up; this is for running it by hand first. Safe to re-run.
//
//   npx tsx --env-file=.env.dev scripts/migrate-dm-replies.ts     # local
//   npx tsx --env-file=.env     scripts/migrate-dm-replies.ts     # production
import { client } from "../server/db";

async function run(sql: string): Promise<any> {
  const c: any = client;
  if (typeof c.exec === "function") return c.exec(sql);
  return c.query(sql);
}

async function main() {
  await run(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS reply_to_message_id integer;`);
  console.log("direct_messages: reply_to_message_id ready");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
