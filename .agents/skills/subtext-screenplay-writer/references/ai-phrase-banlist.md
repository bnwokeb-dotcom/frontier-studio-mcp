# AI Phrase Banlist (Distilled From `src/dialogue/scan.ts`)

Enforced automatically via `scripts/dialogue_scanner.py`.

## Structural Tells — Zero Tolerance
- Symmetrical antithesis (`"X is not Y, it's Z"`, `"You're not starving a monster; you're renewing your leash"`, `"A god does not die... it dies when..."`)
- Abstract mottoes (universal noun like `god, empire, blood, destiny, fate, mercy, blight` + universal quantifier like `always, never, every, no one` with no concrete object)
- Uniformly fluent, complete 12-word sentences from both speakers (break the losing speaker's sentences!)
- Symmetrical turn-taking with zero `[BEAT — no answer]`, interruptions, or side-answers
- Exposition recited to an intimate (`"As you know..."`, `"You remember when..."`)
- Trailer-voiceover creeds (`"For centuries..."`, `"Starve the root, spare the city"`)

## Banned Phrases (Machine-Scanned)
- **Therapy / HR:** `"I need you to understand"`, `"I hear you"`, `"hold space"`, `"process this"`, `"that's not okay"`, `"boundaries"`, `"at the end of the day"`, `"with all due respect"`, `"to be honest with you"`, `"let me be clear"`, `"it is what it is"`
- **Screenwriting Reflex:** `"We need to talk"`, `"You have no idea"`, `"This isn't over"`, `"You'll regret this"`, `"This ends tonight"`, `"Nothing is as it seems"`
- **LLM Cadence:** `"I think we both know"`, `"Perhaps you misunderstand"`, `"Let's not pretend"`, `"For centuries"`, `"In a world where"`
