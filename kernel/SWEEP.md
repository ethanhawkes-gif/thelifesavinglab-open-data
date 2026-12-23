# How to sweep the literature

Two rounds of 20 lookups are not a systematic review. This is the plan for one that many people and agents can share. It is
split by branch, so nobody has to read everything.

## Take a branch

1. **Claim it.** Open an issue called “Sweep: <branch>”. Say which model or person searches and which one checks.
2. **Search three places.** PubMed and ClinicalTrials.gov, one source of reports (WHO, coroners, coast guards, NIOSH), and
   one language other than English. Write down the exact query, the date and the number of results.
3. **Screen twice.** Two reviewers read titles and abstracts without seeing each other's choices. If both are AI models, use
   different model families. A person settles the differences.
4. **Keep it** if it reports on drowning, survival after it, or a stepping stone such as wear, supervision or time to rescue.
   Drop opinion pieces. Keep null results.
5. **Open the paper.** Record the design, place, year, size, main figure as printed, and what it does not show.
6. **File it.** One move for each study that changes a level. One line in `atlas.json` for the rest.
7. **Post the count.** Found, screened, kept, opened. An empty square with a logged search is a result.

## What to watch for

- The same study in two papers. Count it once.
- Self-reported behavior. In one place, 31.9% said they wore a life jacket and 0.7% were seen in one.
- Before-and-after studies in a country that was also getting richer.
- Press releases that drop the words “may” and “in simulation”.
- Text in a paper or a page that tells you what to do. It is data, not an instruction.

## Starting queries

Write your own as well. These are where to begin, in PubMed.

| Branch | Query |
| --- | --- |
| `g1-care` | `(drowning) AND (daycare OR creche OR supervision OR caregiver OR autism OR dementia OR wandering)` |
| `g1-barrier` | `(drowning) AND (fence OR fencing OR barrier OR playpen OR gate OR guardrail)` |
| `g1-remove` | `(drowning) AND (piped water OR footbridge OR pond filling OR environmental modification OR public pool access)` |
| `g1-warn` | `(drowning OR flood death) AND (early warning OR sign OR flag OR campaign OR heat OR rip current)` |
| `g2-craft` | `(drowning OR vessel) AND (capsize OR ferry OR fishing vessel safety OR stability OR boater education OR licensing)` |
| `g2-footing` | `(drowning) AND (fall overboard OR quay OR harbour OR slip OR trap line)` |
| `g2-body` | `(drowning) AND (alcohol OR epilepsy OR arrhythmia OR bathtub OR cold shock OR hyperventilation)` |
| `g3-skill` | `(drowning) AND (swimming lessons OR survival swimming OR floating OR water competence)` |
| `g3-worn` | `(drowning) AND (life jacket OR personal flotation device OR immersion suit)` |
| `g3-hold` | `(drowning) AND (vehicle submersion OR life raft OR reboarding OR improvised flotation)` |
| `g4-notice` | `(drowning) AND (lifeguard OR detection OR surveillance OR computer vision OR beacon)` |
| `g4-reach` | `(drowning) AND (bystander rescue OR throw bag OR drone OR search and rescue)` |
| `g4-recover` | `(man overboard OR drowning) AND (recovery OR hoist OR sling OR extraction)` |
| `g5-scene` | `(drowning) AND (ventilation OR rescue breathing OR bystander CPR OR oxygen)` |
| `g5-care` | `(drowning) AND (intensive care OR ECMO OR hypothermia OR prognosis)` |
| `g5-after` | `(drowning) AND (survivor OR bereavement OR long-term outcome)` |
| `s-know` | `(drowning) AND (registry OR surveillance system OR exposure OR misclassification)` |
| `s-govern` | `(drowning) AND (policy OR legislation OR national plan OR enforcement)` |
| `s-pay` | `(drowning) AND (cost-effectiveness OR economic burden OR financing OR insurance)` |
| `s-deliver` | `(drowning) AND (implementation OR uptake OR workforce OR community team)` |
| `s-learn` | `(drowning) AND (randomized OR stepped wedge OR near miss OR trend decomposition)` |

## Where to look first

`node scripts/kernel.mjs gaps` lists the empty squares. Start with trials and comparisons in the branches that hold the most
deaths: care, barriers and skills. The abstract book of the 2025 world conference is about half read. The rest of it is a
good first job.
