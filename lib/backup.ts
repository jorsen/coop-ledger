import { rawQuery, rawTransaction } from './db';

// Backup / restore of one account's data. Tables are found in the database
// itself (every public table with a user_id column), so a new table is
// included without touching this file. backup_files is left out: backups
// inside backups would grow without end.

export const BACKUP_APP = 'coop-ledger';
export const BACKUP_VERSION = '2.0';
const SKIP_TABLES = new Set(['backup_files', 'users']);
const INSERT_CHUNK = 50;

export type BackupTable = { name: string; columns: string[]; hasId: boolean };
export type Backup = {
  version: string;
  app: string;
  exported_at: string;
  tables: Record<string, Record<string, unknown>[]>;
};

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

// Every user-scoped table, parents before children (by foreign keys), so
// inserting in this order and deleting in reverse never breaks a reference.
export async function backupTables(): Promise<BackupTable[]> {
  const cols = (await rawQuery(
    `SELECT c.table_name, c.column_name
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name, c.ordinal_position`,
  )) as { table_name: string; column_name: string }[];

  const byTable = new Map<string, string[]>();
  for (const { table_name, column_name } of cols) {
    if (!byTable.has(table_name)) byTable.set(table_name, []);
    byTable.get(table_name)!.push(column_name);
  }
  const names = Array.from(byTable.keys())
    .filter(t => !SKIP_TABLES.has(t) && byTable.get(t)!.includes('user_id'))
    .sort();

  const fks = (await rawQuery(
    `SELECT DISTINCT tc.table_name AS child, ccu.table_name AS parent
       FROM information_schema.table_constraints tc
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`,
  )) as { child: string; parent: string }[];

  const parents = new Map<string, Set<string>>(names.map(n => [n, new Set<string>()]));
  for (const { child, parent } of fks) {
    if (child !== parent && parents.has(child) && parents.has(parent)) parents.get(child)!.add(parent);
  }

  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (n: string, path: Set<string>) => {
    if (seen.has(n) || path.has(n)) return; // (a cycle just keeps the current order)
    path.add(n);
    parents.get(n)!.forEach(p => visit(p, path));
    path.delete(n);
    seen.add(n);
    ordered.push(n);
  };
  names.forEach(n => visit(n, new Set()));

  return ordered.map(name => {
    const columns = byTable.get(name)!;
    return { name, columns, hasId: columns.includes('id') };
  });
}

export async function exportUserData(userId: number): Promise<Backup> {
  const tables = await backupTables();
  const rows = await Promise.all(
    tables.map(t =>
      rawQuery(
        `SELECT * FROM ${ident(t.name)} WHERE user_id = $1 ORDER BY ${ident(t.hasId ? 'id' : t.columns[0])}`,
        [userId],
      ),
    ),
  );
  return {
    version: BACKUP_VERSION,
    app: BACKUP_APP,
    exported_at: new Date().toISOString(),
    tables: Object.fromEntries(tables.map((t, i) => [t.name, rows[i] as Record<string, unknown>[]])),
  };
}

export function isBackup(data: any): data is Backup {
  return data?.app === BACKUP_APP && !!data?.tables && typeof data.tables === 'object';
}

// Replaces this account's data with the backup's, in one transaction: if any
// row fails, nothing is changed. Tables the file doesn't have (an older
// backup) are left as they are. Every row is given the restoring user's id.
export async function restoreUserData(userId: number, backup: Backup) {
  const { queries, counts } = await buildRestore(userId, backup);
  await rawTransaction(queries);
  return counts;
}

export async function buildRestore(userId: number, backup: Backup) {
  const tables = (await backupTables()).filter(t => Array.isArray(backup.tables[t.name]));
  const queries: { query: string; params?: unknown[] }[] = [];

  for (const t of [...tables].reverse()) {
    queries.push({ query: `DELETE FROM ${ident(t.name)} WHERE user_id = $1`, params: [userId] });
  }

  const counts: Record<string, number> = {};
  for (const t of tables) {
    const rows = backup.tables[t.name].filter(r => r && typeof r === 'object');
    counts[t.name] = rows.length;
    if (!rows.length) continue;
    // Only columns the table still has (old backups may carry dropped ones).
    const inFile = new Set(rows.flatMap(r => Object.keys(r)));
    const cols = t.columns.filter(c => c === 'user_id' || inFile.has(c));
    const colList = cols.map(ident).join(', ');
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const chunk = rows.slice(i, i + INSERT_CHUNK);
      const placeholders = chunk
        .map((_, ri) => `(${cols.map((_, ci) => `$${ri * cols.length + ci + 1}`).join(', ')})`)
        .join(', ');
      const values = chunk.flatMap(r => cols.map(c => (c === 'user_id' ? userId : r[c] ?? null)));
      queries.push({ query: `INSERT INTO ${ident(t.name)} (${colList}) VALUES ${placeholders}`, params: values });
    }
  }

  // Move each id counter past the restored ids so new rows don't collide.
  for (const t of tables) {
    if (!t.hasId) continue;
    queries.push({
      query: `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${ident(t.name)}), 0) + 1, false)
               WHERE pg_get_serial_sequence($1, 'id') IS NOT NULL`,
      params: [t.name],
    });
  }

  return { queries, counts };
}
