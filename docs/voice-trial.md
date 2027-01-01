# How well is speech heard in a shop?

This trial measures how well Amazon Transcribe, which hears our voice notes, understands people in a shop: at a counter, beside a
road, on cheap phones, in English, Hindi, Tamil and in the mix that people really speak. They read [thirty sentences](voice-trial-sheet.md),
and a command compares what was heard with what stands on the sheet.

**A language is good enough when 95 of 100 numbers, 85 of 100 products and 70 of 100 whole sentences are right.** Numbers count
most: a wrong quantity is a wrong order. Each language stands for itself.

## Before anybody records

1. **AWS is told not to keep the sound.** Unless an account opts out, Amazon Transcribe keeps what it hears to improve the service,
   perhaps in another region. The sheet promises something else. In the AWS Organizations console, in the management account:
   *AI services opt-out policies*, *Enable AI services opt-out policies* if they are disabled, then *Opt out from all services*. An
   account that is in no organization has to create one first (all features). That costs nothing, but it turns an account on AWS's
   Free plan into a paid one and ends its Free Tier credits, so look at the plan in the billing console before. Check it:
   `aws organizations describe-effective-policy --policy-type AISERVICES_OPT_OUT_POLICY` shows `optOut`.
2. **The private folder.** The recordings lie in the bucket of the [test machines](aws-tests.md), under `voice-trial/recordings/`.
   A lifecycle rule deletes what lies under `voice-trial/` after 30 days.
3. **The right to hear them.** The role of the test machine may call `transcribe:StartStreamTranscription`, read
   `voice-trial/recordings/*` and list that folder. Nothing else is added.
4. Somebody who speaks Hindi and somebody who speaks Tamil at home read the sheet and correct what nobody would say. A changed
   sentence is changed in `trial-sentences.ts` and on the sheet; a test compares the two.

## Collecting

- At least six people: two for each language, so that each language has a hundred numbers. Readers of Hindi and Tamil also read the
  short mixed part of their language; that gives each mix about fifty numbers, so read its result with more care.
- Each one signs the yes on the sheet before the first recording. The papers stay with whoever collects, and the recordings
  carry a number for the person, never a name.
- They send the voice notes to one person, in a chat of its own, not to the shop's assistant. Exported from WhatsApp they are
  `.opus` files. Nothing has to be converted.
- Name each file after the person and the sentence: `p1-ta-07.opus` is the first person with sentence 7 of the Tamil list.
- Somebody wants out: delete the files of that number in the folder and in the bucket, and the voice notes in the chat.

## Running it

Locally the recordings belong in `voice-recordings/` at the top of the repository, which git ignores. This says what would be sent
and what it could cost, and sends nothing:

```bash
npm run voice:trial --workspace=api
```

It stops with a list when a name is wrong, a recording is there twice, has no sound or is longer than 30 seconds.

The run itself is made on a test machine, which fetches the recordings and ends with its copy. It is the last commit that runs:

```bash
# BUCKET is "bucket" in the parameter /softdigit/tests/config
aws s3 cp --recursive voice-recordings/ "s3://$BUCKET/voice-trial/recordings/" --profile softdigit
npm run test:aws -- --voice-trial
```

Make the first run with two or three recordings of each language, to see that AWS takes all three ways. A way that fails five times
in a row is given up, and the others go on.

**What it costs.** One recording in one way is at most $0.0025 up to 15 seconds: the 240 recordings of six people in three ways are
$1.80, and the machine is paid by the minute. They take about twenty minutes; the machine ends itself after 55. No run spends more
than two dollars: the cost of a recording is taken off before it is sent, nothing is sent twice, and a plan that could cost more is
refused. Without `--pay`, which the test machine gives by itself, the command sends nothing.

## Reading the result

First comes each sentence with what was heard, then one table with a line for each language and way:

| Way | What it shows |
|---|---|
| A | as voice notes are heard today: one language picked out of three |
| B | the language told beforehand, as if a person had set "I speak Tamil" |
| C | several languages in one recording |

| Column | Meaning |
|---|---|
| Numbers | right ones, in the order they were said. One heard for another is one mistake, and so is one that nobody said |
| Products, People | found in the heard words by the matching that the assistant uses, slips and other letters included |
| Words | the share that was heard. Only a hint: a word may be spelt in two ways |
| All right | every number, product and person right |
| Wait per second | seconds until the words were there, for each second of speech |
| Cost | at most. AWS may charge less for short recordings |
| Failed | the service gave no answer. These are not counted in the other columns |

"All right" is what a program can see. **Whether a sentence could have been sent without touching it, a person marks** in the lines
above the table. That is the 70 of 100.

## Afterwards

Delete the recordings on every computer and phone they passed through, the folder in the bucket if the 30 days are not over, and
the results of the run (`runs/<run>/` in the bucket and `test-results/aws/<run>/`), which hold the heard words.
