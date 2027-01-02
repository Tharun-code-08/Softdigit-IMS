// The practice server: one small machine with made-up data, for trying test builds of the phone app.
//
//   node scripts/practice-server/run.mjs setup           creates what is missing (safe to run again)
//   node scripts/practice-server/run.mjs deploy [ref]    builds that commit on a throw-away machine and starts it (default: HEAD)
//   node scripts/practice-server/run.mjs deploy [ref] --reset   the same, on an empty database with new demo data
//   node scripts/practice-server/run.mjs deploy [ref] --build-there   the same, built on the small server itself (an hour or more)
//   node scripts/practice-server/run.mjs seed            adds the HR data and payroll that are missing, and check-ins up to now
//   node scripts/practice-server/run.mjs status | logs
//   node scripts/practice-server/run.mjs stop | start    stopped, only the disk and the address are paid for
//   node scripts/practice-server/run.mjs remove --yes    deletes everything it made
//
// See docs/practice-server.md. Settings and demo sign-ins live in the Parameter Store of the AWS account, not here:
// this repository is public.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CHAT_MODEL, PHOTO_MODEL } from './ai-door.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const NAME = 'softdigit-practice';
const REGION = 'ap-south-1';
const INSTANCE_TYPE = 't3a.medium';
const DISK_GB = 30;
const CONFIG = '/softdigit/practice/config';
const LOGINS = '/softdigit/practice/logins';
const ORIGIN_SECRET = '/softdigit/practice/origin';
const BUDGET = `${NAME}-30`;
const BUDGET_ALERTS = [27, 30]; // dollars of this month's tagged costs
const BUDGET_LIKE = 'softdigit-tests-25'; // its alert addresses get this budget's alerts too
const UBUNTU = '/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id';
const CACHING_DISABLED = '4135ea2d-6df8-44a3-9df3-4b5a84be39ad'; // AWS managed cache policy
const ALL_VIEWER = '216adef6-5c7f-47e4-b989-5492eafa07d3'; // AWS managed origin request policy
const profile = process.env.PRACTICE_AWS_PROFILE ?? 'softdigit';

const [command = 'status', ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith('--')));
const ref = rest.find((a) => !a.startsWith('--')) ?? 'HEAD';
const temp = mkdtempSync(join(tmpdir(), 'practice-'));

function aws(...args) {
  const out = execFileSync('aws', [...args, '--profile', profile, '--region', REGION, '--output', 'json'], {
    encoding: 'utf8',
    maxBuffer: 64e6,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Without this the CLI on Windows fails on signs like a rupee in the server's log.
    env: { ...process.env, AWS_CLI_OUTPUT_ENCODING: 'UTF-8' },
  });
  return out.trim() ? JSON.parse(out) : null;
}
const MISSING = /NoSuch|NotFound|Not Found|does not exist|ParameterNotFound|InvocationDoesNotExist|\(404\)/i;
/** The answer of a command, or undefined when the thing it asks about is not there. */
function find(...args) {
  try {
    return aws(...args) ?? {};
  } catch (error) {
    if (MISSING.test(String(error.stderr))) return undefined;
    throw new Error(String(error.stderr || error));
  }
}
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const file = (name, content) => {
  writeFileSync(join(temp, name), content);
  return join(temp, name);
};
const asFile = (name, value) => `file://${file(name, JSON.stringify(value)).replaceAll('\\', '/')}`;
/** A script for the server, without the line ends that Windows gives it. */
const script = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const upload = (path, bucket, key) =>
  execFileSync('aws', ['s3', 'cp', '--only-show-errors', path, `s3://${bucket}/${key}`, '--profile', profile, '--region', REGION], { stdio: 'inherit' });
const readParameter = (name) => find('ssm', 'get-parameter', '--name', name, '--with-decryption')?.Parameter?.Value;
const putSecret = (name, value) => {
  aws('ssm', 'put-parameter', '--cli-input-json', asFile('secret.json', { Name: name, Type: 'SecureString', Value: value, Tags: [{ Key: 'Project', Value: NAME }] }));
  rmSync(join(temp, 'secret.json'), { force: true });
};
const readConfig = () => {
  const value = readParameter(CONFIG);
  if (!value) throw new Error('No practice server yet. Run: node scripts/practice-server/run.mjs setup');
  return JSON.parse(value);
};

