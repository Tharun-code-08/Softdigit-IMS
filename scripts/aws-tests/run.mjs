// Runs every check of this repository on a machine that exists only for this run.
//
//   npm run test:aws                     tests the last commit of this branch, pushed or not
//   npm run test:aws -- --with-changes   tests the files as they are now, also what is not committed
//   npm run test:aws -- --only=e2e,types-api --specs=whatsapp   some checks only: a quick look, never the gate
//   npm run test:aws -- --real-ai        the WhatsApp messages through the real chat model (--real-ai=few for a try, --real-ai=po-hindi,po-tamil for these three times); costs AI money
//   npm run test:aws -- --examples       the golden questions of the chat (website, phone and WhatsApp) through the real chat model; costs AI money
//   npm run test:aws -- --voice-trial    no test: the recorded sentences of docs/voice-trial.md through Amazon Transcribe; costs AI money
//   npm run test:aws -- --image          makes a new saved image (after many package updates)
//   npm run test:aws -- --try-stops      proves on three small machines that each stop works
//
// scripts/practice-server/run.mjs calls it with --build=<commit> --site=<web address> --to=<bucket/key>: no test, only a build.
//
// See docs/aws-tests.md. Settings live in the Parameter Store of the AWS account, not here: this repository is public.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { MOST_FOR_AI, MOST_FOR_VOICE, budget, costOf, monthOf } from './cost.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// The checkout the command is called in, which may be another worktree than the one of this file.
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const LABEL = 'softdigit-tests';
const PARAMETER = '/softdigit/tests/config';
const profile = process.env.TEST_AWS_PROFILE ?? 'softdigit';
const args = new Set(process.argv.slice(2));
/** The value of --name=value; only plain words, because it ends up in a script on the machine. */
const option = (name) => {
  const value = [...args].find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';
  if (value && !/^[\w,./-]+$/.test(value)) throw new Error(`--${name} takes words and commas only.`);
  return value;
};
/** "all", "few" or the names of some messages when the real chat model is asked; then only its own spec files run, unless others are named. */
const examples = args.has('--examples');
const realAi = examples ? 'examples' : args.has('--real-ai') ? 'all' : option('real-ai');
/** Dollars each of the five files may spend on the model: a few chosen messages need far less than all of them. */
const aiPerFile = Number(option('ai-per-file')) || (realAi === 'all' || examples ? MOST_FOR_AI / 5 : 0.3);
if (!(aiPerFile > 0 && aiPerFile <= MOST_FOR_AI / 5)) throw new Error(`--ai-per-file is more than 0 and at most ${MOST_FOR_AI / 5}.`);
const voiceTrial = args.has('--voice-trial');
const mostForAi = voiceTrial ? MOST_FOR_VOICE : realAi ? aiPerFile * (examples ? 2.3 : 5) : 0;
const only = examples ? 'examples' : option('only') || (realAi ? 'e2e' : '');
const specs = option('specs') || (realAi && !examples ? 'whatsapp-ai' : '');
const toBuild = option('build');
const temp = mkdtempSync(join(tmpdir(), 'aws-tests-'));

