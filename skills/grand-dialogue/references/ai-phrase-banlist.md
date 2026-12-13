# AI Phrase Banlist (distilled)

Machine form: `src/dialogue/scan.ts`. This file is the human-readable
source the scanner patterns were distilled from (Dominion
DIALOGUE_VOICE_ENGINE §5, triaged — patterns only, no bureaucracy).

## Structural tells — instant defect

- Symmetrical antithesis: "X is not Y, it is Z" / "does not die… it dies when…"
- Abstract motto: universal subject (god, empire, blood, destiny) + universal quantifier (always, never, every), no concrete circumstance
- Complete sentences from everyone, especially losers
- Symmetrical turn-taking: equal lengths, no overlap, no silence
- Answering exactly the question asked (the powerful answer a different one)
- Explicit threats instead of procedure/courtesy/schedule pressure
- Stating the power relationship instead of enacting it
- Theme spoken aloud by any character
- Exposition recited to someone who lived it ("you remember when…", "as you know…")
- Uniform articulacy across speakers

## Lexical tells — banned in any mouth

Therapy/HR: "I need you to understand", "I hear you", "hold space",
"process this", "that's not okay", "boundaries", "let's circle back",
"at the end of the day", "with all due respect", "I'm not going to lie",
"to be honest with you", "let me be clear", "the reality is",
"it is what it is", "I'm just saying".

Screenwriting reflex: "We need to talk", "You have no idea", "After
everything I've done for you", "Do you have any idea who I am",
"This isn't over", "You'll regret this", "I'm done", "Look at me".

Model cadence: "Not only… but also", "This isn't about X, it's about Y",
"There's something you should know", "I think we both know", "Perhaps
you misunderstand", "Let's not pretend".

Per-character additions come from DialogueDNA `lexiconBanish` and are
enforced verbatim by the scanner for that speaker only.