const instances = () =>
  aws('ec2', 'describe-instances', '--filters', `Name=tag:Project,Values=${NAME}`, 'Name=instance-state-name,Values=pending,running,stopping,stopped')
    .Reservations.flatMap((r) => r.Instances);
// With no distribution at all the CLI prints nothing.
const distributions = () => (aws('cloudfront', 'list-distributions')?.DistributionList?.Items ?? []).filter((d) => d.Comment === NAME);

/** Costs watched before anything is billed: without alerts there is no server. */
function ensureBudget(account) {
  if (find('budgets', 'describe-budget', '--account-id', account, '--budget-name', BUDGET) !== undefined) return;
  const people = new Map();
  for (const n of find('budgets', 'describe-notifications-for-budget', '--account-id', account, '--budget-name', BUDGET_LIKE)?.Notifications ?? []) {
    const list = find('budgets', 'describe-subscribers-for-notification', '--account-id', account, '--budget-name', BUDGET_LIKE, '--notification', asFile('n.json', n))?.Subscribers ?? [];
    for (const s of list) people.set(`${s.SubscriptionType} ${s.Address}`, s);
  }
  if (!people.size) throw new Error(`No alert address found on the budget ${BUDGET_LIKE}; nothing was created.`);
  const notifications = BUDGET_ALERTS.map((Threshold) => ({
    Notification: { NotificationType: 'ACTUAL', ComparisonOperator: 'GREATER_THAN', Threshold, ThresholdType: 'ABSOLUTE_VALUE' },
    Subscribers: [...people.values()].slice(0, 10),
  }));
  const budget = { BudgetName: BUDGET, BudgetLimit: { Amount: String(BUDGET_ALERTS.at(-1)), Unit: 'USD' }, TimeUnit: 'MONTHLY', BudgetType: 'COST', CostFilters: { TagKeyValue: [`user:Project$${NAME}`] } };
  aws('budgets', 'create-budget', '--account-id', account, '--budget', asFile('budget.json', budget), '--notifications-with-subscribers', asFile('subs.json', notifications));
  console.log(`Made a $${BUDGET_ALERTS.at(-1)} a month budget with alerts at $${BUDGET_ALERTS.join(' and $')}.`);
}

function ensureBucket(bucket) {
  if (find('s3api', 'head-bucket', '--bucket', bucket) === undefined) {
    aws('s3api', 'create-bucket', '--bucket', bucket, '--create-bucket-configuration', `LocationConstraint=${REGION}`);
    console.log(`Made the bucket ${bucket}.`);
  }
  // Every time, so that a setup that stopped half way is completed.
  aws('s3api', 'put-public-access-block', '--bucket', bucket, '--public-access-block-configuration', 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true');
  aws('s3api', 'put-bucket-encryption', '--bucket', bucket, '--server-side-encryption-configuration', asFile('enc.json', { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] }));
  aws('s3api', 'put-bucket-lifecycle-configuration', '--bucket', bucket, '--lifecycle-configuration', asFile('life.json', { Rules: [{ ID: 'old-code', Status: 'Enabled', Filter: { Prefix: 'code/' }, Expiration: { Days: 14 }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }] }));
  aws('s3api', 'put-bucket-tagging', '--bucket', bucket, '--tagging', asFile('tags.json', { TagSet: [{ Key: 'Project', Value: NAME }] }));
}

