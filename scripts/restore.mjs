// Puts a backup file back into a new Supabase project (Phase 19), with plain Node 24 and no build step:
//   node scripts/restore.mjs <backup file>           checks the file and the project, writes nothing
//   node scripts/restore.mjs <backup file> --write   restores
// The project is named in .env.restore (RESTORE_SUPABASE_URL, RESTORE_SERVICE_ROLE_KEY), never in
// .env.local; RESTORE_ENV_FILE names another file, for the tests. The file is checked before
// .env.restore is read. The guide's chapter on restoring gives the whole sequence. Nothing here prints a key.
// Both files may be saved as UTF-8, with or without its mark, or as UTF-16LE with its mark.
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

/**
 * A file's text, read as bytes, for .env.restore and the backup file alike. A leading FF FE is UTF-16LE,
 * which Windows PowerShell 5.1 writes with `>` and with Out-File when no -Encoding is given; a leading
 * EF BB BF is UTF-8 with its mark, which the same shell writes with -Encoding utf8, and some editors
 * too. The mark is dropped. Anything else is read as UTF-8.
 */
function readText(path) {
  const bytes = readFileSync(path);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString("utf8");
  return bytes.toString("utf8");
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
    raw = JSON.parse(readText(path));
  } catch (error) {
    console.error(`Cannot read ${path} as a backup file: ${messageOf(error)}`);
    return 1;
  }
  const { AFTER_RESTORE_STEPS, BACKUP_TABLES, afterRefusal, checkFile, checkTarget, errorLine, keyProblem, restoreInto, rowsText } = await import("../src/lib/backupFile.ts");
  const checked = checkFile(raw);
  if (!checked.ok) {
    console.error("File: refused");
    for (const problem of checked.problems) console.error(`  ${problemLine(problem)}`);
    return 1;
  }
  const { file } = checked;
  const rows = BACKUP_TABLES.reduce((sum, { name }) => sum + file.tables[name].length, 0);
  console.log(`File: OK (${rowsText(rows)} in ${BACKUP_TABLES.length} tables)`);

  // The project, named in .env.restore only: the two values are taken from the file alone, never from the
  // environment, so a name left in the shell cannot choose the project, and a value is used as the file
  // holds it (the environment would cut one at a NUL). The file is parsed as process.loadEnvFile parses
  // it, once readText has decoded it and dropped its mark: the parser would make a mark part of the
  // first name, and reads nothing in UTF-16.
  let url;
  let key;
  try {
    const names = parseEnv(readText(process.env.RESTORE_ENV_FILE ?? ".env.restore"));
    url = names.RESTORE_SUPABASE_URL;
    key = names.RESTORE_SERVICE_ROLE_KEY;
  } catch {
    // missing or unreadable: the line below says what is needed
  }
  if (!url || !key) {
    console.error("Put RESTORE_SUPABASE_URL and RESTORE_SERVICE_ROLE_KEY in .env.restore");
    return 1;
  }
  // Refused before any request: a key with a line break or another control character, which would come
  // back whole inside the fetch's error, and the publishable key, which cannot write the tables.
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
    console.error(`The target could not be read: ${errorLine(error)}`);
    return 1;
  }
  for (const r of target.reports) console.log(`${r.table}: ${r.inFile} in the file, ${r.inTarget} in the target, ${r.already} already there`);
  if (target.problems.length > 0) {
    for (const problem of target.problems) console.error(problemLine(problem));
    // The statement that empties the project only for one seen to hold rows of its own and none of the file;
    // a warning in its place when it may be the project the backup came from; nothing for a project in use,
    // a missing table or column, a wrong key or no network.
    const advice = afterRefusal(target);
    if (advice) console.error(advice);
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
    console.error(errorLine(error));
    console.error("Run the same command again to finish");
    return 1;
  }
  console.log("Restored. What is left:");
  for (const step of AFTER_RESTORE_STEPS) console.log(step);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
