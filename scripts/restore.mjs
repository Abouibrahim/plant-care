// Puts a backup file back into a new Supabase project (Phase 19), with plain Node 24 and no build step:
//   node scripts/restore.mjs <backup file>           checks the file and the project, writes nothing
//   node scripts/restore.mjs <backup file> --write   restores
// The project is named in .env.restore (RESTORE_SUPABASE_URL, RESTORE_SERVICE_ROLE_KEY), never in
// .env.local; RESTORE_ENV_FILE names another file, for the tests. The file is checked before
// .env.restore is read. The guide's chapter on restoring gives the whole sequence. Nothing here prints a key.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const USAGE = `Usage: node scripts/restore.mjs <backup file> [--write]
Checks the backup file (.json or .txt) and the project named in .env.restore, and prints what a
restore would do. With --write, restores the file into that project.`;

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function problemLine(problem) {
  return problem.table ? `${problem.table}: ${problem.message}` : problem.message;
}

/** A file's text without the byte-order mark (U+FEFF) an editor or Windows PowerShell 5.1 may put first. */
function withoutMark(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

async function main(args) {
  const write = args.includes("--write");
  const rest = args.filter((arg) => arg !== "--write");
  if (rest.length !== 1 || rest[0].startsWith("-")) {
    console.error(USAGE);
    return 2;
  }
  const [path] = rest;

  // The file, before anything else is read.
  let raw;
  try {
    raw = JSON.parse(withoutMark(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`Cannot read ${path} as a backup file: ${messageOf(error)}`);
    return 1;
  }
  const { AFTER_RESTORE_STEPS, BACKUP_TABLES, checkFile, checkTarget, emptyAllHint, keyProblem, restoreInto } = await import("../src/lib/backupFile.ts");
  const checked = checkFile(raw);
  if (!checked.ok) {
    console.error("File: refused");
    for (const problem of checked.problems) console.error(`  ${problemLine(problem)}`);
    return 1;
  }
  const { file } = checked;
  const rows = BACKUP_TABLES.reduce((sum, { name }) => sum + file.tables[name].length, 0);
  console.log(`File: OK (${rows} rows in ${BACKUP_TABLES.length} tables)`);

  // The project, named in .env.restore only: the two names are taken from the file alone, so one left in
  // the shell cannot choose the project. The file is read as text and parsed as process.loadEnvFile parses
  // it, once a byte-order mark is dropped: Windows PowerShell 5.1 writes one when it saves UTF-8 (Out-File
  // -Encoding utf8, Set-Content -Encoding utf8), and the parser would make it part of the first name.
  delete process.env.RESTORE_SUPABASE_URL;
  delete process.env.RESTORE_SERVICE_ROLE_KEY;
  try {
    const names = parseEnv(withoutMark(readFileSync(process.env.RESTORE_ENV_FILE ?? ".env.restore", "utf8")));
    for (const name of ["RESTORE_SUPABASE_URL", "RESTORE_SERVICE_ROLE_KEY"]) {
      if (names[name] !== undefined) process.env[name] = names[name];
    }
  } catch {
    // missing or unreadable: the line below says what is needed
  }
  const url = process.env.RESTORE_SUPABASE_URL;
  const key = process.env.RESTORE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Put RESTORE_SUPABASE_URL and RESTORE_SERVICE_ROLE_KEY in .env.restore");
    return 1;
  }
  // A key split over lines would come back whole inside the fetch's error: refused before any request.
  const keyLine = keyProblem(key);
  if (keyLine) {
    console.error(keyLine);
    return 1;
  }
  const { createClient } = await import("@supabase/supabase-js");
  let db;
  let host;
  try {
    host = new URL(url).host;
    db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  } catch (error) {
    console.error(`RESTORE_SUPABASE_URL in .env.restore cannot be used: ${messageOf(error)}`);
    return 1;
  }
  console.log(`Target: ${host}`);

  // The project beside the file.
  let target;
  try {
    target = await checkTarget(db, file);
  } catch (error) {
    console.error(`The target could not be read: ${messageOf(error)}`);
    return 1;
  }
  for (const r of target.reports) console.log(`${r.table}: ${r.inFile} in the file, ${r.inTarget} in the target, ${r.already} already there`);
  if (target.problems.length > 0) {
    for (const problem of target.problems) console.error(problemLine(problem));
    // Only for a project seen to hold rows of its own; never for a missing table or column, a wrong key or no network.
    const hint = emptyAllHint(target.reports);
    if (hint) console.error(hint);
    return 1;
  }
  if (!write) {
    console.log("Nothing written. Run again with --write to restore.");
    return 0;
  }

  // The restore.
  try {
    await restoreInto(db, file, (line) => console.log(line));
  } catch (error) {
    console.error(messageOf(error));
    console.error("Run the same command again to finish");
    return 1;
  }
  console.log("Restored. What is left:");
  for (const step of AFTER_RESTORE_STEPS) console.log(step);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