/** The server may read its code and its own settings, and nothing else in the account. */
function ensureRole(account, bucket) {
  if (find('iam', 'get-role', '--role-name', NAME) === undefined) {
    aws('iam', 'create-role', '--role-name', NAME, '--assume-role-policy-document', asFile('trust.json', { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }] }), '--tags', `Key=Project,Value=${NAME}`);
    console.log('Made the server role.');
  }
  aws('iam', 'attach-role-policy', '--role-name', NAME, '--policy-arn', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore');
  const own = 'arn:aws:ssm:*:*:parameter/softdigit/practice/*';
  const photoProfile = `arn:aws:bedrock:${REGION}:${account}:inference-profile/${PHOTO_MODEL}`;
  aws('iam', 'put-role-policy', '--role-name', NAME, '--policy-name', 'practice', '--policy-document', asFile('policy.json', {
    Version: '2012-10-17',
    Statement: [
      { Effect: 'Allow', Action: 's3:GetObject', Resource: `arn:aws:s3:::${bucket}/code/*` },
      { Effect: 'Allow', Action: 'ssm:GetParameter', Resource: `arn:aws:ssm:${REGION}:${account}:parameter/softdigit/practice/*` },
      // Ask AI: one model for questions and one for photos (ai-door.mjs holds the same names).
      { Effect: 'Allow', Action: 'bedrock:CallWithBearerToken', Resource: '*' },
      { Effect: 'Allow', Action: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'], Resource: `arn:aws:bedrock:${REGION}::foundation-model/${CHAT_MODEL}` },
      { Effect: 'Allow', Action: 'bedrock:InvokeModel', Resource: photoProfile },
      {
        Effect: 'Allow',
        Action: 'bedrock:InvokeModel',
        Resource: [REGION, 'ap-south-2'].map((region) => `arn:aws:bedrock:${region}::foundation-model/${PHOTO_MODEL.replace(/^in\./, '')}`),
        Condition: { StringEquals: { 'bedrock:InferenceProfileArn': photoProfile } },
      },
      // The managed policy above can read every parameter of the account; this takes that back.
      { Effect: 'Deny', Action: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParameterHistory'], NotResource: own },
      { Effect: 'Deny', Action: 'ssm:GetParametersByPath', Resource: '*' },
    ],
  }));
  if (find('iam', 'get-instance-profile', '--instance-profile-name', NAME) === undefined) {
    aws('iam', 'create-instance-profile', '--instance-profile-name', NAME, '--tags', `Key=Project,Value=${NAME}`);
  }
  const profileNow = aws('iam', 'get-instance-profile', '--instance-profile-name', NAME).InstanceProfile;
  if (!profileNow.Roles.some((r) => r.RoleName === NAME)) aws('iam', 'add-role-to-instance-profile', '--instance-profile-name', NAME, '--role-name', NAME);
}

/** Only CloudFront reaches the server, on port 80; there is no SSH. */
function ensureGroup() {
  const vpc = aws('ec2', 'describe-vpcs', '--filters', 'Name=is-default,Values=true').Vpcs[0].VpcId;
  const found = aws('ec2', 'describe-security-groups', '--filters', `Name=group-name,Values=${NAME}`, `Name=vpc-id,Values=${vpc}`).SecurityGroups[0];
  const id = found?.GroupId ?? aws('ec2', 'create-security-group', '--group-name', NAME, '--description', 'Practice server: web from CloudFront only', '--vpc-id', vpc, '--tag-specifications', `ResourceType=security-group,Tags=[{Key=Project,Value=${NAME}}]`).GroupId;
  if (!found?.IpPermissions?.length) {
    const list = aws('ec2', 'describe-managed-prefix-lists', '--filters', 'Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing').PrefixLists[0].PrefixListId;
    aws('ec2', 'authorize-security-group-ingress', '--group-id', id, '--ip-permissions', asFile('in.json', [{ IpProtocol: 'tcp', FromPort: 80, ToPort: 80, PrefixListIds: [{ PrefixListId: list, Description: 'CloudFront' }] }]));
  }
  return id;
}

/** Demo sign-ins, and the secret that only our own web address adds to its requests. */
function ensureSecrets() {
  if (!readParameter(LOGINS)) {
    const password = () => `Pr-${randomBytes(12).toString('base64url')}-7a!`;
    putSecret(LOGINS, JSON.stringify({ ownerEmail: 'owner@practice.test', ownerPassword: password(), demoPassword: password(), otpCode: String(randomInt(100000, 999999)) }));
    console.log(`Made demo sign-ins and kept them in the Parameter Store (${LOGINS}).`);
  }
  if (!readParameter(ORIGIN_SECRET)) putSecret(ORIGIN_SECRET, randomBytes(32).toString('hex'));
  return readParameter(ORIGIN_SECRET);
}

async function ensureInstance(group) {
  const found = instances()[0];
  if (found) {
    if (found.State.Name === 'stopped') {
      aws('ec2', 'start-instances', '--instance-ids', found.InstanceId);
      aws('ec2', 'wait', 'instance-running', '--instance-ids', found.InstanceId);
    }
    return found.InstanceId;
  }
  const tags = [{ Key: 'Project', Value: NAME }, { Key: 'Name', Value: NAME }];
  const request = {
    ImageId: aws('ssm', 'get-parameter', '--name', UBUNTU).Parameter.Value,
    InstanceType: INSTANCE_TYPE,
    MinCount: 1,
    MaxCount: 1,
    IamInstanceProfile: { Name: NAME },
    SecurityGroupIds: [group],
    CreditSpecification: { CpuCredits: 'standard' }, // never billed for extra CPU, except during a deploy (below)
    MetadataOptions: { HttpTokens: 'required', HttpPutResponseHopLimit: 1 },
    BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeSize: DISK_GB, VolumeType: 'gp3', Encrypted: true, DeleteOnTermination: true } }],
    TagSpecifications: ['instance', 'volume'].map((ResourceType) => ({ ResourceType, Tags: tags })),
    UserData: Buffer.from(script(join(here, 'bootstrap.sh'))).toString('base64'),
  };
  for (let attempt = 1; ; attempt++) {
    try {
      const id = aws('ec2', 'run-instances', '--cli-input-json', asFile('machine.json', request)).Instances[0].InstanceId;
      aws('ec2', 'wait', 'instance-running', '--instance-ids', id);
      console.log(`Started the server ${id}.`);
      return id;
    } catch (error) {
      // A new role takes a few seconds to be usable.
      if (attempt >= 6 || !/iamInstanceProfile|Invalid IAM Instance Profile/i.test(String(error.stderr))) throw new Error(String(error.stderr || error));
      await sleep(10_000);
    }
  }
}

