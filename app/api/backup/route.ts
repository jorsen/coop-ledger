import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { exportUserData, isBackup, restoreUserData } from '@/lib/backup';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { session, error } = await requireAuth();
  if (error) return error;

  const backup = await exportUserData(session.userId);
  const filename = `coop-ledger-backup-${backup.exported_at.slice(0, 10)}.json`;

  return new NextResponse(JSON.stringify(backup, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

export async function POST(req: NextRequest) {
  const { session, error } = await requireAuth();
  if (error) return error;

  let backup: unknown;
  try {
    backup = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isBackup(backup)) {
    return NextResponse.json({ error: 'Invalid backup file. Make sure you upload a coop-ledger backup.' }, { status: 400 });
  }

  try {
    const restored = await restoreUserData(session.userId, backup);
    return NextResponse.json({ success: true, restored_at: new Date().toISOString(), restored });
  } catch (e) {
    console.error('restore failed:', e);
    const detail = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: `Restore failed, nothing was changed. (${detail})` },
      { status: 500 },
    );
  }
}
