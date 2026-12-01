import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { sql } from '@/lib/db';
import { exportUserData } from '@/lib/backup';

export const dynamic = 'force-dynamic';

export async function POST() {
  const { session, error } = await requireAuth();
  if (error) return error;
  const userId = session.userId;

  // Ensure backup_files table exists
  await sql`CREATE TABLE IF NOT EXISTS backup_files (
    id SERIAL PRIMARY KEY,
    filename TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    size_bytes INTEGER,
    data JSONB NOT NULL
  )`;

  const backup = await exportUserData(userId);

  const json = JSON.stringify(backup);
  const sizeBytes = Buffer.byteLength(json, 'utf8');
  const filename = `coop-ledger-backup-${backup.exported_at.slice(0, 10)}.json`;

  const [saved] = await sql`
    INSERT INTO backup_files (filename, size_bytes, data, user_id)
    VALUES (${filename}, ${sizeBytes}, ${json}::jsonb, ${userId})
    RETURNING id, filename, created_at, size_bytes
  `;

  return NextResponse.json(saved);
}
