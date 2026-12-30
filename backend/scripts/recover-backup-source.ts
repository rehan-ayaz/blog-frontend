import { promises as fs } from "node:fs";
import path from "node:path";
import { decodeBackup, MAX_ARCHIVE_BYTES, isBackupPath } from "../src/backup-format.js";

// Intentionally never extracts over a live checkout. It creates a new,
// previously nonexistent recovery directory and writes only validated sources.
async function main() {
  const [input, destination] = process.argv.slice(2);
  const passphrase = process.env.CONTENTFLOW_BACKUP_PASSPHRASE;
  if (!input || !destination || !passphrase) throw new Error("Usage: tsx scripts/recover-backup-source.ts archive.cfbackup NEW_DIRECTORY (set CONTENTFLOW_BACKUP_PASSPHRASE securely first).");
  const archive = path.resolve(input);
  const stat = await fs.stat(archive);
  if (!stat.isFile() || stat.size > MAX_ARCHIVE_BYTES) throw new Error("Invalid backup file.");
  const backup = await decodeBackup(await fs.readFile(archive), passphrase);
  const dir = path.resolve(destination);
  // No recursive creation, existing directories, symbolic links, or overwrites.
  const parent = await fs.realpath(path.dirname(dir));
  if (parent !== path.dirname(dir)) throw new Error("Use a direct, non-linked recovery directory.");
  await fs.mkdir(dir, { recursive:false, mode:0o700 });
  for (const file of backup.source) {
    if (!isBackupPath(file.path)) throw new Error("Unsafe recovery file path.");
    const target = path.resolve(dir,file.path);
    if (!target.startsWith(dir + path.sep)) throw new Error("Unsafe recovery path.");
    await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});
    const realParent = await fs.realpath(path.dirname(target));
    if (realParent !== dir && !realParent.startsWith(dir+path.sep)) throw new Error("Unsafe recovery parent.");
    await fs.writeFile(target,Buffer.from(file.data,"base64"),{flag:"wx",mode:0o600});
  }
  console.log("Recovered "+backup.source.length+" source files into a new directory. Review the source and configure environment keys separately before installing or restoring data.");
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Source recovery failed.");process.exitCode=1; });
