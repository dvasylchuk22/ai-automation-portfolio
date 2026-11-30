# Case study: a personal AI assistant for a C-level leader

Built together with the leader I work for. The code and all data stay on the leader's machine; this page describes the design only.

## The problem

Around 200 incoming threads a day across messengers, email and calendar. Commitments got lost between channels, and the daily question "what do I do today, and what can someone else do" took time every morning.

## What it does

- **One task register.** Every task is extracted from a real message, email or meeting note and keeps a quote of that source. No evidence, no task.
- **Daily brief.** Today's top 5, this week, deadlines, what to delegate (with a ready hand-off message), what to drop.
- **Lanes.** A task stays with the leader only if the next step can only be hers; everything else goes to *team*, *waiting* or *watch*.
- **Drafts, never sends.** Replies and hand-offs are drafts on a review page; the leader sends them personally.
- **Mandatory checks** for known blind spots: the leader's own promises, decisions waiting on the leader for more than 7 days, important relationships gone quiet.

## How it is built

```
night   sources (email · calendar · meeting notes, read-only)
        → ingest (code): new messages only, packets per thread
        → extractor agents ×5: tasks + deadlines as JSON, with evidence
        → merge (code): validate each quote against its source, dedupe
        → triage agent: lanes
morning score (code, explainable weights) → coach agent: today / week / delegate
        → QC agent: independent fact and omission check against sources
        → render: brief pages + short push notification (counts only)
```

- Python pipeline + SQLite; about 15 role-specific Claude agents, each running as a separate process that can only write to its own output folder.
- A golden test compares the system's task list with a manual review, to track recall.
- Privacy rules built in: notifications carry counts and code names only, never amounts, document names or personal items.

## What I learned

- Splitting "code checks, agents judge" made the system trustworthy: every claim in the brief can be traced back.
- The hard part was not extraction but deciding what *not* to show. The essentialism limit (max 5 per bucket) mattered more than any prompt.