/** A fixed address, so that stopping and starting the server keeps the same web address. */
function ensureAddress(instanceId) {
  const found = aws('ec2', 'describe-addresses', '--filters', `Name=tag:Project,Values=${NAME}`).Addresses[0];
  const address = found ?? aws('ec2', 'allocate-address', '--domain', 'vpc', '--tag-specifications', `ResourceType=elastic-ip,Tags=[{Key=Project,Value=${NAME}}]`);
  if (address.InstanceId !== instanceId) aws('ec2', 'associate-address', '--allocation-id', address.AllocationId, '--instance-id', instanceId);
  return address.PublicIp;
}

/** HTTPS in front of the server, on an AWS web address, so that no DNS record is needed. */
function ensureDistribution(ip, secret) {
  const origin = `ec2-${ip.replaceAll('.', '-')}.${REGION}.compute.amazonaws.com`;
  const headers = { Quantity: 1, Items: [{ HeaderName: 'X-Practice-Origin', HeaderValue: secret }] };
  const found = distributions()[0];
  if (found) {
    // A half-removed or moved one is put right rather than reused as it is.
    const { ETag, DistributionConfig } = aws('cloudfront', 'get-distribution-config', '--id', found.Id);
    const server = DistributionConfig.Origins.Items[0];
    if (DistributionConfig.Enabled && server.DomainName === origin && server.CustomHeaders?.Items?.[0]?.HeaderValue === secret) return found;
    DistributionConfig.Enabled = true;
    server.DomainName = origin;
    server.CustomHeaders = headers;
    aws('cloudfront', 'update-distribution', '--id', found.Id, '--if-match', ETag, '--distribution-config', asFile('on.json', DistributionConfig));
    return found;
  }
  const distribution = (readTimeout) => ({
    CallerReference: `${NAME}-${Date.now()}`,
    Comment: NAME,
    Enabled: true,
    PriceClass: 'PriceClass_200',
    HttpVersion: 'http2and3',
    IsIPV6Enabled: true,
    Origins: {
      Quantity: 1,
      Items: [{ Id: 'server', DomainName: origin, CustomHeaders: headers, CustomOriginConfig: { HTTPPort: 80, HTTPSPort: 443, OriginProtocolPolicy: 'http-only', OriginReadTimeout: readTimeout, OriginKeepaliveTimeout: 60, OriginSslProtocols: { Quantity: 1, Items: ['TLSv1.2'] } } }],
    },
    DefaultCacheBehavior: {
      TargetOriginId: 'server',
      ViewerProtocolPolicy: 'redirect-to-https',
      AllowedMethods: { Quantity: 7, Items: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE'], CachedMethods: { Quantity: 2, Items: ['GET', 'HEAD'] } },
      Compress: false,
      CachePolicyId: CACHING_DISABLED,
      OriginRequestPolicyId: ALL_VIEWER,
    },
    ViewerCertificate: { CloudFrontDefaultCertificate: true },
    Restrictions: { GeoRestriction: { RestrictionType: 'none', Quantity: 0 } },
  });
  const create = (timeout) =>
    aws('cloudfront', 'create-distribution-with-tags', '--distribution-config-with-tags', asFile('cf.json', { DistributionConfig: distribution(timeout), Tags: { Items: [{ Key: 'Project', Value: NAME }] } })).Distribution;
  let made;
  try {
    made = create(120);
  } catch (error) {
    if (!/OriginReadTimeout/i.test(String(error.stderr))) throw new Error(String(error.stderr || error));
    made = create(60);
  }
  console.log(`Made the web address https://${made.DomainName} (ready in a few minutes).`);
  return made;
}

async function setup() {
  const account = aws('sts', 'get-caller-identity').Account;
  const bucket = `${NAME}-${account}`;
  ensureBudget(account);
  ensureBucket(bucket);
  ensureRole(account, bucket);
  const group = ensureGroup();
  const secret = ensureSecrets();
  const instanceId = await ensureInstance(group);
  const ip = ensureAddress(instanceId);
  const distribution = ensureDistribution(ip, secret);
  const config = { bucket, instanceId, domain: distribution.DomainName, distributionId: distribution.Id };
  aws('ssm', 'put-parameter', '--cli-input-json', asFile('config.json', { Name: CONFIG, Type: 'String', Value: JSON.stringify(config), Overwrite: true }));
  console.log(`Ready: https://${config.domain}  (deploy next: node scripts/practice-server/run.mjs deploy)`);
}

async function online(instanceId) {
  for (let i = 0; i < 90; i++) {
    const info = aws('ssm', 'describe-instance-information', '--filters', `Key=InstanceIds,Values=${instanceId}`).InstanceInformationList[0];
    if (info?.PingStatus === 'Online') return;
    await sleep(10_000);
  }
  throw new Error('The server did not report in. See the EC2 console (system log).');
}

async function onServer(config, commands) {
  await online(config.instanceId);
  const sent = aws('ssm', 'send-command', '--cli-input-json', asFile('command.json', { InstanceIds: [config.instanceId], DocumentName: 'AWS-RunShellScript', Comment: 'practice server', Parameters: { commands: ['#!/bin/bash', ...commands], executionTimeout: ['10800'] } }));
  const id = sent.Command.CommandId;
  let shown = '';
  let unanswered = 0;
  for (;;) {
    await sleep(10_000);
    let result;
    try {
      result = find('ssm', 'get-command-invocation', '--command-id', id, '--instance-id', config.instanceId);
      unanswered = 0;
    } catch (error) {
      // A short break of the connection must not leave the server working unwatched.
      if (++unanswered > 12) throw error;
    }
    if (!result) continue;
    const output = result.StandardOutputContent ?? '';
    if (output.length > shown.length) process.stdout.write(output.slice(shown.length));
    shown = output;
    if (['Success', 'Failed', 'Cancelled', 'TimedOut'].includes(result.Status)) {
      if (result.Status !== 'Success') throw new Error(`The server step ${result.Status.toLowerCase()}.\n${result.StandardErrorContent ?? ''}`);
      return;
    }
  }
}

const cpu = (instanceId, credits) =>
  aws('ec2', 'modify-instance-credit-specification', '--instance-credit-specifications', `InstanceId=${instanceId},CpuCredits=${credits}`);

/** The files a server step needs, uploaded next to the code they belong to. */
function uploadSteps(config, sha) {
  upload(file('deploy.sh', script(join(here, 'deploy.sh'))), config.bucket, `code/${sha}/deploy.sh`);
  upload(file('build.sh', script(join(here, 'build.sh'))), config.bucket, `code/${sha}/build.sh`);
  upload(file('seed.mjs', script(join(root, 'apps/api/scripts/seed-demo-data.mjs'))), config.bucket, `code/${sha}/seed.mjs`);
  upload(file('seed-hr.mjs', script(join(root, 'apps/api/scripts/seed-demo-hr.mjs'))), config.bucket, `code/${sha}/seed-hr.mjs`);
  upload(file('seed-pay.mjs', script(join(root, 'apps/api/scripts/seed-demo-pay.mjs'))), config.bucket, `code/${sha}/seed-pay.mjs`);
  upload(file('seed-fields.mjs', script(join(root, 'apps/api/scripts/seed-demo-own-fields.mjs'))), config.bucket, `code/${sha}/seed-fields.mjs`);
  upload(file('ai-door.mjs', script(join(here, 'ai-door.mjs'))), config.bucket, `code/${sha}/ai-door.mjs`);
  upload(file('pass.mjs', script(join(here, '../aws-tests/pass.mjs'))), config.bucket, `code/${sha}/pass.mjs`);
}

const step = (config, sha, mode, build = '') => [
  'set -e',
  'cloud-init status --wait >/dev/null 2>&1 || true',
  `aws s3 cp --only-show-errors --region ${REGION} s3://${config.bucket}/code/${sha}/deploy.sh /root/practice-deploy.sh`,
  `bash /root/practice-deploy.sh ${config.bucket} ${sha} ${config.domain} ${mode} ${build}`,
];

/** Builds that commit on a throw-away machine, which leaves the result next to the code. */
async function buildElsewhere(config, sha) {
  // Ctrl+C reaches the other script too. It ends its machine first, and this one waits for that.
  const wait = () => {};
  process.on('SIGINT', wait);
  const tests = join(here, '../aws-tests/run.mjs');
  const build = spawn(process.execPath, [tests, `--build=${sha}`, `--site=${config.domain}`, `--to=${config.bucket}/code/${sha}/built.tar.gz`], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, TEST_AWS_PROFILE: process.env.TEST_AWS_PROFILE ?? profile },
  });
  const [code] = await once(build, 'exit');
  process.off('SIGINT', wait);
  if (code !== 0) throw new Error('There is no build to deploy. The practice server was not touched. To build on it instead, add --build-there.');
}

