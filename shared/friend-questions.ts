// The question of the day on Friends. One a day for everyone, changing at
// midnight in Harare. Light and local: no politics, no tribe, nothing about
// faith as a contest, nothing about bodies.
//
// The day's question and the answer are stored as words with every answer
// (friend_answers), so editing this list never changes what someone said.

export interface DailyQuestion {
  text: string;
  choices: string[];
}

export const DAILY_QUESTIONS: DailyQuestion[] = [
  { text: "Sadza with your hands, or with a fork?", choices: ["Hands, always", "Fork", "Depends who's watching"] },
  { text: "Which seat in the kombi?", choices: ["Front seat", "Window", "By the door", "Any, I'm late"] },
  { text: "The best relish is...", choices: ["Beef stew", "Muriwo unedovi", "Matemba", "Chicken"] },
  { text: "Someone says \"I'm on my way\". Where are they?", choices: ["Really on the way", "Getting dressed", "In the bath", "Still in bed"] },
  { text: "A free Saturday. What's the plan?", choices: ["Braai", "Sleep", "Family visits", "Out with friends"] },
  { text: "Voice note or text?", choices: ["Voice note", "Text", "Just call me"] },
  { text: "Power's back after a long cut. What first?", choices: ["Charge everything", "Cook", "Iron", "Watch something"] },
  { text: "Best road trip from Harare?", choices: ["Nyanga", "Kariba", "Victoria Falls", "Great Zimbabwe"] },
  { text: "At a wedding, you're mostly there for...", choices: ["The food", "The dancing", "The couple", "The outfits"] },
  { text: "How long can a voice note be?", choices: ["30 seconds", "2 minutes", "As long as it takes", "Don't send them"] },
  { text: "Rice on Sunday: tradition or habit?", choices: ["Tradition", "Habit", "We eat rice daily", "Sadza on Sundays too"] },
  { text: "What makes a good friend?", choices: ["They show up", "They're honest", "They make me laugh", "They keep secrets"] },
  { text: "Who picks the music in the car?", choices: ["The driver", "Front seat", "Whoever has data", "Radio is fine"] },
  { text: "Maputi or roasted peanuts?", choices: ["Maputi", "Peanuts", "Both, mixed"] },
  { text: "Which music starts a party?", choices: ["Zimdancehall", "Amapiano", "Sungura", "Old school R&B"] },
  { text: "Group chat: do you talk or watch?", choices: ["I talk", "I watch", "I send memes", "It's on mute"] },
  { text: "You find $20 in an old jacket. What now?", choices: ["Save it", "Takeaways", "Data bundle", "Tell nobody"] },
  { text: "Mazoe: orange or raspberry?", choices: ["Orange", "Raspberry", "Cream soda"] },
  { text: "How early do you arrive for an 8 o'clock event?", choices: ["At 8", "Around 9", "When it's full", "I'm the host"] },
  { text: "Best season in Zimbabwe?", choices: ["Rainy season", "Hot October", "Cool winter", "Jacaranda time"] },
  { text: "Roadrunner or broiler?", choices: ["Roadrunner", "Broiler", "I can't tell", "No chicken for me"] },
  { text: "A new friend invites you out. What suits you?", choices: ["Coffee", "A walk", "A match on TV", "A big group thing"] },
  { text: "What do you do when a call comes from an unknown number?", choices: ["Answer", "Let it ring", "Text back", "Search the number"] },
  { text: "Which one can't you leave home without?", choices: ["Phone", "Power bank", "Lip balm", "A jacket"] },
  { text: "Would you rather have free data or free fuel for a year?", choices: ["Data", "Fuel", "I'd sell either"] },
  { text: "Green mealies: boiled or roasted?", choices: ["Boiled", "Roasted", "Both, no debate"] },
  { text: "Your phone is at 5%. Who gets the last message?", choices: ["Mum", "Best friend", "The group chat", "Nobody, I'm saving it"] },
  { text: "Which chore do you avoid the longest?", choices: ["Ironing", "Dishes", "Laundry", "Sweeping the yard"] },
  { text: "You've moved to a new city. How do you make friends?", choices: ["At work or school", "Church", "Sport or gym", "Through an app"] },
  { text: "Best thing about growing up in the kumusha holidays?", choices: ["The cousins", "The food", "The stories", "I was a town kid"] },
  { text: "Football on Saturday: who are you watching with?", choices: ["Friends", "Family", "Alone, in peace", "I don't watch"] },
  { text: "The bill comes. What happens?", choices: ["Split it evenly", "Each pays their own", "I've got it", "Slow walk to the bathroom"] },
  { text: "Morning person or night person?", choices: ["Morning", "Night", "Neither", "Depends on the day"] },
  { text: "Which would you learn if lessons were free?", choices: ["Driving", "Swimming", "Mbira or guitar", "A new language"] },
  { text: "Someone replies \"k\". What does it mean?", choices: ["They're busy", "They're angry", "Just okay", "We need to talk"] },
  { text: "Tea: how many sugars?", choices: ["None", "One or two", "Three or more", "I'm a coffee person"] },
  { text: "Which would you give up for a month?", choices: ["Social media", "Meat", "Sugar", "Bread"] },
  { text: "What's your role at a braai?", choices: ["On the fire", "Salads", "Music", "Eating"] },
  { text: "Text back speed: be honest.", choices: ["Right away", "Within the hour", "In my own time", "I replied in my head"] },
  { text: "What makes you laugh the most?", choices: ["Skits", "My friends", "Memes", "My own jokes"] },
  { text: "If you could have dinner anywhere tonight?", choices: ["At Gogo's", "A rooftop", "By a fire", "At home, alone"] },
  { text: "Second-hand market or the mall?", choices: ["Second-hand market", "The mall", "Online", "I repeat outfits"] },
];

const HARARE_MS = 2 * 3600_000;
const DAY_MS = 86_400_000;
/** Day 0 of the rotation. */
const FIRST_DAY = Date.UTC(2026, 11, 24);

/** The calendar day in Harare, YYYY-MM-DD. */
export function harareDay(now: Date = new Date()): string {
  return new Date(now.getTime() + HARARE_MS).toISOString().slice(0, 10);
}

export function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

export function questionFor(day: string): DailyQuestion {
  const n = Math.round((Date.parse(`${day}T00:00:00Z`) - FIRST_DAY) / DAY_MS);
  const len = DAILY_QUESTIONS.length;
  return DAILY_QUESTIONS[((n % len) + len) % len];
}

export interface PhotoTheme {
  /** Stored on the posts made for it: one theme, one day. */
  key: string;
  title: string;
  ask: string;
}

const FRIDAY_ASKS = [
  "Show us your view right now",
  "The best thing you ate this week",
  "Your Friday shoes",
  "Something that made you laugh today",
  "Your corner of the city",
  "The road home",
  "Whoever is next to you, with their okay",
  "The oldest thing you still use",
];

/** Some days ask for photos: a theme on Friday, and your week on Sunday. */
export function photoThemeFor(day: string): PhotoTheme | null {
  const at = Date.parse(`${day}T00:00:00Z`);
  const weekday = new Date(at).getUTCDay();
  if (weekday === 5) {
    const week = Math.floor(at / (7 * DAY_MS));
    return { key: `friday:${day}`, title: "Friday photo", ask: FRIDAY_ASKS[week % FRIDAY_ASKS.length] };
  }
  if (weekday === 0) return { key: `rollcall:${day}`, title: "Roll Call", ask: "Your week, in up to 4 photos" };
  return null;
}
