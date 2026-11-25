"""Generate the read-only production pre-deploy check from the pending migrations.

Usage: python gen-precheck.py <first_pending_name_exclusive> <out.sql>
Reads migrations from the repo at origin/deploy (LF content, as the server has them). "Pre-existing" objects are decided
against the prodsim_base database (production's commit with data), so each probe applies to objects that should already
exist in production; on production itself every probe catches its own errors and reports them.
"""
import hashlib, re, subprocess, sys

AFTER = sys.argv[1]
OUT = sys.argv[2]
REPO = 'C:/Users/THARUN/Documents/Softdigit Projects/Inventory-control/.claude/worktrees/acc-01-stock-movement-cost'

def git(*args):
    return subprocess.run(['git', '-C', REPO, *args], capture_output=True, text=True, encoding='utf-8', check=True).stdout

names = sorted(n.split('/')[-1] for n in git('ls-tree', '--name-only', 'origin/deploy', 'apps/api/prisma/migrations/').split('\n') if n and not n.endswith('.toml'))
pending = [n for n in names if n > AFTER]
applied = [n for n in names if n <= AFTER]
sql_of = {n: git('show', f'origin/deploy:apps/api/prisma/migrations/{n}/migration.sql') for n in names}

def psql(db, q):
    return subprocess.run(['docker', 'exec', '-i', 'acc01-pg', 'psql', '-U', 'postgres', '-d', db, '-At', '-F', '\t'], input=q, capture_output=True, text=True, encoding='utf-8').stdout

base_tables = set(psql('prodsim_base', "SELECT tablename FROM pg_tables WHERE schemaname='public';").split())
base_cols = set(tuple(l.split('\t')) for l in psql('prodsim_base', "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public';").split('\n') if l)

def statements(sql):
    """Split SQL into statements, keeping $$ ... $$ bodies whole, dropping -- comments."""
    out, buf, dollar = [], [], None
    for line in sql.split('\n'):
        stripped = line.strip()
        if dollar is None and stripped.startswith('--'):
            continue
        buf.append(line)
        for m in re.finditer(r'\$[A-Za-z_]*\$', line):
            tag = m.group(0)
            dollar = None if dollar == tag else (tag if dollar is None else dollar)
        if dollar is None and stripped.endswith(';'):
            out.append('\n'.join(buf).strip()); buf = []
    if ''.join(buf).strip():
        out.append('\n'.join(buf).strip())
    return out

ident = r'"?([A-Za-z_][A-Za-z0-9_]*)"?'
def cols_of(s):
    return [c.strip().strip('"') for c in s.split(',') if c.strip()]

probes = []  # (kind, label, plpgsql body producing a text result or raising)
created_tables, created_cols = set(), set()

def q(s):
    return s.replace("'", "''")

def exists_probe(label, sql_cond):
    probes.append((label, f"IF NOT ({sql_cond}) THEN problem := 'MISSING'; END IF;"))

def absent_probe(label, sql_cond):
    probes.append((label, f"IF ({sql_cond}) THEN problem := 'ALREADY EXISTS (the migration would fail)'; END IF;"))

def count_probe(label, count_sql, what):
    probes.append((label, f"EXECUTE '{q(count_sql)}' INTO n; IF n > 0 THEN problem := n || ' {what}'; END IF;"))

def preexisting_table(t):
    return t in base_tables and t not in created_tables

