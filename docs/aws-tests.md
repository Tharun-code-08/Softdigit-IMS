# All tests on a machine for one run

`npm run test:aws` runs every check of `.github/workflows` for your branch before you push it. It starts a large
machine at AWS, runs the checks side by side, prints each failed test and ends the machine. GitHub still checks every
pull request; nobody needs this command to open one.

| Command | Tests |
|---|---|
| `npm run test:aws` | the last commit, as GitHub would see it |
| `npm run test:aws -- --with-changes` | the files as they are now, also what is not committed |
| `npm run test:aws -- --only=e2e,types-api --specs=whatsapp` | only these jobs, and only spec files with that in their path (`--unit=` does the same for unit tests). A quick look while working; run all of them before a push |
| `npm run test:aws -- --real-ai` | the WhatsApp messages of `test/whatsapp-cases/messages.ts` through the real chat model, as production does (`--real-ai=few`: two of each file; `--real-ai=po-hindi,po-tamil`: these messages, three times each). It costs AI money, counted against the same limit; each file stops at $1. What the model did for each message is in `e2e/real-ai-*.jsonl` |
| `npm run test:aws -- --examples` | the golden questions of the chat ([chat actions](chat-actions.md)) through the real chat model: website and phone, WhatsApp, and both in Tamil and Hindi. Four groups side by side, and each asks no more once it has cost its share: $2.30 in all (`--ai-per-file=0.5` halves it). What was asked and said is in `examples-*.log` |
| `npm run test:aws -- --voice-trial` | nothing: it sends the recorded sentences of the [voice trial](voice-trial.md) through Amazon Transcribe. It costs AI money, two dollars at most, which count against the same limit |
| `npm run test:aws -- --full-price` | the same, on a machine that AWS cannot take back in the middle |
| `npm run test:aws -- --try-stops` | that each of the three stops below ends a machine |
| `npm run test:aws -- --image` | nothing: it makes a new saved image. Do this when "installing packages" shows up in each run |

You need the AWS command line with the profile `softdigit` (or `TEST_AWS_PROFILE`). Logs and reports are stored in
`test-results/aws/<run>`.

## How it works

- `scripts/aws-tests/run.mjs` packs the code, starts the machine and follows it. Its settings (machine, limit, network)
  are in the Parameter Store under `/softdigit/tests/config`, because this repository is public.
- `scripts/aws-tests/machine.sh` runs the checks. Each job sees its own copy of the code at the same path. Each group of
  the API e2e suite has its own PostgreSQL and Redis. `check-e2e-groups.mjs` proves that no spec file was left out.
- `test:cov` stands for both API unit steps of GitHub: it runs the same tests, with coverage.
- CodeQL runs only on GitHub.
- `scripts/practice-server/run.mjs deploy` borrows such a machine, only to build (see `docs/practice-server.md`). It runs no
  check and starts no database. It takes about five minutes and 5 cents, which count against the same monthly limit, and
  its clock ends it after 20 minutes.

**A new check in a workflow belongs in `machine.sh` too.**

## What keeps it safe

- The machine accepts no connection. It can read its own code package and write its own results, nothing else.
- For `--real-ai` its role may ask one model (`deepseek.v3.2`) in one region. The pass is made on the machine, ends within the hour,
  and is never stored with the results. No key is copied to it.
- For `--voice-trial` it may also use Amazon Transcribe and read the folder of the recordings. They are not stored with the results.
- It knows only invented data, and refuses code that contains a `.env` file. The recordings of a voice trial are real voices, which
  read invented sentences.
- It is no GitHub runner: in a public repository, a stranger's pull request could then run code on it.
- Three things end it: the end of the tests, a clock on the machine, and a check outside it every ten minutes.
- A run that could pass the monthly limit is not started.