async function deploy(mode) {
  const config = readConfig();
  const sha = git(['rev-parse', `${ref}^{commit}`]);
  const buildThere = flags.has('--build-there');
  console.log(`Deploying ${sha.slice(0, 12)} to https://${config.domain}`);
  // Before a build is paid for.
  await online(config.instanceId);
  if (!buildThere) await buildElsewhere(config, sha);
  const archive = join(temp, 'code.tar.gz');
  git(['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar.gz', '-o', archive, sha]);
  upload(archive, config.bucket, `code/${sha}.tar.gz`);
  uploadSteps(config, sha);
  // A deploy needs more CPU than a small machine earns; the extra costs a few cents, only while it runs.
  cpu(config.instanceId, 'unlimited');
  try {
    await onServer(config, step(config, sha, mode, buildThere ? 'build-here' : ''));
  } finally {
    cpu(config.instanceId, 'standard');
  }
  await health(config);
}

async function health(config) {
  try {
    const response = await fetch(`https://${config.domain}/api/v1/health/ready`);
    console.log(`Health: ${response.status} https://${config.domain}`);
  } catch (error) {
    console.log(`Health: not reachable yet (${error.cause?.code ?? error.message}). A new web address takes a few minutes.`);
  }
}

async function status() {
  const config = readConfig();
  const instance = instances()[0];
  const distribution = aws('cloudfront', 'get-distribution', '--id', config.distributionId).Distribution;
  console.log(`Server: ${instance ? `${instance.InstanceId} ${instance.State.Name}` : 'none'}`);
  console.log(`Web address: https://${config.domain} (${distribution.Status})`);
  console.log(`Sign-ins: aws ssm get-parameter --name ${LOGINS} --with-decryption --profile ${profile} --region ${REGION} --query Parameter.Value --output text`);
  console.log('(in Git Bash, put MSYS_NO_PATHCONV=1 in front)');
  if (instance?.State.Name === 'running') await health(config);
}