for name in pending:
    for st in statements(sql_of[name]):
        s = ' '.join(st.split())
        m = re.match(r'CREATE TABLE (IF NOT EXISTS )?' + ident, s, re.I)
        if m:
            t = m.group(2); created_tables.add(t)
            if not m.group(1):
                absent_probe(f'{name}: table {t} is new', f"to_regclass('public.\"{t}\"') IS NOT NULL")
            continue
        m = re.match(r'CREATE TYPE ' + ident, s, re.I)
        if m:
            absent_probe(f'{name}: type {m.group(1)} is new', f"EXISTS (SELECT 1 FROM pg_type WHERE typname = '{m.group(1)}')")
            continue
        m = re.match(r'ALTER TABLE (?:ONLY )?' + ident + r' (.*)', s, re.I)
        if m:
            t, rest = m.group(1), m.group(2)
            if preexisting_table(t):
                exists_probe(f'{name}: table {t} exists', f"to_regclass('public.\"{t}\"') IS NOT NULL")
            for am in re.finditer(r'ADD COLUMN (IF NOT EXISTS )?' + ident, rest, re.I):
                c = am.group(2); created_cols.add((t, c))
                if not am.group(1) and preexisting_table(t):
                    absent_probe(f'{name}: column {t}.{c} is new', f"EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='{t}' AND column_name='{c}')")
            for am in re.finditer(r'ALTER COLUMN ' + ident + r' SET NOT NULL', rest, re.I):
                c = am.group(1)
                if preexisting_table(t) and (t, c) in base_cols:
                    count_probe(f'{name}: {t}.{c} becomes NOT NULL (preview; the migration may backfill first)', f'SELECT count(*) FROM "{t}" WHERE "{c}" IS NULL', 'rows are NULL now')
            fk = re.search(r'ADD CONSTRAINT ' + ident + r' FOREIGN KEY \(([^)]*)\) REFERENCES ' + ident + r' ?\(([^)]*)\)', rest, re.I)
            if fk:
                cname, fcols, rt, rcols = fk.group(1), cols_of(fk.group(2)), fk.group(3), cols_of(fk.group(4))
                absent_probe(f'{name}: constraint {cname} is new', f"EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '{cname}')")
                if preexisting_table(t) and all((t, c) in base_cols for c in fcols) and preexisting_table(rt):
                    join = ' AND '.join(f'r."{rc}" = x."{fc}"' for fc, rc in zip(fcols, rcols))
                    notnull = ' AND '.join(f'x."{fc}" IS NOT NULL' for fc in fcols)
                    count_probe(f'{name}: {t}({", ".join(fcols)}) -> {rt} has no orphans', f'SELECT count(*) FROM "{t}" x WHERE {notnull} AND NOT EXISTS (SELECT 1 FROM "{rt}" r WHERE {join})', 'orphan rows')
            else:
                cm = re.search(r'ADD CONSTRAINT ' + ident, rest, re.I)
                if cm:
                    absent_probe(f'{name}: constraint {cm.group(1)} is new', f"EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '{cm.group(1)}')")
            continue
        m = re.match(r'CREATE (UNIQUE )?INDEX (IF NOT EXISTS )?' + ident + r' ON (?:ONLY )?' + ident + r'(?: USING \w+)? ?\(([^)]*)\)( WHERE (.*?))?;?$', s, re.I)
        if m:
            uniq, ine, iname, t, icols, where = m.group(1), m.group(2), m.group(3), m.group(4), cols_of(m.group(5)), m.group(7)
            if not ine and not re.search(r'DROP INDEX (IF EXISTS )?"?' + iname + r'"?', sql_of[name], re.I):
                absent_probe(f'{name}: index {iname} is new', f"to_regclass('public.\"{iname}\"') IS NOT NULL")
            plain = all(re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', c) for c in icols)
            if uniq and preexisting_table(t) and plain and all((t, c) in base_cols for c in icols):
                cl = ', '.join(f'"{c}"' for c in icols)
                pred = f' WHERE {where}' if where else ''
                count_probe(f'{name}: unique {iname} on {t}({", ".join(icols)}) has no duplicates', f'SELECT count(*) FROM (SELECT {cl} FROM "{t}"{pred} GROUP BY {cl} HAVING count(*) > 1) d', 'duplicate groups')
            continue
        m = re.match(r'CREATE POLICY ' + ident + r' ON ' + ident, s, re.I)
        if m and re.search(r'DROP POLICY IF EXISTS "?' + m.group(1) + r'"?', sql_of[name], re.I):
            continue
        if m:
            absent_probe(f'{name}: policy {m.group(1)} on {m.group(2)} is new', f"EXISTS (SELECT 1 FROM pg_policies WHERE policyname = '{m.group(1)}' AND tablename = '{m.group(2)}')")
            continue
        m = re.match(r'CREATE TRIGGER ' + ident + r' .*? ON ' + ident, s, re.I)
        if m and not re.search(r'DROP TRIGGER IF EXISTS "?' + m.group(1), sql_of[name], re.I):
            absent_probe(f'{name}: trigger {m.group(1)} on {m.group(2)} is new', f"EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = '{m.group(1)}')")
            continue
        for um in re.finditer(r'(?:UPDATE|INSERT INTO|DELETE FROM|FROM|JOIN) ' + ident, s, re.I):
            t = um.group(1)
            if preexisting_table(t):
                exists_probe(f'{name}: table {t} exists (read or written)', f"to_regclass('public.\"{t}\"') IS NOT NULL")

# De-duplicate by label, keep order.
seen, uniq = set(), []
for p in probes:
    if p[0] not in seen:
        seen.add(p[0]); uniq.append(p)

checksums = {n: hashlib.sha256(sql_of[n].encode('utf-8')).hexdigest() for n in names}
pending_list = ', '.join(f"('{n}')" for n in pending)
applied_values = ', '.join(f"('{n}', '{checksums[n]}')" for n in applied)

lines = []
lines.append("\\set ON_ERROR_STOP 0")
lines.append("\\pset footer off")
lines.append("BEGIN TRANSACTION READ ONLY;")
lines.append("\\echo '== 1. Migration history =='")
lines.append("SELECT count(*) AS applied_rows, count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS failed_or_running, max(migration_name) FILTER (WHERE finished_at IS NOT NULL) AS last_applied FROM _prisma_migrations;")
lines.append("\\echo '== 2. The pending migrations (each should say pending) =='")
lines.append(f"SELECT v.name, CASE WHEN m.migration_name IS NULL THEN 'pending' WHEN m.finished_at IS NULL THEN 'FAILED OR UNFINISHED' ELSE 'already applied' END AS state FROM (VALUES {pending_list}) v(name) LEFT JOIN _prisma_migrations m ON m.migration_name = v.name ORDER BY v.name;")
lines.append("\\echo '== 3. Applied migrations missing from production, or changed since (should be empty) =='")
lines.append(f"SELECT v.name, CASE WHEN m.migration_name IS NULL THEN 'NOT APPLIED IN PRODUCTION' ELSE 'checksum differs (edited after applying)' END AS problem FROM (VALUES {applied_values}) v(name, checksum) LEFT JOIN _prisma_migrations m ON m.migration_name = v.name AND m.finished_at IS NOT NULL WHERE m.migration_name IS NULL OR m.checksum <> v.checksum ORDER BY v.name;")
lines.append("\\echo '== 4. Rows in production history that the repo does not have (informational) =='")
all_values = ', '.join(f"('{n}')" for n in names)
lines.append(f"SELECT migration_name FROM _prisma_migrations m WHERE NOT EXISTS (SELECT 1 FROM (VALUES {all_values}) v(name) WHERE v.name = m.migration_name) ORDER BY 1;")
lines.append(f"\\echo '== 5. What the {len(pending)} migrations need from the schema and data ({len(uniq)} probes; only problems print, then a total) =='")
body = ["DO $check$", "DECLARE n bigint; problem text; problems int := 0; probes int := 0;", "BEGIN"]
for label, code in uniq:
    body.append("  problem := NULL; probes := probes + 1;")
    body.append(f"  BEGIN {code} EXCEPTION WHEN OTHERS THEN problem := 'CHECK FAILED: ' || SQLERRM; END;")
    body.append(f"  IF problem IS NOT NULL THEN problems := problems + 1; RAISE NOTICE 'PROBLEM  %  ->  %', '{q(label)}', problem; END IF;")
body.append("  RAISE NOTICE 'probes run: %, problems: %', probes, problems;")
body.append("END $check$;")
lines.extend(body)
lines.append("\\echo '== 6. Row-level security on the main tenant tables (informational) =='")
lines.append("SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE relkind = 'r' AND relname IN ('companies','users','shops','products','customers','suppliers','invoice_header') ORDER BY 1;")
lines.append("ROLLBACK;")
open(OUT, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines) + '\n')
print(f'{len(pending)} pending, {len(applied)} applied, {len(uniq)} probes -> {OUT}')
