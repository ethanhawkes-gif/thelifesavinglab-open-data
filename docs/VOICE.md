# How the Lab sounds

Read this before you write or change any words on thelifesavinglab.org, whether you are a person or a model.

## Who we write for

Picture five readers on a phone: a 17-year-old thinking about the June weekend, a lobster captain, a Coast Guard
officer, a funder with ten minutes, and a parent who lost someone to the water. Write so that none of them stops
reading, and none of them feels sold to.

Agents are a sixth reader with different needs. They get their own pages (see the end of this guide).

## Eight rules

1. **Say the thing first.** Open with the fact, the ask or the decision. Put the background after it.
2. **Use the words people on the water use.** Headings and buttons should name what is there: "The evidence
   ledger", "Who runs the Lab", "Give to Wood Island". Do not use internal labels like "The Engine", "Compounding
   Loop", "Negative Space", "Ecosystem" or "Stewardship". Avoid *leverage, robust, holistic, empower, unlock,
   transformative, cutting-edge, world-class, vital, journey*.
3. **Name who does what.** Write "A named person decides" rather than "human-in-the-loop governance", and "Wood
   Island holds the money" rather than "fiscal sponsorship structure".
4. **Tense is a promise.** Use the present tense only for what happens today. Anything planned gets its date or the
   word *planned*: "From June 2027, students will run staged drills", not "Students run staged drills".
5. **Say how sure we are, once, next to the claim.** Use Live, Preview, Planned or Draft. A draft never speaks as
   the Lab. Write "This draft suggests the Lab…", not "The Lab should…".
6. **Numbers come with a year and a source.** Do not round a number up to sound bigger, and never add figures from
   different sources. A published figure changes only after a named person has read the original report. That
   includes the homepage.
7. **No claims of lives saved.** We have not saved anyone yet. Say what we are testing and how we will know.
   Never name the people who died.
8. **Plain and warm, never cute.** Keep sentences short, with one idea each. Use sentence case for headings and
   buttons. A button says what happens when you press it: "Read the ledger", not "Explore →". Cut words that only
   perform honesty ("honestly", "real", "truly") and let the facts do that work.

## Before and after (from this site)

- "Step 01 · The Engine" → "Step 1 · Teach"
- "Too many lives are lost at sea." → "Hundreds of thousands of people drown every year."
- "Every rescue and investigation leaves vital knowledge behind. We turn those lessons into practical action" →
  "Every rescue and every accident report holds a lesson. We collect them, test them, and give them back to crews."
- "Documented Negative Space" → "What we refuse to build"
- "01 · Stewardship & Ecosystem" → "01 · Who is involved"
- "Every project on this site is labeled honestly by maturity stage." → "Every project shows its stage: live,
  preview, in development or proposed."

## Quick check before you publish

- Could a 16-year-old read it aloud without stumbling?
- Does every present-tense sentence describe something that is true today?
- Does every number have a year and a source, and does it match the ledger?
- Is any draft speaking as the Lab?
- Would a rescuer or a grieving family find anything here glib?

## Writing for agents

Agents need precision and they can do without warmth. On `/agents.html`, `/agents.json` and `/llms.txt`:

- Give exact addresses, schemas, states and dates. Leave out adjectives.
- Say what is live and what is not. Never describe a planned endpoint as if it works.
- Put the rules first: no emergency role, no invented figures, no names, and no self-review.
- Generate counts and dates from the data at build time (`site/agents.mjs`) so they cannot go stale. If you add a
  file agents should know about, add it to the manifest there. Do not paste it into prose.