function aws(...command) {
  const out = execFileSync('aws', [...command, '--profile', profile, '--output', 'json'], { encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] });
  return out.trim() ? JSON.parse(out) : null;
}
const git = (command, env = {}) => execFileSync('git', command, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
const file = (name, content) => {
  writeFileSync(join(temp, name), content);
  return join(temp, name);
};
const asFile = (name, value) => `file://${file(name, JSON.stringify(value)).replaceAll('\\', '/')}`;

const config = JSON.parse(aws('ssm', 'get-parameter', '--name', PARAMETER).Parameter.Value);
const bucket = `s3://${config.bucket}`;
const upload = (path, key) => execFileSync('aws', ['s3', 'cp', '--only-show-errors', path, `${bucket}/${key}`, '--profile', profile], { stdio: 'inherit' });
/** A script for the machine, without the line ends that Windows gives it. */
const uploadScript = (name, run, folder = here) => upload(file(name, readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n')), `input/${run}/${name}`);
function readJson(key) {
  const path = join(temp, 'read.json');
  const done = spawnSync('aws', ['s3api', 'get-object', '--bucket', config.bucket, '--key', key, path, '--profile', profile], { encoding: 'utf8' });
  return done.status === 0 ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

/** The code to test or to build, packed. Ignored files stay out, as in a push. */
function pack(commit = 'HEAD') {
  const open = commit === 'HEAD' && git(['status', '--porcelain']);
  let tree = git(['rev-parse', commit]);
  if (args.has('--with-changes')) {
    const index = { GIT_INDEX_FILE: join(temp, 'index') };
    git(['read-tree', 'HEAD'], index);
    git(['add', '--all'], index);
    tree = git(['write-tree'], index);
  } else if (open) {
    console.log(`Not tested: ${open.split('\n').length} changed files that are not committed (add --with-changes to include them).`);
  }
  // Line ends as they are in the repository, not as Windows wants them.
  const path = join(temp, 'repo.tar.gz');
  git(['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar.gz', '-1', '-o', path, tree]);
  return path;
}

const userData = (run, script, env, minutes) => `#!/bin/bash
# The machine ends itself, whatever happens to the tests or to the computer that started it.
systemd-run --on-active=${minutes}min --timer-property=AccuracySec=1s systemctl poweroff
exec >/var/log/tests.log 2>&1
command -v aws || { apt-get update && apt-get install -y unzip curl && curl -fsSL https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/cli.zip && unzip -q /tmp/cli.zip -d /tmp/cli && /tmp/cli/aws/install; rm -rf /tmp/cli /tmp/cli.zip; }
aws s3 cp --only-show-errors ${bucket}/input/${run}/repo.tar.gz /root/repo.tar.gz
aws s3 cp --only-show-errors ${bucket}/input/${run}/${script} /root/${script}
${env} bash /root/${script}
echo "{\\"exit\\":$?}" >/tmp/end.json
aws s3 cp --only-show-errors /var/log/tests.log ${bucket}/runs/${run}/machine.log
aws s3 cp --only-show-errors /tmp/end.json ${bucket}/runs/${run}/end.json
systemctl poweroff
`;

function launch({ run, image, type, script, env = '', minutes = 60, spot, atEnd = 'terminate' }) {
  const request = {
    ImageId: image, InstanceType: type, MinCount: 1, MaxCount: 1,
    IamInstanceProfile: { Name: config.profile },
    InstanceInitiatedShutdownBehavior: atEnd,
    MetadataOptions: { HttpTokens: 'required', HttpPutResponseHopLimit: 1 },
    BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeSize: config.diskGb, VolumeType: 'gp3', Encrypted: true, DeleteOnTermination: true, Throughput: 500, Iops: 6000 } }],
    TagSpecifications: ['instance', 'volume'].map((ResourceType) => ({ ResourceType, Tags: [{ Key: 'Project', Value: LABEL }, { Key: 'Name', Value: `${LABEL}-${run}` }] })),
    UserData: Buffer.from(userData(run, script, env, minutes)).toString('base64'),
    ...(spot ? { InstanceMarketOptions: { MarketType: 'spot', SpotOptions: { SpotInstanceType: 'one-time', InstanceInterruptionBehavior: 'terminate' } } } : {}),
  };
  let problem;
  for (const subnet of config.subnets) {
    try {
      const network = [{ DeviceIndex: 0, SubnetId: subnet, Groups: [config.group], AssociatePublicIpAddress: true }];
      return aws('ec2', 'run-instances', '--region', config.region, '--cli-input-json', asFile('machine.json', { ...request, NetworkInterfaces: network })).Instances[0];
    } catch (error) {
      problem = String(error.stderr ?? error);
      if (!/InsufficientInstanceCapacity|Unsupported|SpotMaxPriceTooLow|MaxSpotInstanceCountExceeded/.test(problem)) throw new Error(problem);
    }
  }
  if (spot) return null;
  throw new Error(problem);
}
const machine = (id) => aws('ec2', 'describe-instances', '--region', config.region, '--instance-ids', id).Reservations[0].Instances[0];
const end = (id) => aws('ec2', 'terminate-instances', '--region', config.region, '--instance-ids', id);

function spotPrice(type, zone) {
  const [price] = aws('ec2', 'describe-spot-price-history', '--region', config.region, '--instance-types', type, '--availability-zone', zone, '--product-descriptions', 'Linux/UNIX', '--max-items', '1').SpotPriceHistory;
  return Number(price?.SpotPrice ?? config.hourly);
}

/** What this month's machines cost, from the notes that every run leaves in the bucket. */
function runsOfMonth() {
  const listed = aws('s3api', 'list-objects-v2', '--bucket', config.bucket, '--prefix', `ledger/${monthOf(new Date())}/`)?.Contents ?? [];
  if (listed.length === 0) return [];
  const folder = join(temp, 'ledger');
  execFileSync('aws', ['s3', 'cp', '--only-show-errors', '--recursive', `${bucket}/ledger/${monthOf(new Date())}/`, folder, '--profile', profile]);
  return readdirSync(folder).map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')));
}
const note = (entry) => upload(file('ledger.json', JSON.stringify(entry)), `ledger/${monthOf(new Date(entry.startedAt))}/${entry.run}.json`);

const dollars = (amount) => `$${amount.toFixed(2)}`;
const time = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** Waits for the end of a machine, shows finished jobs, and says whether the tests came to their end. */
async function follow(run, id) {
  const shown = new Set();
  let phase = '';
  let unanswered = 0;
  for (;;) {
    await sleep(10_000);
    const status = readJson(`runs/${run}/status.json`);
    if (status && status.phase !== phase) console.log(`${time(status.seconds)}  ${(phase = status.phase)}`);
    for (const job of status?.jobs ?? []) {
      if (shown.has(job.name)) continue;
      shown.add(job.name);
      console.log(`       ${job.passed ? 'pass' : 'FAIL'}  ${job.name} (${time(job.seconds)})`);
    }
    if (status?.done) return status;
    let state;
    try {
      state = machine(id).State.Name;
      unanswered = 0;
    } catch (error) {
      // A short break of the connection must not end a run.
      if (++unanswered > 12) throw error;
    }
    if (['shutting-down', 'terminated', 'stopped'].includes(state)) {
      const last = readJson(`runs/${run}/status.json`);
      return last?.done ? last : null;
    }
  }
}

/** Every failed test by name, or the end of the job's log when it has no list. */
function explain(folder, job) {
  const report = { unit: 'unit', web: 'web' }[job.name] ?? (job.name.startsWith('e2e-') ? `api-${job.name}` : null);
  const names = [];
  try {
    for (const suite of JSON.parse(readFileSync(join(folder, 'e2e', `${report}.json`), 'utf8')).testResults) {
      const failed = suite.assertionResults.filter((one) => one.status === 'failed');
      const path = suite.name.replace(/^.*\/work\/repo\//, '');
      for (const one of failed) names.push(`${path}: ${one.fullName}`);
      if (suite.status === 'failed' && failed.length === 0) names.push(`${path}: did not start. ${String(suite.message).split('\n').find((line) => line.trim() && !line.includes('●')) ?? ''}`);
    }
  } catch {
    // No report: the log says it.
  }
  if (names.length > 0) return names;
  // eslint-disable-next-line no-control-regex -- the colours of the terminal
  const lines = readFileSync(join(folder, `${job.name}.log`), 'utf8').replace(/\u001b\[[0-9;]*m/g, '').trimEnd().split('\n');
  const telling = lines.filter((line) => /^\s*(●|✕|✖|×|FAIL|not ok)\s|error TS\d+|^\s+\d+:\d+\s+error\s|^Error/.test(line));
  return telling.length > 0 ? [...new Set(telling)].slice(0, 40) : lines.slice(-15);
}

/** Dollars the real model took, from what each spec file wrote down. */
function askedModel(folder) {
  const reports = readdirSync(join(folder, 'e2e'), { withFileTypes: true }).filter((one) => /^real-ai-.*\.jsonl$/.test(one.name));
  const lines = reports.flatMap((one) => readFileSync(join(folder, 'e2e', one.name), 'utf8').trim().split('\n'));
  return lines.reduce((sum, line) => sum + JSON.parse(line).dollars, 0);
}

/** Starts nothing that could pass the monthly limit. */
function checkLimit() {
  const runs = runsOfMonth();
  const { spent, fits } = budget({ runs, hourly: config.hourly, limit: config.limit, fixed: config.fixed, ai: mostForAi });
  console.log(`This month: ${runs.length} runs, about ${dollars(spent)} of ${dollars(config.limit)}.`);
  if (!fits) throw new Error('No machine was started: this run could pass the monthly limit.');
}
const nameOfRun = (commit) => `${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${git(['rev-parse', '--short', commit])}-${randomBytes(2).toString('hex')}`;

/** Runs machine.sh on a machine that is ended whatever happens. The status is null when the machine ended too early. */
async function onMachine(run, env, minutes) {
  let status = null;
  let entry;
  // The voice trial and the examples pay for each question, so they never start a second time because AWS took the machine back.
  for (const spot of args.has('--full-price') || voiceTrial || examples ? [false] : [true, false]) {
    const attempt = { run: spot ? run : `${run}-f` };
    const started = launch({ run, image: config.image, type: config.machine, script: 'machine.sh', spot, env: `RUN=${run} BUCKET=${config.bucket} ${env}`, minutes });
    if (!started) continue;
    entry = { ...attempt, machine: config.machine, spot, startedAt: started.LaunchTime, hourly: config.hourly, ...(mostForAi ? { ai: mostForAi } : {}) };
    const stop = () => {
      end(started.InstanceId);
      note({ ...entry, endedAt: new Date().toISOString() });
      console.log('\nStopped, and the machine is ended.');
      process.exit(130);
    };
    process.once('SIGINT', stop);
    try {
      if (spot) entry.hourly = spotPrice(config.machine, started.Placement.AvailabilityZone);
      note(entry);
      console.log(`Machine ${config.machine} at ${dollars(entry.hourly)} an hour. Ctrl+C ends it.`);
      status = await follow(run, started.InstanceId);
    } finally {
      process.off('SIGINT', stop);
      end(started.InstanceId);
      entry.endedAt = new Date().toISOString();
      note(entry);
    }
    if (status) break;
    if (spot) console.log('AWS took the machine back. Starting again at the full price.');
  }
  return { status, entry };
}

/** The logs and reports of a run, on this computer. */
function fetchResults(run) {
  const folder = join(root, 'test-results', 'aws', run);
  mkdirSync(folder, { recursive: true });
  execFileSync('aws', ['s3', 'cp', '--only-show-errors', '--recursive', `${bucket}/runs/${run}/results/`, folder, '--profile', profile]);
  return folder;
}
const showFailed = (folder, job) => console.log(`\n${job.name}\n${explain(folder, job).map((line) => `  ${line}`).join('\n')}`);

async function test() {
  checkLimit();
  const run = nameOfRun('HEAD');
  upload(pack(), `input/${run}/repo.tar.gz`);
  uploadScript('machine.sh', run);
  const { status, entry } = await onMachine(run, `GROUPS_E2E=${config.groups} REAL_AI='${realAi}' REAL_AI_LIMIT=${aiPerFile} ONLY='${only}' SPECS='${specs}' UNIT_SPECS='${option('unit')}'`, config.minutes);
  if (!status) throw new Error('The machine ended before the tests did.');

  const folder = fetchResults(run);
  if (realAi) {
    entry.ai = askedModel(folder);
    note(entry);
    console.log(`\nThe AI model took about ${dollars(entry.ai)}.`);
  }
  const failed = status.jobs.filter((job) => !job.passed);
  for (const job of failed) showFailed(folder, job);
  console.log(`\n${failed.length === 0 ? (only || specs ? 'These checks passed (a quick look: run all of them before a push)' : 'Everything passed') : `${failed.length} of ${status.jobs.length} jobs failed`} in ${time(status.seconds)}, for about ${dollars(costOf(entry))}. Logs: ${folder}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

/** Builds one commit for the practice server and puts the result where its script asked for it. */
async function build() {
  const [site, to] = [option('site'), option('to')];
  if (!site || !to) throw new Error('--build needs --site and --to. Use scripts/practice-server/run.mjs deploy.');
  checkLimit();
  const run = nameOfRun(toBuild);
  upload(pack(toBuild), `input/${run}/repo.tar.gz`);
  uploadScript('machine.sh', run);
  uploadScript('build.sh', run, join(here, '../practice-server'));
  // About five minutes, so a machine that hangs is not paid for a whole hour.
  const { status, entry } = await onMachine(run, `BUILD_FOR='${site}'`, 20);
  if (!status) throw new Error('The machine ended before the build did.');
  if (!status.jobs.some((job) => job.name === 'practice-build' && job.passed)) {
    const folder = fetchResults(run);
    for (const job of status.jobs) showFailed(folder, job);
    throw new Error(`\nThe build failed. Logs: ${folder}`);
  }
  // The machine reaches only the bucket of the tests, and the practice server only its own.
  execFileSync('aws', ['s3', 'cp', '--only-show-errors', `${bucket}/runs/${run}/built.tar.gz`, `s3://${to}`, '--profile', profile], { stdio: 'inherit' });
  console.log(`Built in ${time(status.seconds)}, for about ${dollars(costOf(entry))}.`);
}

/** Sends the recorded sentences through the speech service. The recordings come from the bucket and end with the machine. */
async function hearVoices() {
  checkLimit();
  const run = nameOfRun('HEAD');
  upload(pack(), `input/${run}/repo.tar.gz`);
  uploadScript('machine.sh', run);
  const { status, entry } = await onMachine(run, `VOICE_TRIAL=${mostForAi}`, 55);
  if (!status) throw new Error('The machine ended before the trial did.');
  const folder = fetchResults(run);
  const failed = status.jobs.filter((job) => !job.passed);
  if (!failed.some((job) => job.name !== 'voice-trial')) console.log(`\n${readFileSync(join(folder, 'voice-trial.log'), 'utf8')}`);
  else for (const job of failed) showFailed(folder, job);
  console.log(`${failed.length === 0 ? 'Done' : 'It failed'} in ${time(status.seconds)}, for at most ${dollars(costOf(entry))}. Logs: ${folder}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

async function makeImage() {
  const run = `image-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`;
  upload(pack(), `input/${run}/repo.tar.gz`);
  uploadScript('prepare-image.sh', run);
  const ubuntu = aws('ssm', 'get-parameter', '--region', config.region, '--name', '/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id').Parameter.Value;
  const { InstanceId: id, LaunchTime } = launch({ run, image: ubuntu, type: config.imageMachine, script: 'prepare-image.sh', spot: false, atEnd: 'stop' });
  const entry = { run, machine: config.imageMachine, spot: false, startedAt: LaunchTime, hourly: config.imageHourly };
  note(entry);
  console.log(`Preparing on ${id}`);
  try {
    while (machine(id).State.Name !== 'stopped') await sleep(15_000);
    if (readJson(`runs/${run}/end.json`)?.exit !== 0) throw new Error(`The preparation failed: ${bucket}/runs/${run}/machine.log`);
    const tags = ['image', 'snapshot'].map((ResourceType) => ({ ResourceType, Tags: [{ Key: 'Project', Value: LABEL }, { Key: 'Name', Value: `${LABEL}-${run}` }] }));
    const image = aws('ec2', 'create-image', '--region', config.region, '--instance-id', id, '--name', `${LABEL}-${run}`, '--tag-specifications', asFile('tags.json', tags)).ImageId;
    console.log(`Saving ${image}`);
    for (let state = 'pending'; state !== 'available'; await sleep(15_000)) {
      state = aws('ec2', 'describe-images', '--region', config.region, '--image-ids', image).Images[0].State;
      if (state === 'failed') throw new Error('AWS could not save the image');
    }
    const old = config.image;
    aws('ssm', 'put-parameter', '--region', config.region, '--name', PARAMETER, '--type', 'String', '--overwrite', '--value', asFile('config.json', { ...config, image }));
    if (old) {
      const snapshots = aws('ec2', 'describe-images', '--region', config.region, '--image-ids', old).Images[0]?.BlockDeviceMappings.flatMap((disk) => disk.Ebs?.SnapshotId ?? []) ?? [];
      aws('ec2', 'deregister-image', '--region', config.region, '--image-id', old);
      for (const snapshot of snapshots) aws('ec2', 'delete-snapshot', '--region', config.region, '--snapshot-id', snapshot);
    }
    console.log('The new image is in use.');
  } finally {
    end(id);
    note({ ...entry, endedAt: new Date().toISOString() });
  }
}

/** Starts three small machines and looks whether each ends the way it should, without help from this computer. */
async function tryStops() {
  const listed = aws('ec2', 'describe-instances', '--region', config.region, '--filters', `Name=tag:Project,Values=${LABEL}`, 'Name=instance-state-name,Values=pending,running').Reservations;
  if (listed.length > 0) throw new Error('A test is running, and this check would end it. Try again later.');
  const small = (name, script, minutes) => {
    const run = `stop-${name}-${Date.now()}`;
    upload(file('repo.tar.gz', ''), `input/${run}/repo.tar.gz`);
    upload(file('stop.sh', script), `input/${run}/stop.sh`);
    return launch({ run, image: config.image, type: 't3.small', script: 'stop.sh', spot: false, minutes }).InstanceId;
  };
  const started = Date.now();
  const ids = { 'end of the tests': small('end', 'true\n', 60), 'clock on the machine': small('clock', 'sleep 3600\n', 3), 'check from outside': small('outside', 'sleep 3600\n', 60) };
  const gone = (id) => ['shutting-down', 'terminated'].includes(machine(id).State.Name);
  const waitFor = async (name) => {
    while (!gone(ids[name])) {
      if (Date.now() - started > 15 * 60_000) throw new Error(`Does not work: ${name}`);
      await sleep(10_000);
    }
    console.log(`${time((Date.now() - started) / 1000)}  works: ${name}`);
  };
  try {
    await waitFor('end of the tests');
    await waitFor('clock on the machine');
    if (gone(ids['check from outside'])) throw new Error('The third machine ended before the check from outside came.');
    aws('lambda', 'invoke', '--region', config.region, '--function-name', `${LABEL}-reaper`, '--cli-binary-format', 'raw-in-base64-out', '--payload', '{"minutes":1}', join(temp, 'reaper.json'));
    await waitFor('check from outside');
  } finally {
    for (const id of Object.values(ids)) end(id);
  }
}

try {
  await (args.has('--image') ? makeImage() : args.has('--try-stops') ? tryStops() : toBuild ? build() : voiceTrial ? hearVoices() : test());
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