async function remove() {
  if (!flags.has('--yes')) throw new Error('This deletes the practice server and its data. Add --yes.');
  const account = aws('sts', 'get-caller-identity').Account;
  const bucket = `${NAME}-${account}`;
  const drop = async (label, fn) => {
    try {
      await fn();
      console.log(`removed: ${label}`);
      return true;
    } catch (error) {
      process.exitCode = 1;
      console.log(`not removed: ${label} (${String(error.stderr ?? error.message).trim().split('\n').pop()})`);
      return false;
    }
  };
  let webGone = true;
  for (const found of distributions()) {
    webGone = (await drop('web address', async () => {
      const current = aws('cloudfront', 'get-distribution-config', '--id', found.Id);
      if (current.DistributionConfig.Enabled) {
        aws('cloudfront', 'update-distribution', '--id', found.Id, '--if-match', current.ETag, '--distribution-config', asFile('off.json', { ...current.DistributionConfig, Enabled: false }));
      }
      aws('cloudfront', 'wait', 'distribution-deployed', '--id', found.Id);
      aws('cloudfront', 'delete-distribution', '--id', found.Id, '--if-match', aws('cloudfront', 'get-distribution-config', '--id', found.Id).ETag);
    })) && webGone;
  }
  for (const instance of instances()) await drop(`server ${instance.InstanceId}`, () => {
    aws('ec2', 'terminate-instances', '--instance-ids', instance.InstanceId);
    aws('ec2', 'wait', 'instance-terminated', '--instance-ids', instance.InstanceId);
  });
  // The fixed address stays while a web address still points at it: someone else could get it next.
  if (webGone) {
    for (const address of aws('ec2', 'describe-addresses', '--filters', `Name=tag:Project,Values=${NAME}`).Addresses) {
      await drop('fixed address', () => aws('ec2', 'release-address', '--allocation-id', address.AllocationId));
    }
  } else {
    console.log('kept: the fixed address, until the web address is gone (run remove again)');
  }
  for (const group of aws('ec2', 'describe-security-groups', '--filters', `Name=group-name,Values=${NAME}`).SecurityGroups) {
    await drop('security group', () => aws('ec2', 'delete-security-group', '--group-id', group.GroupId));
  }
  await drop('role', () => {
    find('iam', 'remove-role-from-instance-profile', '--instance-profile-name', NAME, '--role-name', NAME);
    find('iam', 'delete-instance-profile', '--instance-profile-name', NAME);
    find('iam', 'delete-role-policy', '--role-name', NAME, '--policy-name', 'practice');
    find('iam', 'detach-role-policy', '--role-name', NAME, '--policy-arn', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore');
    find('iam', 'delete-role', '--role-name', NAME);
  });
  await drop('bucket', () => {
    if (find('s3api', 'head-bucket', '--bucket', bucket) === undefined) return;
    execFileSync('aws', ['s3', 'rm', `s3://${bucket}`, '--recursive', '--only-show-errors', '--profile', profile, '--region', REGION]);
    aws('s3api', 'delete-bucket', '--bucket', bucket);
  });
  await drop('settings', () => aws('ssm', 'delete-parameters', '--names', CONFIG, LOGINS, ORIGIN_SECRET));
  await drop('budget', () => find('budgets', 'delete-budget', '--account-id', account, '--budget-name', BUDGET));
}

const commands = {
  setup,
  deploy: () => deploy(flags.has('--reset') ? 'reset' : 'release'),
  seed: async () => {
    const config = readConfig();
    const sha = git(['rev-parse', 'HEAD']);
    uploadSteps(config, sha);
    await onServer(config, step(config, sha, 'seed'));
  },
  status,
  logs: async () => onServer(readConfig(), ['tail -n 200 /var/log/softdigit-practice/api.log | tail -c 20000']),
  stop: async () => {
    for (const i of instances()) aws('ec2', 'stop-instances', '--instance-ids', i.InstanceId);
    console.log('Stopping. The disk and the fixed address are still paid for.');
  },
  start: async () => {
    for (const i of instances()) aws('ec2', 'start-instances', '--instance-ids', i.InstanceId);
    console.log('Starting. The databases and the server start by themselves.');
  },
  remove,
};

try {
  const run = commands[command];
  if (!run) throw new Error(`Unknown command "${command}". One of: ${Object.keys(commands).join(', ')}`);
  await run();
} finally {
  rmSync(temp, { recursive: true, force: true });
}
