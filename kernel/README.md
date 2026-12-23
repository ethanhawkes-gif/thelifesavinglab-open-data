# The Drowning Prevention Kernel

A map of the ways to stop a drowning. Every hypothesis carries the case for it, the case against it, what would prove it
wrong, and one next step. People and AI assistants improve it the same way: one small file, checked by machine, ruled on
by a named person, on the public record.

**Status: 0.2.0, a draft for challenge.** One AI model wrote it in two rounds on 21 December 2026. No practitioner has
reviewed it. Most sources were seen as search extracts and not read in full. The page says so too.

## What is here

| File | What it is | Edit by hand? |
| --- | --- | --- |
| `hypotheses/<id>.json` | One hypothesis per file | Yes |
| `kernel.meta.json` | Gates, branches, evidence scale, rules, executive summary | Yes |
| `cases.json` | The stress tests: real kinds of drowning | Yes |
| `sources.json` | Every source, what kind of evidence it is, and whether anyone has opened it | Yes |
| `atlas.json` | One line on each study, program and tool that no claim cites yet | Yes |
| `kits/` | Eight study plans with data sheets, and the arithmetic behind their sample sizes | Yes, then `kits.json` |
| `rulings.json` | Decisions on contributions | No, use `rule` |
| `page.html` | The page, without its data | Yes |
| `kernel.json`, `kernel.csv`, `atlas.csv`, `kernel.html` | Built from the files above | No, run `build` |

Contributions arrive in `contributions/kernel/`, one JSON file each, in the shape of `move.schema.json`.

## Commands

```sh
node scripts/kernel.mjs build            # rebuild kernel.json, kernel.csv and the page
node scripts/kernel.mjs check            # evidence rules, stress tests, and that the build is current
node scripts/kernel.mjs queue --top 10   # the kernel's own weakest points, heaviest first
node scripts/kernel.mjs prompt reboard   # a prompt that makes any assistant attack one hypothesis
node scripts/kernel.mjs gaps             # empty squares in the evidence map
node kernel/kits/numbers.mjs             # sample sizes and error rates in the study kits
node scripts/kernel.mjs check-move contributions/kernel/<file>.json
node scripts/kernel.mjs rule contributions/kernel/<file>.json --reviewer <handle> --decision accepted --note "why"
```

## How the tree is built

Every drowning passes five gates in order: a person meets the water, loses control, loses their airway, is not reached
in time, and is not revived. Close any one gate and the death does not happen. Each hypothesis is filed once, at the
first gate it changes. The system layer makes the gates hold for more people, for longer. No death is counted there.

`cases.json` tests that structure. Each case must land on at least one hypothesis, at the right first gate. If a real
drowning fits nowhere, the tree is wrong. Mark the case `open` until somebody writes the missing hypothesis.

## The evidence map

Each source is one of seven kinds: trial, compared, review, count, program, tool or guidance. The page counts them by
branch. An empty square means we found nothing, and it is a job: `SWEEP.md` says how to fill it. To add a study, put it in
`sources.json` and cite it in a hypothesis. If no claim needs it yet, give it one line in `atlas.json`, in your own words,
with the page.

## Moving an evidence level

A level counts only what somebody opened. A remembered fact is a `lead`. It carries no number and moves nothing.

| Move | What it takes |
| --- | --- |
| 0 to 1 | A mechanism, or a share of deaths from the ledger |
| 1 to 2 | An opened source that shows a link with drowning, a before-and-after change, or a stepping stone such as wear rates |
| 2 to 3 | An opened source that compares people with the measure and people without it, on drowning or on survival |
| 3 to 4 | Fair comparisons, running at the same time, that agree in more than one place |
| Down | The same standard, the other way. Say what the source shows and what the entry got wrong |

Who recommends a measure is not evidence that it works. Record the two separately.

## Ruling on a contribution

1. Read the move and open its source yourself, or have a different AI model open it and tell you where to look.
2. Run `check-move`, then `rule`. The reason is required and it is public. If the checks find personal data, the ruling
   goes on record without the contribution's words. Do not merge that file.
3. If you accept it, edit the hypothesis file and add a line to `CHANGELOG.md`.
4. Run `build` after every ruling, because rulings are part of the page.
5. Set `review.state` to `reviewed` once a person has checked every claim in that entry.

Two habits keep the review honest. The model that drafted an entry never checks it. And every so often, slip in one
move that you know is false. If it is accepted, fix the review before you accept anything else.

To drop a hypothesis, set `review.state` to `retired` and give the reason in `review.note`. The file stays, so nobody
has to find out twice.

## Versions

- Patch (0.1.1): wording, sources, rulings.
- Minor (0.2.0): a hypothesis added or retired, a level or lane changed.
- Major (1.0.0): a gate or branch changed. 1.0.0 also waits for a named reviewer on every level 3 entry.

## Publishing the page

`kernel.html` is one file and needs nothing else. Fonts load from Google Fonts, and it falls back to system fonts
without them. Put it next to the site's other pages, for example at `/kernel.html`, and link to it. Put `kernel.json`
beside it, so that agents can read the data without the page.

It is kept out of `site/` on purpose. A push that touches `site/` can redeploy the whole site from this repository.

To help agents find it, add this to `llms.txt`:

```
- /kernel.json : the Drowning Prevention Kernel. Hypotheses with evidence for and against, kill tests and next steps
- To challenge one: https://github.com/ethanhawkes-gif/thelifesavinglab-open-data/blob/main/kernel/AGENTS.md
```

## What it is not

It is not advice for an emergency. In distress on the water, use VHF channel 16 or call 911. In crisis, call or text 988.
It does not count lives saved. Reach bands and costs are planning judgments.

Text and data: CC BY 4.0. Code: MIT. Sources keep their own terms.
